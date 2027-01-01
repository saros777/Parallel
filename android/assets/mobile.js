/* Android keeps the current workspace inside the app. Only the system picker
   reads or writes user documents. The shared editor still owns scheduling. */
(()=>{
 const bridge=window.ParallelAndroid, pending=new Map();
 // Navigation and print layout belong in recovery, but browsing alone is
 // not an edit. Never absorb a change awaiting the dispatcher's next render.
 window.parallelPhonePreference=(field,value)=>{
  const clean=stateMark()===fingerprint;
  settings[field]=value;
  dirty=true;
  if(clean)fingerprint=stateMark();
 };
 let serial=0, savedName='', blank=false, cloudRef=null, localRef=null, localModified=false, legacyLocal=false;
 window.parallelAndroidResult=(id,result)=>{
  const task=pending.get(id);
  if(!task)return;
  pending.delete(id);
  if(result.ok||result.cancelled)task.resolve(result);
  else task.reject(Object.assign(Error(result.error||'Операция не выполнена.'),{cloudConflict:!!result.cloudConflict}));
 };
 function request(action,name='',payload=''){
  return new Promise((resolve,reject)=>{
   const id=String(++serial);
   pending.set(id,{resolve,reject});
   try{bridge.request(id,action,name,payload)}
   catch(error){pending.delete(id);reject(error)}
  });
 }
 function readDocument(result){
  const parts=[];
  try{
   for(let pos=0;pos<result.length;){
    const chunk=bridge.read(result.token,pos);
    if(!chunk)throw Error('Не удалось прочитать файл полностью.');
    parts.push(chunk);pos+=chunk.length;
   }
   return JSON.parse(parts.join(''));
  }finally{bridge.release(result.token)}
 }
 function read(result){
  const parsed=readDocument(result);
  return parsed?.state?.meta?parsed.state:parsed;
 }
 async function persistCopy(name,state,ref,source=null,modified=projectModified,chooseTarget=false){
  await request('persist',name,JSON.stringify({state,cloud:ref,local:source,modified,chooseTarget,empty:blank&&!ref&&!source&&emptyContent(state)}));
  savedName=name;
  cloudRef=ref;
  localRef=source;
  localModified=modified;
  legacyLocal=chooseTarget;
 }
 window.parallelPhoneFiles={
  request,read,persistCopy,
  cloud:()=>cloudRef,
  empty:()=>blank&&!localRef&&!cloudRef&&emptyContent(db),
  async openCloud(file,state,ref){
   await persistCopy(file.name,state,ref,null,false);
   projectAdopt(state,phoneProjectInfo(file.name,ref,false));
  }
 };
 function phoneProjectInfo(name,ref,modified){
  return {name,cloud:true,cloudProject:ref.name,cloudPending:!!ref.pendingHash,cloudConflict:!!ref.conflict,modified};
 }
 window.parallelPhoneFiles.projectInfo=phoneProjectInfo;
 const adopt=projectAdopt;
 projectAdopt=function(next,info){
  blank=false;
  if(!info?.cloud)cloudRef=null;
  if(!info?.localFile){localRef=null;legacyLocal=false}
  adopt(next,info);
 };
 function emptyProject(){
  const today=new Date(),year=today.getFullYear()-(today.getMonth()<8?1:0);
  const project=PM.newProject(null,'Расписание',year+'-'+(year+1),false);
  project.meta.subjectCatalogRevision=SubjectCatalog.revision;
  project.preferences.studioViewState={period:'weeks',date:new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Moscow'}).format(today)};
  return project;
 }
 function emptyContent(state){
  const meta=state?.meta;
  if(!meta||meta.projectName!=='Расписание'||meta.school!=='Школа')return false;
  return Object.entries(state).every(([key,value])=>{
   if(key==='meta'||key==='preferences')return true;
   if(key==='baseSchedule')return !value?.lessons?.length;
   return value==null||typeof value==='object'&&!Object.keys(value).length;
  });
 }
 const localFetch=window.fetch.bind(window);
 window.fetch=async(input,init={})=>{
  if(input!=='/api/state')return localFetch(input,init);
  if(init.method==='PUT'){
   const {state}=JSON.parse(init.body);
   const name=projectInfo?.name||savedName||'Расписание.parallel';
   await persistCopy(name,state,cloudRef,localRef,projectModified,legacyLocal);
   return Response.json({revision:revision+1});
  }
  const stored=await request('load');
  blank=!stored.token;
  savedName=stored.name||'Расписание.parallel';
  const loaded=blank?emptyProject():readDocument(stored);
  if(loaded?.state?.meta){
   blank=!!loaded.empty;
   cloudRef=loaded.cloud||null;
   localRef=loaded.local||null;
   localModified=!!loaded.modified;
   legacyLocal=!!loaded.chooseTarget;
  }else if(!blank){
   legacyLocal=true;
   localModified=true;
  }
  return Response.json({revision:0,updated:new Date(),state:loaded.state?.meta?loaded.state:loaded});
 };
 const docs=name=>(name||'Расписание').replace(/\.(parallel|json)$/i,'')+'.parallel';
 projectOpen=async()=>projectTask(async()=>{
  try{
   await projectFlush();
   if(!await projectConfirm())return;
   const file=await request('open');
   if(file.cancelled)return;
   const state=normalize(read(file));
   const name=docs(file.name);
   await persistCopy(name,state,null,file.local||null,false);
   projectAdopt(state,{name,path:name,localFile:true,modified:false});
   message('');
  }catch(error){message('Не удалось открыть расписание. '+error.message)}
 });
 async function saveLocal(action){
  try{
   await projectFlush();
   const serial=projectSerial, state={...db,preferences:settings};
   const name=docs(projectInfo?.name||db.meta.projectName);
   const payload=action==='save-current'?{source:localRef,state}:state;
   const file=await request(action,name,JSON.stringify(payload));
   if(file.cancelled)return false;
   if(action==='save-copy'){
    message('Копия сохранена');
    return true;
   }
   const saved=file.name||name, modified=projectSerial!==serial||dirty||saving;
   await persistCopy(saved,{...db,preferences:settings},null,file.local||null,modified);
   projectSetInfo({name:saved,path:saved,modified});
   if(route==='data')renderData();
   message(action==='save'?'Файл сохранён':'Файл обновлён');
   return true;
  }catch(error){message('Не удалось завершить сохранение. '+error.message);return false}
 }
 projectSaveInternal=async(saveAs=false)=>{
  if(saveAs)return saveLocal('save-copy');
  if(localRef?.uri)return saveLocal('save-current');
  if(legacyLocal){
   setRoute('data');
   message('Укажите прежний файл через «Обновить существующий файл» или откройте расписание на Яндекс Диске.');
   return false;
  }
  if(localRef?.readOnly){
   message('Файл доступен только для чтения. В разделе «Файлы» можно выбрать файл для обновления или сохранить копию.');
   return false;
  }
  return saveLocal('save');
 };
 function chooseExisting(){
  if($('#dialog').open)return;
  dialog('Обновить существующий файл?', '<p>Выберите файл .parallel, который нужно заменить текущим расписанием. Дальше кнопка «Сохранить» будет обновлять этот файл.</p>',[
   {text:'Отмена',action:()=>$('#dialog').close()},
   {text:'Выбрать файл',class:'primary',action:()=>{
    $('#dialog').close();
    projectTask(()=>saveLocal('save-to-existing'));
   }}
  ]);
 }
 async function sendFile(action,name,source){
  const blob=source instanceof Blob?source:new Blob([source]);
  const encoded=ParallelWire.toBase64(new Uint8Array(await blob.arrayBuffer()));
  const result=await request(action,name,encoded);
  return !result.cancelled;
 }
 download=(name,source)=>sendFile('export',name,source);
 window.parallelShareImage=async(name,blob)=>await sendFile('share',name,blob)?'Выберите приложение и получателя.':false;
 window.print=()=>request('print',document.title).catch(e=>message(e.message));
 document.addEventListener('visibilitychange',()=>{
  if(document.hidden&&connected&&dirty&&!saving)persist();
 });
 window.parallelAndroidBack=async()=>{
  const picker=$('#absence-picker');
  if(picker&&picker.getClientRects().length){
   picker.querySelector('[popovertargetaction=hide]').click();return;
  }
  if($('#dialog').open){
   if($('#dialog').dispatchEvent(new Event('cancel',{cancelable:true})))$('#dialog').close();
   return;
  }
  if(window.parallelPhoneBack?.())return;
  if(projectBusy)return;
  if(projectMenu){projectCloseMenu();return}
  if(studioPick){studioCancel();return}
  if(document.body.dataset.drawer){delete document.body.dataset.drawer;return}
  if(route!=='schedule'){setRoute('schedule');return}
  try{await projectFlush();await request('exit')}catch(e){message(e.message)}
 };
 const originalStatus=renderStatus;
 renderStatus=function(){
  originalStatus();
  const status=$('#save-state');
  if(!loading&&connected&&!saveError){
   status.textContent=cloudRef?.conflict?'Конфликт версий':projectModified?(cloudRef?'Правки на телефоне':'Есть правки'):cloudRef?.pendingHash?'Ждёт отправки':projectCloudStatus?'Проверить Диск':cloudRef?'Яндекс Диск':localRef?.uri?'Файл сохранён':'На телефоне';
   status.classList.toggle('unsaved',!!(projectModified||cloudRef?.conflict||cloudRef?.pendingHash||projectCloudStatus));
   status.onclick=cloudRef||projectCloudStatus?()=>window.parallelOpenDrive():null;
  }
  // WebView otherwise announces the Windows tooltip instead of the current state.
  status.removeAttribute('title');
  status.setAttribute('aria-label',status.textContent);
 };
 titles.data=['Файлы','Расписание на телефоне'];
 titles.conflicts[0]='Контроль';titles.history[0]='История';
 $('#project-menu-button').textContent='Открыть';
 $('#project-menu-button').onclick=()=>projectOpen();
 $('#exit-application').hidden=true;
 renderData=function(){
  $('#view').innerHTML=`<section class="panel phone-files">
   <h2>${h(projectInfo?.name||'Расписание')}</h2>
   <p>${db.classes.length} классов · ${db.teachers.length} учителей</p>
   ${schoolSummary()}
   <div class="project-actions"><button id="phone-open" class="primary">Открыть файл</button>
   <button id="phone-save">Сохранить копию в файл</button>
   ${cloudRef?'':'<button id="phone-save-existing">Обновить существующий файл…</button>'}<button id="phone-drive">Яндекс Диск</button><button id="phone-new">Новое расписание</button></div>
   <p>Правки автоматически остаются на телефоне. Перед удалением приложения сохраните файл в отдельную папку.</p>
   <p>«Сохранить» обновляет открытый файл .parallel или открытое расписание на Яндекс Диске. Для расписания из старой версии можно указать файл через «Обновить существующий файл».</p>
   <small>Параллель · Android · 5.4.57</small></section>`;
  $('#data-school-settings').onclick=schoolSettings;
  $('#phone-open').onclick=()=>projectOpen();
  $('#phone-save').onclick=()=>projectSave(true);
  $('#phone-save-existing')?.addEventListener('click',chooseExisting);
  $('#phone-drive').onclick=()=>window.parallelOpenDrive();
  $('#phone-new').onclick=()=>projectNew();
 };
 const previousRender=render;
 render=function(){
  previousRender();
  $('#page-description').textContent=route==='data'?'Рабочая копия и перенос между устройствами':$('#page-description').textContent;
  if(route!=='schedule'){delete document.body.dataset.drawer;return}
  $('.studio-matrix')?.style.setProperty('--phone-rows',Math.max(1,studioEntities.length));
  const area=$('.studio-toolbar-actions');
  if(!area||$('#mobile-reserve'))return;
  area.insertAdjacentHTML('beforeend','<button id="mobile-reserve" aria-label="Открыть резерв">Резерв</button>');
  $('#mobile-reserve').onclick=()=>{
   const body=document.body;
   if(body.dataset.drawer)delete body.dataset.drawer;
   else body.dataset.drawer='open';
   studioFit();
  };
  $('#studio-hint').textContent='Коснитесь урока, затем места для него. Назад — отмена выбора.';
  $('#studio-calculate').textContent=studioPeriod==='base'?'Расчёт основы':'Пересчёт';
  $('#studio-calculate').setAttribute('aria-label',studioPeriod==='base'?'Рассчитать основу':'Пересчитать день');
  $('[data-period="base"]').textContent='Основа';
  $('#studio-absence').textContent='Отсутствие';
 };
 const oldTake=studioTake;
 studioTake=function(id){
  oldTake(id);
  if(studioPick)delete document.body.dataset.drawer;
 };
 document.addEventListener('parallel:workspace-ready',async()=>{
  if(!await window.parallelProjectReady)return;
  projectSetInfo(cloudRef?phoneProjectInfo(savedName,cloudRef,localModified):{name:savedName,path:localRef?savedName:undefined,modified:!blank&&localModified});
  if(blank){
   setRoute('data');
   $('#page-title').textContent='Параллель';
   $('#page-description').textContent='Откройте расписание с компьютера или создайте новое';
  }
 },{once:true});
})();
