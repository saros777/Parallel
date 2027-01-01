/* Offline print preview and exports use the same resolved timetable rows. */
let printWebJob=null,refreshPrintWebJob=null;
async function capturePrintCanvas(node,{className='pdf-capture',scale=3,copyClass=''}={}){
 const capture=document.createElement('div'),copy=node.cloneNode(true);
 capture.className=className;
 copy.removeAttribute('id');
 if(copyClass)copy.classList.add(copyClass);
 capture.append(copy);document.body.append(capture);
 try{
  const captureScale=typeof scale==='function'?scale(copy.getBoundingClientRect()):scale;
  return await html2canvas(copy,{scale:captureScale,backgroundColor:'#ffffff',logging:false,windowWidth:1400,windowHeight:1800});
 }
 finally{capture.remove()}
}
function scheduleExportName(view,date){return `Расписание ${view==='teachers'?'Учителя':'Классы'} ${PrintTools.fileDate(date)}`}
async function createScheduleJPEG(preview,date,view,limit=12000,pixelLimit=32e6){
 // Keep a whole multi-sheet schedule within common browser and viewer canvas limits.
 const scale=({width,height})=>Math.min(3,Math.min(8192,limit)/width,limit/height,Math.sqrt(pixelLimit/(width*height)));
 const canvas=await capturePrintCanvas(preview,{className:'jpeg-capture',copyClass:'print-image',scale});
 const blob=await new Promise((resolve,reject)=>canvas.toBlob(result=>result?resolve(result):reject(Error('Не удалось создать файл JPEG')),'image/jpeg',.94));
 return {name:scheduleExportName(view,date)+'.jpg',blob,date};
}
showPrint=function(options){
 const {date:initialDate,base=false}=options||{};
 const initialView=typeof options==='string'?options:options?.view;
 const savedLayouts=PrintTools.layouts(settings.printLayout);
 const drafts={...savedLayouts.layouts};
 let prefs={...drafts[initialView==='teachers'||initialView==='classes'?initialView:savedLayouts.view]},drawTimer,allFit=false,exporting=false;
 const native=window.DESKTOP?.native?window.go?.main?.DesktopBridge:null;
 const printVersion=window.DESKTOP?.version||'5.4.57';
 const shareMax=typeof native?.SendMAXSchedule==='function';
 const shareWeb=typeof native?.OpenChatPhoto==='function'&&typeof native?.ValidateChatDestination==='function';
 const sendMAXWeb=typeof native?.SendMAXWebPhoto==='function';
 const bundledExtension=typeof native?.OpenChatExtensionFolder==='function';
 const messengers={max:'MAX',telegram:'Telegram'};
 const webPreferences=window.localStorage;
 let webService=webPreferences.getItem('parallel.webMessenger')==='telegram'?'telegram':'max';
 let webTarget=null,webChanging=false;
 const webControls=shareWeb?`<fieldset class="print-fields print-web-chat"><legend>Фото в веб-чат</legend>
 <label class="field">Мессенджер<select id="print-web-service"><option value="max">MAX Web</option><option value="telegram">Telegram Web</option></select></label>
 <p id="print-web-target" role="status"></p>
 <details id="print-web-settings"><summary>Настроить чат</summary>
 <label class="field">Название из заголовка чата<input id="print-web-title" type="text" maxlength="160" autocomplete="off"></label>
 <label class="field">Адрес открытого чата<input id="print-web-url" type="url" maxlength="2048" autocomplete="off" spellcheck="false"></label>
 <button type="button" id="print-web-save">Сохранить чат</button>
 </details>
 <details><summary>Отправка через расширение</summary>
 <button type="button" id="print-web-attach">Прикрепить фото</button>
 ${bundledExtension?`<details><summary>Установить расширение для прикрепления</summary>
 <p>Откройте папку и добавьте расширение один раз в профиль браузера по умолчанию, где открыт мессенджер.</p>
 <button type="button" id="print-web-extension">Открыть папку расширения</button>
 <label class="field" id="print-web-extension-path" hidden>Путь к папке<input type="text" readonly></label>
 <p id="print-web-extension-error" role="status"></p>
 <small>В браузере откройте <code>chrome://extensions</code>, <code>edge://extensions</code> или <code>browser://extensions</code> в Яндекс Браузере. Включите режим разработчика и, если доступна загрузка распакованных расширений, выберите папку с <code>manifest.json</code>.</small>
 </details>`:'<small>Для прикрепления нужно расширение «Параллель — Фото для чата» в браузере по умолчанию.</small>'}
 </details></fieldset>`:'';
 let maxTarget=null,maxChanging=false;
 const shareControls=shareMax?`<fieldset class="print-fields print-export-max"><legend>Бот MAX</legend>
 <p id="print-max-target" role="status">Загружаю подключение…</p>
 <details id="print-max-settings"><summary>Настроить чат и бота</summary>
 <label class="field">ID чата<input id="print-max-chat" type="text" autocomplete="off"></label>
 <label class="field">Токен бота<input id="print-max-token" type="password" autocomplete="off" spellcheck="false"></label>
 <div><button type="button" id="print-max-connect">Проверить и сохранить</button><button type="button" id="print-max-disconnect">Удалить подключение</button></div>
 <button type="button" id="print-max-send">Отправить через бота MAX</button>
 </details></fieldset>`:'';
 let exportDirectory=native?(window.localStorage?.getItem('parallel.exportDirectory')||''):'';
 const exportFolderControls=native?`<fieldset class="print-fields print-export-folder"><legend>Сохранение файлов</legend><label class="field">Папка по умолчанию<input id="print-export-directory" type="text" readonly value="${h(exportDirectory)}" placeholder="Не выбрана — Windows предложит последнюю папку"></label><div><button type="button" id="print-export-choose">Выбрать папку…</button><button type="button" id="print-export-reset" ${exportDirectory?'':'disabled'}>Сбросить</button></div><small>Экспорт открывает «Сохранить как» в этой папке.</small></fieldset>`:'';
 const today=new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Moscow'}).format(new Date()),screenClasses=selected();
 let printDate=/^\d{4}-\d{2}-\d{2}$/.test(initialDate||'')?initialDate:today,previewPage=0;
 // Current studio rows include unsaved edits and the room numbers visible on screen.
 function loadDay(){
  const visibleDay=route==='schedule'&&(studioPeriod==='weeks'||base&&studioPeriod==='base')&&studioDates.includes(printDate);
  const source=visibleDay?studioRows.filter(l=>l.date===printDate):E.effectiveBetween({...db,preferences:settings},printDate,printDate);
  return E.sortProfileRows(source.filter(l=>!l.cancelled&&!l.parked&&!l.suspended).map(l=>({...l,profileAudience:E.profileAudience(l,db)})),db);
 }
 let classes=[],rows=[],pageGroups=[];
 const printParts=(lessons,className)=>PrintTools.slotParts(lessons.map(l=>({...l,profileAudience:E.profileAudience(l,db)})),className);
 const checked=k=>prefs[k]?'checked':'';
 dialog('Печать A4 · версия '+printVersion,`<div class="print-presets">
 <button data-print-preset="portrait"><strong>1. Книжный · 1 лист</strong><span>Все классы · предмет + номер</span></button>
 <button data-print-preset="sections"><strong>2. Книжный · крупнее</strong><span>По ступеням · до 3 листов</span></button>
 <button data-print-preset="landscape"><strong>3. Альбомный · 1 лист</strong><span>Дополнительный компактный вариант</span></button>
 </div><div class="print-workbench"><div class="print-options">
 <p class="print-selection" id="print-selection"></p><label class="field">Дата расписания<input id="print-date" type="date" value="${printDate}"></label>
 <label class="field">Строки расписания<select id="print-view"><option value="classes">Классы</option><option value="teachers">Учителя</option></select></label>
 <label class="field">Какие классы<select id="print-scope"><option value="all">Все классы школы</option><option value="selected">Только выбранные на экране</option></select></label>
 <label class="field">Лист A4<select id="paper-orientation"><option value="portrait">Книжная (вертикально)</option><option value="landscape">Альбомная</option></select></label>
 <div class="form-grid"><label class="field">Поля, мм<input id="paper-margin" type="number" min="3" max="20" step="1" value="${prefs.margin}"></label><label class="field">Шрифт, пт<input id="paper-font" type="number" min="9" max="14" step="0.5" value="${prefs.font}"></label></div>${exportFolderControls}
 <label class="checkbox-line"><input id="paper-fit" type="checkbox" ${checked('fit')}>Уместить в выбранный макет</label>
 <fieldset class="print-fields"><legend>Содержимое ячейки</legend>${[['subject','Предмет'],['className','Класс (в печати по учителям)'],['room','Номер кабинета без названия'],['teacher','Учитель (в печати по классам)'],['group','Подгруппа / профиль'],['abbreviate','Сокращения предметов'],['banding','Лёгкая заливка параллелей / строк']].map(([k,v])=>`<label class="checkbox-line"><input type="checkbox" data-print-field="${k}" ${checked(k)}>${v}</label>`).join('')}</fieldset>
 <button id="paper-reset">Сброс: книжный, все классы</button>
 <p id="print-fit-status" role="status"></p><p class="hint">Для обычной печати используйте A4 и масштаб 100%, выключите колонтитулы. «—» обозначает урок без кабинета.</p>${webControls}${shareControls}
 </div><div class="print-preview-wrap"><div class="print-preview-label"><span>Предпросмотр A4</span><div class="print-preview-tools"><div class="print-page-controls" hidden>
 <button type="button" id="print-prev-page" aria-label="Предыдущий лист">‹</button><span id="print-page-number" aria-live="polite"></span><button type="button" id="print-next-page" aria-label="Следующий лист">›</button>
 </div><div class="print-zoom-controls" role="group" aria-label="Масштаб предпросмотра">
 <button type="button" id="print-zoom-out" aria-label="Уменьшить масштаб">−</button><span id="print-zoom-level" aria-live="polite">100%</span><button type="button" id="print-zoom-in" aria-label="Увеличить масштаб">+</button><button type="button" id="print-zoom-fit" title="Показать лист целиком">Вписать</button>
 </div></div></div><div class="print-preview-stage" role="group" aria-label="Лист предпросмотра"><div id="paper-preview"></div></div></div></div>`,[
 {text:'Сохранить настройки',action:()=>{readControls();store();settingsStatus.textContent='Настройки сохранены'}},
 {text:'Печать',action:()=>{
  readControls();draw();if(!classes.length||!allFit)return;store();
  $('#print-root').innerHTML=$('#paper-preview').innerHTML;
  let style=$('#schedule-page-style');if(!style){style=document.createElement('style');style.id='schedule-page-style';document.head.append(style)}
  style.textContent=`@page parallel-schedule{size:A4 ${prefs.orientation};margin:${prefs.margin}mm} @media print{.print-compact-sheet{page:parallel-schedule}}`;
  $('#dialog').close();window.print();
 }},
 {text:'Сохранить PDF A4',class:'primary',action:()=>exportPrint('PDF',savePDF)},
 {text:'Сохранить Word',class:'primary',action:()=>exportPrint('Word',saveWord,{fit:false})},
 {text:'Сохранить JPEG',class:'primary',action:()=>exportPrint('JPEG',async()=>{
  const {name,blob}=await createScheduleJPEG($('#paper-preview'),printDate,prefs.view);
  return download(name,blob,'image/jpeg');
 })},
 ...window.parallelShareImage?[{text:'Поделиться фото',action:()=>exportPrint('JPEG',async()=>{
  const {name,blob}=await createScheduleJPEG($('#paper-preview'),printDate,prefs.view,6144,12e6);
  return window.parallelShareImage(name,blob);
 })}]:[],
 ...shareWeb?[{text:'Скопировать фото и открыть чат',action:()=>openWebPhoto(true)}]:[]
 ]);
 const modal=$('#dialog'),settingsStatus=document.createElement('span');
 settingsStatus.className='print-settings-status';settingsStatus.setAttribute('role','status');
 modal.querySelector('.dialog-footer').prepend(settingsStatus);
 const preview=$('#paper-preview'),stage=$('.print-preview-stage'),pageControls=$('.print-page-controls');
 const workbench=$('.print-workbench'),previewWrap=$('.print-preview-wrap'),previewLabel=$('.print-preview-label');
 const previousPage=$('#print-prev-page'),nextPage=$('#print-next-page'),pageNumber=$('#print-page-number');
 const zoomOut=$('#print-zoom-out'),zoomIn=$('#print-zoom-in'),zoomFit=$('#print-zoom-fit'),zoomLevel=$('#print-zoom-level');
 const minZoom=50,maxZoom=300,zoomStep=25;
 let previewZoom=100,previewScale=1,panX=0,canScrollSheet=false,drag=null;
 const webProgress=document.createElement('p');
 if(shareWeb){
  $('#print-web-attach').onclick=()=>openWebPhoto(false);
  if(!printWebJob?.pending)printWebJob=null;
  webProgress.className='print-web-progress';webProgress.setAttribute('role','status');webProgress.hidden=true;
  modal.querySelector('.dialog-footer').prepend(webProgress);
  refreshPrintWebJob=updateActions;
 }
 const stopCancel=event=>{if(exporting)event.preventDefault()};
 modal.classList.add('print-dialog');
 window.parallelPhonePrint?.(modal);
 const previewResize=new ResizeObserver(fitPreview);
 previewResize.observe(workbench);
 previewResize.observe(previewLabel);
 modal.addEventListener('cancel',stopCancel);
 modal.addEventListener('close',()=>{clearTimeout(drawTimer);previewResize.disconnect();if(refreshPrintWebJob===updateActions)refreshPrintWebJob=null;modal.removeEventListener('cancel',stopCancel);modal.classList.remove('print-dialog')},{once:true});
 if(native){
  const folderInput=$('#print-export-directory'),choose=$('#print-export-choose'),reset=$('#print-export-reset');
  choose.onclick=async()=>{choose.disabled=true;try{const selected=await native.ChooseExportDirectory(exportDirectory);if(selected){exportDirectory=selected;window.localStorage?.setItem('parallel.exportDirectory',selected);folderInput.value=selected;reset.disabled=false}}catch(e){message('Не удалось выбрать папку: '+(e.message||e))}finally{choose.disabled=false}};
  reset.onclick=()=>{exportDirectory='';window.localStorage?.removeItem('parallel.exportDirectory');folderInput.value='';reset.disabled=true;message('Папка экспорта сброшена. Windows предложит последнюю использованную папку.')};
 }
 if(shareWeb){
  if(bundledExtension){
   const open=$('#print-web-extension'),path=$('#print-web-extension-path'),error=$('#print-web-extension-error');
   const input=path.querySelector('input');
   input.onclick=()=>input.select();
   open.onclick=async()=>{
    open.disabled=true;error.textContent='';
    try{input.value=await native.OpenChatExtensionFolder();path.hidden=false}
    catch(e){error.textContent='Не удалось открыть папку расширения. '+(e.message||e)}
    finally{open.disabled=false}
   };
  }
  const service=$('#print-web-service'),title=$('#print-web-title'),address=$('#print-web-url');
  const save=$('#print-web-save'),details=$('#print-web-settings'),status=$('#print-web-target');
  const storageKey=()=> 'parallel.webChat.'+webService;
  const showTarget=()=>{
   try{webTarget=JSON.parse(webPreferences.getItem(storageKey()))}catch{webTarget=null}
   title.value=webTarget?.title||'';
   address.value=webTarget?.url||'';
   address.placeholder=webService==='max'?'https://web.max.ru/':'https://web.telegram.org/a/#…';
   status.textContent=webTarget?.title?'Чат · '+webTarget.title:'Укажите чат для '+messengers[webService]+'.';
   details.open=!webTarget;
   updateActions();
  };
  service.value=webService;
  service.onchange=()=>{webService=service.value;webPreferences.setItem('parallel.webMessenger',webService);showTarget()};
  save.onclick=async()=>{
   const target={url:address.value.trim(),title:title.value.trim()};
   webChanging=true;service.disabled=save.disabled=true;updateActions();
   try{
    await native.ValidateChatDestination(webService,target.url,target.title);
    webPreferences.setItem(storageKey(),JSON.stringify(target));
    showTarget();
   }catch(e){status.textContent=e.message||String(e)}
   finally{webChanging=false;service.disabled=save.disabled=false;updateActions()}
  };
  showTarget();
 }
 if(shareMax){
  const chat=$('#print-max-chat'),token=$('#print-max-token'),status=$('#print-max-target'),details=$('#print-max-settings');
  const connect=$('#print-max-connect'),disconnect=$('#print-max-disconnect');
  const showTarget=target=>{
   if(!status.isConnected)return;
   maxTarget=target?.chatId?target:null;
   chat.value=maxTarget?.chatId||'';
   token.placeholder=maxTarget?'Токен сохранён. Введите новый для замены':'';
   status.textContent=maxTarget?'Чат · '+maxTarget.title+' · '+maxTarget.chatId:'Чат MAX не настроен.';
   updateActions();
  };
  const changeTarget=async action=>{
   maxChanging=true;updateActions();
   connect.disabled=disconnect.disabled=true;
   status.textContent='Проверяю подключение MAX…';
   try{showTarget(await action());token.value='';details.open=!maxTarget}
   catch(e){status.textContent=(maxTarget?'Текущий чат · '+maxTarget.title+'. ':'')+(e.message||e)}
   finally{maxChanging=false;connect.disabled=disconnect.disabled=false;if(status.isConnected)updateActions()}
  };
  connect.disabled=disconnect.disabled=true;
  native.GetMAXTarget().then(showTarget).catch(e=>{status.textContent=e.message||e}).finally(()=>{connect.disabled=disconnect.disabled=false});
  connect.onclick=()=>changeTarget(()=>native.ConfigureMAX(token.value,chat.value));
  disconnect.onclick=()=>changeTarget(async()=>{await native.ClearMAXTarget();return null});
  $('#print-max-send').onclick=()=>exportPrint('JPEG для MAX',async()=>{
   const target=maxTarget;
   if(!target?.chatId)throw Error('Сначала настройте чат MAX');
   const {blob}=await createScheduleJPEG($('#paper-preview'),printDate,prefs.view,7680);
   await native.SendMAXSchedule(target.chatId,prefs.view,printDate,ParallelWire.toBase64(new Uint8Array(await blob.arrayBuffer())));
   return 'Расписание отправлено в MAX · '+target.title;
  });
 }
 async function openWebPhoto(clipboard){
  if(exporting||printWebJob?.pending||webChanging||!webTarget?.url)return;
  clearTimeout(drawTimer);readControls();draw();
  if(!allFit)return;
  const {url,title}=webTarget,service=webService,date=printDate,layout={...prefs};
  const send=!clipboard&&service==='max'&&sendMAXWeb;
  const job={pending:true,status:'Создаю JPEG для '+messengers[service]+'…'};
  printWebJob=job;refreshPrintWebJob?.();
  try{
   const {blob}=await createScheduleJPEG($('#paper-preview'),date,layout.view,7680,21e6);
   const data=ParallelWire.toBase64(new Uint8Array(await blob.arrayBuffer()));
   if(!modal.open||!webProgress.isConnected){job.status='Подготовка фото отменена.';return}
   store(layout);
   job.status=clipboard?'Копирую JPEG и открываю чат…':send?'Готовлю отправку в MAX · '+title:'Ожидаю расширение в браузере до 36 секунд. Окно печати можно закрыть.';
   refreshPrintWebJob?.();
   job.status=send?await native.SendMAXWebPhoto(url,title,layout.view,date,data):
    await native.OpenChatPhoto(service,url,title,layout.view,date,data,clipboard);
  }catch(e){job.status='Фото для '+messengers[service]+' · '+(e.message||e)}
  finally{job.pending=false;refreshPrintWebJob?.()}
 }
 async function savePDF(){
  const doc=new jspdf.jsPDF({orientation:prefs.orientation,unit:'mm',format:'a4',compress:true});
  doc.setProperties({title:scheduleExportName(prefs.view,printDate),creator:'Параллель '+printVersion});
  const width=(prefs.orientation==='portrait'?210:297)-prefs.margin*2;
  const sheets=$$('#paper-preview .print-compact-sheet');
  for(const [i,sheet] of sheets.entries()){
   const canvas=await capturePrintCanvas(sheet);
   if(i)doc.addPage('a4',prefs.orientation);
   doc.addImage(canvas,'PNG',prefs.margin,prefs.margin,width,canvas.height*width/canvas.width,undefined,'FAST');
  }
  return download(scheduleExportName(prefs.view,printDate)+'.pdf',doc.output('blob'),'application/pdf');
 }
 async function saveWord(){
  const doc=WordExport.build({school:db.meta.school,lessonsPerDay:SM.dayLength(db),date:printDate,groups:pageGroups,rows,prefs,subject:displaySubject,teacher:l=>short(teacherName(l.teacherId)),className:l=>lookup('classes',l.classId)?.name||'',room:l=>PrintTools.roomNumber(l.roomId?roomName(l.roomId):''),groupLabel:PrintTools.groupLabel,profileLines:(ls,cid)=>prefs.view==='teachers'?ls.map((lesson,start)=>({lesson,lane:null,lanes:Math.max(1,ls.length),start,span:1})):printParts(ls,lookup('classes',cid)?.name)});
  const blob=await docx.Packer.toBlob(doc);
  const saved=await download(scheduleExportName(prefs.view,printDate)+'.docx',blob,'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
  return saved===false?false:'Word сохранён. Разбиение страниц может отличаться от PDF.';
 }
 async function exportPrint(format,action,{fit=true}={}){
  if(exporting)return;
  clearTimeout(drawTimer);readControls();draw();
  if(!classes.length||fit&&!allFit)return;
  const status=$('#print-fit-status');
  const activeControls=[...modal.querySelectorAll('button:enabled,input:enabled,select:enabled')];
  exporting=true;activeControls.forEach(control=>control.disabled=true);
  try{
   if(window.parallelPhonePrint){
    status.textContent='Готовлю '+format+'…';
    await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
   }
   await document.fonts.ready;
   draw();
   if(!classes.length||fit&&!allFit)return;
   status.textContent='Готовлю '+format+'…';
   const result=await action();
   if(result===false)status.textContent='Сохранение отменено.';
   else{store();status.textContent=typeof result==='string'?result:format+' сохранён.'}
  }catch(e){status.textContent='Не удалось подготовить '+format+' — '+(e.message||e)}
  finally{exporting=false;activeControls.forEach(control=>control.disabled=false);updateActions()}
 }
 function updateActions(){
  if(shareWeb&&!webProgress.isConnected)return;
  updateZoomControls();
  for(const idx of [1,2,4])$('#dialog-action-'+idx).disabled=exporting||!allFit;
  $('#dialog-action-3').disabled=exporting||!classes.length;
  if(shareMax)$('#print-max-send').disabled=exporting||!allFit||!maxTarget||maxChanging||!!printWebJob?.pending;
  if(window.parallelShareImage)$('#dialog-action-5').disabled=exporting||!allFit;
  if(shareWeb){
   const attach=$('#print-web-attach'),copy=$('#dialog-action-5');
   attach.textContent=(webService==='max'&&sendMAXWeb?'Отправить фото в ':'Прикрепить фото в ')+messengers[webService];
   attach.title=copy.title=webTarget?.title||'';
   attach.disabled=copy.disabled=exporting||!allFit||!webTarget?.url||webChanging||!!printWebJob?.pending;
   webProgress.textContent=printWebJob?.status||'';
   webProgress.hidden=!webProgress.textContent;
  }
 }
 function store(layout=prefs){
  const saved=PrintTools.layouts(settings.printLayout);
  saved.view=layout.view;saved.layouts[layout.view]={...layout};
  if(JSON.stringify(settings.printLayout)===JSON.stringify(saved))return;
  if(window.parallelPhonePreference)window.parallelPhonePreference('printLayout',saved);
  else{settings.printLayout=saved;dirty=true}
  render();
 }
 function readControls(){
  if($('#print-date').value&&$('#print-date').value!==printDate){printDate=$('#print-date').value;previewPage=0}
  prefs=PrintTools.preferences({...prefs,scope:$('#print-scope').value,orientation:$('#paper-orientation').value,margin:$('#paper-margin').valueAsNumber,font:$('#paper-font').valueAsNumber,fit:$('#paper-fit').checked,...Object.fromEntries($$('[data-print-field]').map(x=>[x.dataset.printField,x.checked]))});
  $$('[data-print-field]').forEach(x=>x.checked=prefs[x.dataset.printField]);
 }
 function syncControls(){
  $('#print-view').value=prefs.view;$('#paper-orientation').value=prefs.orientation;$('#print-scope').value=prefs.scope;$('#paper-margin').value=prefs.margin;$('#paper-font').value=prefs.font;$('#paper-fit').checked=prefs.fit;
  $$('[data-print-field]').forEach(x=>x.checked=prefs[x.dataset.printField]);
  $$('[data-print-preset]').forEach(x=>{x.classList.toggle('active',x.dataset.printPreset===prefs.preset);x.setAttribute('aria-pressed',String(x.dataset.printPreset===prefs.preset))});
 }
 function line(entry){
  const l=entry.lesson;
  const position=`grid-row:${(entry.start??0)+1}/span ${entry.span||1}`;
  if(!l)return `<div class="print-slot-line print-slot-empty" style="${position}" aria-hidden="true">&nbsp;</div>`;
  const group=l.groupName&&!E.profileAudience(l,db).length&&!db.subjects.some(s=>s.name===l.groupName)?PrintTools.groupLabel(l.groupName):'';
  return `<div class="print-slot-line" data-print-lesson="${h(l.id)}" style="${position}"><div class="print-primary-line"><strong>${prefs.subject?h(displaySubject(l,prefs.abbreviate)):''}${prefs.view==='teachers'&&prefs.className?' '+h(lookup('classes',l.classId)?.name):''}</strong>${prefs.room?`<span class="print-room" aria-label="Кабинет ${h(PrintTools.roomNumber(l.roomId?roomName(l.roomId):''))}">${h(PrintTools.roomNumber(l.roomId?roomName(l.roomId):''))}</span>`:''}</div>${prefs.teacher&&prefs.view!=='teachers'?`<div class="print-secondary">${h(short(teacherName(l.teacherId)))}</div>`:''}${prefs.group&&group?`<div class="print-secondary">${h(group)}</div>`:''}</div>`;
 }
 function fitPreview(){
  if(!preview.offsetWidth||!preview.offsetHeight)return;
  const baseHeight=parseFloat(getComputedStyle(previewWrap).minHeight);
  const frameHeight=previewLabel.offsetHeight+previewWrap.offsetHeight-previewWrap.clientHeight;
  const availableHeight=baseHeight-frameHeight-24;
  const fit=Math.max(0,Math.min(1,(stage.clientWidth-24)/preview.offsetWidth,availableHeight/preview.offsetHeight));
  const scale=fit*previewZoom/100,ratio=previewScale?scale/previewScale:1;
  previewScale=scale;
  preview.style.setProperty('--preview-scale',previewScale);
  // Give the scaled sheet room in the shared scroll area.
  const scaledHeight=preview.offsetHeight*previewScale;
  canScrollSheet=scaledHeight>availableHeight+1;
  previewWrap.style.setProperty('--preview-height',canScrollSheet?Math.ceil(scaledHeight+frameHeight+24)+'px':'0px');
  panPreview(panX*ratio);
 }
 function panPreview(x){
  const maxX=Math.max(0,(preview.offsetWidth*previewScale-stage.clientWidth)/2);
  panX=Math.max(-maxX,Math.min(maxX,x));
  preview.style.setProperty('--preview-pan-x',panX+'px');
  const canPan=!!preview.firstElementChild&&(maxX>0||canScrollSheet);
  stage.classList.toggle('print-can-pan',canPan);
  stage.tabIndex=canPan?0:-1;
 }
 function updateZoomControls(){
  const disabled=exporting||!preview.firstElementChild;
  zoomOut.disabled=disabled||previewZoom<=minZoom;
  zoomIn.disabled=disabled||previewZoom>=maxZoom;
  zoomFit.disabled=disabled;
 }
 function setPreviewZoom(value){
  previewZoom=Math.max(minZoom,Math.min(maxZoom,value));
  zoomLevel.textContent=previewZoom+'%';
  if(previewZoom<=100)panX=0;
  fitPreview();updateZoomControls();
 }
 zoomOut.onclick=()=>setPreviewZoom(previewZoom-zoomStep);
 zoomIn.onclick=()=>setPreviewZoom(previewZoom+zoomStep);
 zoomFit.onclick=()=>{setPreviewZoom(100);workbench.scrollTop=0};
 stage.onpointerdown=event=>{
  if(event.button!==0||!event.isPrimary||exporting||!stage.classList.contains('print-can-pan'))return;
  stage.focus({preventScroll:true});
  stage.setPointerCapture(event.pointerId);
  drag={id:event.pointerId,x:event.clientX-panX,y:event.clientY+workbench.scrollTop};
  stage.classList.add('print-dragging');
  event.preventDefault();
 };
 stage.onpointermove=event=>{
  if(drag?.id!==event.pointerId)return;
  panPreview(event.clientX-drag.x);
  if(canScrollSheet)workbench.scrollTop=drag.y-event.clientY;
 };
 stage.onlostpointercapture=()=>{drag=null;stage.classList.remove('print-dragging')};
 const panKeys={ArrowLeft:[40,0],ArrowRight:[-40,0],ArrowUp:[0,-40],ArrowDown:[0,40]};
 stage.onkeydown=event=>{
  if(exporting||stage.tabIndex<0||!Object.hasOwn(panKeys,event.key))return;
  const [x,y]=panKeys[event.key];
  panPreview(panX+x);
  if(y)workbench.scrollTop+=y;
  event.preventDefault();
 };
 function showPreviewPage(index){
  const sheets=[...preview.children];
  previewPage=Math.max(0,Math.min(index,sheets.length-1));
  sheets.forEach((sheet,i)=>sheet.classList.toggle('print-preview-page',i===previewPage));
  pageControls.hidden=sheets.length<2;
  previousPage.disabled=exporting||previewPage===0;
  nextPage.disabled=exporting||previewPage>=sheets.length-1;
  pageNumber.textContent=`Лист ${previewPage+1} из ${sheets.length}`;
  fitPreview();
 }
 previousPage.onclick=()=>showPreviewPage(previewPage-1);
 nextPage.onclick=()=>showPreviewPage(previewPage+1);
 function draw(){
  const selectedClasses=prefs.scope==='all'?db.classes:screenClasses;
  const ids=new Set(selectedClasses.map(c=>c.id));rows=loadDay().filter(l=>ids.has(l.classId));
  classes=prefs.view==='teachers'?db.teachers.filter(t=>rows.some(l=>l.teacherId===t.id)).sort((a,b)=>a.name.localeCompare(b.name,'ru')).map(t=>({...t,name:short(t.name)})):selectedClasses;
  const max=Math.max(SM.dayLength(db),...rows.map(l=>l.slot));
  pageGroups=prefs.layout==='sections'?[
   {name:'1–4 классы',classes:classes.filter(c=>(c.grade||parseInt(c.name))<=4)},
   {name:'5–9 классы',classes:classes.filter(c=>(c.grade||parseInt(c.name))>=5&&(c.grade||parseInt(c.name))<=9)},
   {name:'10–11 классы',classes:classes.filter(c=>(c.grade||parseInt(c.name))>=10)}
  ].filter(g=>g.classes.length):[{name:'Все выбранные классы',classes}];
  if(prefs.view==='teachers'){pageGroups=[];const count=prefs.layout==='sections'?16:Math.max(1,classes.length);for(let i=0;i<classes.length;i+=count)pageGroups.push({name:'Учителя',classes:classes.slice(i,i+count)})}
  const width=(prefs.orientation==='portrait'?210:297)-prefs.margin*2,height=(prefs.orientation==='portrait'?297:210)-prefs.margin*2;
  const labelWidth=prefs.view==='teachers'?32:10,slotWidth=prefs.orientation==='portrait'?19:22,tableWidth=Math.min(width,labelWidth+max*slotWidth);
  preview.style.width=(width+prefs.margin*2)+'mm';preview.style.padding=prefs.margin+'mm';
  preview.style.setProperty('--preview-paper-height',(height+prefs.margin*2)+'mm');
  const label=prefs.view==='teachers'?'учителей':'классов';
  $('#print-selection').textContent=`${PrintTools.dateLabel(printDate)} · ${classes.length} ${label} · ${prefs.orientation==='portrait'?'вертикально':'альбомно'}`;
  const cellLines=(c,slot)=>{const ls=rows.filter(l=>l[prefs.view==='teachers'?'teacherId':'classId']===c.id&&l.slot===slot);return prefs.view==='teachers'?ls.map((lesson,start)=>({lesson,lane:null,lanes:Math.max(1,ls.length),start,span:1})):printParts(ls,c.name)},cellHTML=(c,slot)=>{const lines=cellLines(c,slot);return lines.length?`<div class="print-slot-stack" style="--parts:${Math.max(1,...lines.map(x=>x.lanes||1))}">${lines.map(line).join('')}</div>`:'<span class="print-empty">·</span>'};
  preview.innerHTML=pageGroups.map(g=>{const fill=prefs.layout==='sheet'&&g.classes.length>=18,teacherView=prefs.view==='teachers';return `<section class="print-compact-sheet ${fill?'print-fill-page':''} ${teacherView?'print-teachers':'print-classes'}" style="--print-font:${prefs.font}pt;--print-label-font:${Math.min(prefs.font,8)}pt;--print-pad:${teacherView?0.25:prefs.orientation==='landscape'?0.3:0.7}mm;--slot-pad:${teacherView?0.12:prefs.orientation==='landscape'?0.15:0.45}mm;--table-width:${tableWidth}mm;--sheet-height:${height-2}mm;width:${width}mm"><header class="print-title"><h1>${PrintTools.scheduleTitle(prefs.view,printDate)}</h1></header><table class="compact-print-table"><colgroup><col style="width:${labelWidth}mm">${Array.from({length:max},()=>'<col>').join('')}</colgroup><thead><tr><th>${teacherView?'Учитель':'Кл.'}</th>${Array.from({length:max},(_,i)=>`<th>${i+1}</th>`).join('')}</tr></thead><tbody>${g.classes.map((c,j)=>`<tr class="${prefs.banding&&(teacherView?j%2===1:parseInt(c.name)%2===0)?'print-grade-band':''}"><th scope="row">${h(c.name)}</th>${Array.from({length:max},(_,i)=>`<td>${cellHTML(c,i+1)}</td>`).join('')}</tr>`).join('')}</tbody></table></section>`}).join('');
  allFit=!!classes.length;const fonts=[];
  $$('#paper-preview .print-compact-sheet').forEach(sheet=>{
   const limit=height*96/25.4-4,used=()=>Math.max(sheet.offsetHeight,sheet.scrollHeight),wide=()=>[...sheet.querySelectorAll('.print-primary-line strong')].some(x=>x.scrollWidth>x.clientWidth+1),labelsWide=()=>[...sheet.querySelectorAll('tbody th[scope="row"]')].some(x=>x.scrollWidth>x.clientWidth+1);let font=prefs.font,labelFont=Math.min(prefs.font,8);
   if(prefs.view==='teachers')while(labelsWide()&&labelFont>6.5){labelFont=Math.max(6.5,labelFont-.25);sheet.style.setProperty('--print-label-font',labelFont+'pt')}
   const minFont=prefs.view==='teachers'?7.5:9;
   if(prefs.fit)while((used()>limit||wide())&&font>minFont){font=Math.max(minFont,font-.25);sheet.style.setProperty('--print-font',font+'pt')}
   if(used()>limit||wide()||labelsWide())allFit=false;fonts.push(font);
  });
  showPreviewPage(previewPage);
  $('#print-fit-status').textContent=!classes.length?'Нет строк для выбранного дня и классов.':allFit?`${pageGroups.length} ${pageGroups.length===1?'лист':'листа'} A4 · ${prefs.orientation==='portrait'?'книжный':'альбомный'} · ${classes.length} ${label} · ${Math.min(...fonts)} пт`:'Не помещается без обрезки. Выберите макет 2, выключите лишние поля или уменьшите шрифт. Печать заблокирована до исправления.';
  $('#print-fit-status').classList.toggle('print-warning',!allFit);
  updateActions();
 }
 $('#print-view').oninput=e=>{
  readControls();drafts[prefs.view]={...prefs};prefs={...drafts[e.target.value]};previewPage=0;
  settingsStatus.textContent='';clearTimeout(drawTimer);syncControls();draw();
 };
 $$('#print-date,#print-scope,#paper-orientation,#paper-margin,#paper-font,#paper-fit,[data-print-field]').forEach(x=>x.oninput=()=>{
  if(x.id!=='print-date'){prefs.preset='custom';settingsStatus.textContent=''}
  if(x.id==='print-scope')previewPage=0;
  readControls();syncControls();clearTimeout(drawTimer);drawTimer=setTimeout(draw,80);
 });
 $$('[data-print-preset]').forEach(b=>b.onclick=()=>{previewPage=0;settingsStatus.textContent='';prefs={...PrintTools.presets[b.dataset.printPreset],view:prefs.view};syncControls();draw()});
 $('#paper-reset').onclick=()=>{previewPage=0;settingsStatus.textContent='';prefs={...PrintTools.defaults,view:prefs.view};syncControls();draw()};
 syncControls();draw();document.fonts.ready.then(()=>{if(preview.isConnected&&modal.open&&!exporting)draw()});
};
