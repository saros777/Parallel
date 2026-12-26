/* Android keeps the current workspace inside the app. Only the system picker
   reads or writes user documents. The shared editor still owns scheduling. */
(()=>{
 const bridge=window.ParallelAndroid, pending=new Map();
 let serial=0, savedName='', blank=false, cloudRef=null;
 window.parallelAndroidResult=(id,result)=>{
  const task=pending.get(id);
  if(!task)return;
  pending.delete(id);
  if(result.ok||result.cancelled)task.resolve(result);
  else task.reject(Error(result.error||'Операция не выполнена.'));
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
 async function persistCopy(name,state,ref){
  await request('persist',name,JSON.stringify(ref?{state,cloud:ref}:state));
  savedName=name;
  cloudRef=ref;
 }
 window.parallelPhoneFiles={
  request,read,persistCopy,
  cloud:()=>cloudRef,
  async openCloud(file,state,ref){
   await persistCopy(file.name,state,ref);
   projectAdopt(state,{name:file.name,cloud:true,cloudProject:ref.name,modified:false});
  }
 };
 const adopt=projectAdopt;
 projectAdopt=function(next,info){
  if(!info?.cloud)cloudRef=null;
  adopt(next,info);
 };
 function emptyProject(){
  const today=new Date(),year=today.getFullYear()-(today.getMonth()<8?1:0);
  const project=PM.newProject(null,'Расписание',year+'-'+(year+1),false);
  project.meta.subjectCatalogRevision=SubjectCatalog.revision;
  project.preferences.studioViewState={period:'weeks',date:new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Moscow'}).format(today)};
  return project;
 }
 const localFetch=window.fetch.bind(window);
 window.fetch=async(input,init={})=>{
  if(input!=='/api/state')return localFetch(input,init);
  if(init.method==='PUT'){
   const {state}=JSON.parse(init.body);
   const name=projectInfo?.name||savedName||'Расписание.parallel';
   await persistCopy(name,state,cloudRef);
   return Response.json({revision:revision+1});
  }
  const stored=await request('load');
  blank=!stored.token;
  savedName=stored.name||'Расписание.parallel';
  const loaded=blank?emptyProject():readDocument(stored);
  if(loaded?.state?.meta)cloudRef=loaded.cloud||null;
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
   await persistCopy(name,state,null);
   projectAdopt(state,{name,modified:false});
   message('');
  }catch(error){message('Не удалось открыть расписание. '+error.message)}
 });
 projectSaveInternal=async()=>{
  try{
   await projectFlush();
   db.preferences=settings;
   const name=docs(projectInfo?.name||db.meta.projectName),snapshot=JSON.stringify(db);
   const file=await request('save',name,snapshot);
   if(file.cancelled)return false;
   savedName=file.name||name;
   projectSetInfo({name:savedName,cloud:!!cloudRef,cloudProject:cloudRef?.name,modified:!!cloudRef&&projectModified});
   await persistCopy(savedName,db,cloudRef);
   message('Файл сохранён');
   return true;
  }catch(error){message('Не удалось завершить сохранение. '+error.message);return false}
 };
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
  if(!loading&&connected&&!saving&&!dirty&&!saveError){
   $('#save-state').textContent=cloudRef?(projectModified?'Копия на телефоне':'Яндекс Диск'):projectModified?'Копия на телефоне':'На телефоне';
  }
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
   <div class="project-actions"><button id="phone-open" class="primary">Открыть файл</button>
   <button id="phone-save">Сохранить копию в файл</button><button id="phone-drive">Яндекс Диск</button><button id="phone-new">Новое расписание</button></div>
   <p>Правки автоматически остаются на телефоне. Перед удалением приложения сохраните файл в отдельную папку.</p>
   <p>Для переноса с компьютера выберите файл .parallel в приложении «Файлы». Чтобы вернуть изменения на ПК, нажмите «Сохранить» и выберите папку. Для синхронизации используйте «Яндекс Диск».</p>
   <small>Параллель · Android · 5.4.50</small></section>`;
  $('#phone-open').onclick=()=>projectOpen();
  $('#phone-save').onclick=()=>projectSave(true);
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
  projectSetInfo({name:savedName,cloud:!!cloudRef,cloudProject:cloudRef?.name,modified:!blank&&!cloudRef});
  if(blank){
   setRoute('data');
   $('#page-title').textContent='Параллель';
   $('#page-description').textContent='Откройте расписание с компьютера или создайте новое';
  }
 },{once:true});
})();
