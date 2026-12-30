/* Cloud documents share the ordinary project save and recovery flow. */
async function showYandexDisk(){
 const native=projectNative();
 if(!native||projectBusy||$('#dialog').open)return;
 let connection,projects=[],versions=[];
 let listRequest=0,versionRequest=0;
 const active=()=>!!$('#yandex-disk')&&$('#dialog').open;
 const label=(text,value)=>`<option value="${h(value)}">${h(text)}</option>`;
 const fail=error=>{if(active())$('#yandex-status').textContent=error.message||String(error)};
 const close={text:'Закрыть',action:()=>$('#dialog').close()};
 try{connection=await native.YandexConnectionStatus()}catch(error){message(error.message||String(error));return}
 if($('#dialog').open||projectBusy)return;
 renderCloudDialog();

 function renderCloudDialog(){
  const connected=connection.connected,pending=connection.pending;
  const defaultName=projectInfo?.name&&projectInfo.name!=='Без названия.parallel'?projectInfo.name.replace(/\.parallel$/i,''):db.meta.projectName||'Расписание';
  const identity=connection.login?'Аккаунт · '+connection.login:'Яндекс ID подключён';
  dialog('Яндекс Диск',`<div id="yandex-disk">${connected?`
   <div class="yandex-account"><strong>${h(identity)}</strong><button id="yandex-sign-out">Выйти</button></div>
   ${projectInfo?.cloud?`<p>Открыто на Диске · <strong>${h(projectInfo.cloudProject)}</strong>. «Сохранить» обновляет это расписание.</p>`:''}
   ${projectInfo?.cloudPending||projectCloudStatus?`<p class="yandex-warning" role="alert">${h(projectInfo?.cloudWarning||projectCloudStatus||'Есть неотправленные изменения.')}</p>`:''}
   ${projectInfo?.cloudPending&&!projectInfo.cloudConflict?'<button id="yandex-retry">Повторить отправку</button>':''}
   <section class="yandex-section">
    <h3>Открыть расписание</h3>
    <label class="field">Расписание<select id="yandex-project" disabled aria-label="Облачное расписание"></select></label>
    <div class="yandex-actions"><button id="yandex-open" class="primary" disabled>Открыть с Диска</button><button id="yandex-refresh">Обновить список</button></div>
    <button id="yandex-update" hidden>Записать мои правки в это расписание…</button>
    <p id="yandex-versions-note" class="hint" hidden></p>
    <details id="yandex-history"><summary>История версий</summary>
     <label class="field">Версия<select id="yandex-version" disabled></select></label>
     <div class="yandex-actions"><button id="yandex-open-history" disabled>Открыть выбранную версию</button><button id="yandex-restore" disabled>Сделать актуальной</button></div>
    </details>
   </section>
   <details class="yandex-section">
    <summary>Создать отдельное расписание</summary>
    <label class="field">Название<input id="yandex-name" maxlength="80" value="${h(defaultName)}"></label>
    <div class="yandex-actions"><button id="yandex-copy">Сохранить текущее расписание на Диск</button></div>
   </details>`:`
   <p>Войдите в Яндекс ID, чтобы сохранять и открывать расписания на других компьютерах.</p>
   <label class="field">Client ID приложения из Яндекс OAuth<input id="yandex-client" type="text" maxlength="128" value="${h(connection.clientId||'')}" autocomplete="off" spellcheck="false"></label>
   <details class="yandex-oauth-details"><summary>Настройки регистрации приложения</summary>
    <p>Адрес возврата <code>http://127.0.0.1:42179/oauth/callback</code></p>
    <p>Разрешения <code>cloud_api:disk.app_folder</code> и <code>login:info</code></p>
    <button id="yandex-settings">Открыть Яндекс OAuth</button>
    <label class="field">Client Secret, если требуется вашей регистрацией<input id="yandex-secret" type="password" maxlength="128" autocomplete="off" spellcheck="false"></label>
   </details>`}
   ${native.CheckYandexNetwork?'<button id="yandex-network">Проверить связь</button>':''}
   <p id="yandex-status" role="status">${h(pending?'Завершите вход в браузере.':connection.error||'')}</p>
   </div>`,[close,...connected?[]:[{text:pending?'Отменить вход':'Войти через Яндекс ID',class:'primary',action:loginAction}]]);
  const probe=$('#yandex-network');
  if(probe)probe.onclick=async()=>{
   probe.disabled=true;
   const output=$('#yandex-status');
   output.textContent='Проверяю доступ к Яндексу…';
   try{
    const results=await native.CheckYandexNetwork();
    if(probe.isConnected)output.replaceChildren(...results.map(({service,issue})=>{
     const line=document.createElement('span');
     line.style.display='block';
     line.textContent=service+' — '+(issue||'связь есть');
     return line;
    }));
   }catch(error){if(probe.isConnected)fail(error)}
   finally{if(probe.isConnected)probe.disabled=false}
  };
  if(connected){
   const project=$('#yandex-project'),version=$('#yandex-version');
   project.onchange=()=>loadVersions(project.value);
   version.onchange=()=>updateVersionNote();
   $('#yandex-refresh').onclick=()=>loadProjects(project.value);
   $('#yandex-open').onclick=()=>openCloudProject(project.value,'');
   $('#yandex-retry')?.addEventListener('click',()=>{$('#dialog').close();projectSave()});
   $('#yandex-update').onclick=()=>confirmUpdate(project.value);
   $('#yandex-open-history').onclick=()=>openCloudProject(project.value,version.value);
   $('#yandex-restore').onclick=()=>confirmRestore(project.value,version.value);
   $('#yandex-copy').onclick=saveCopy;
   $('#yandex-sign-out').onclick=signOut;
   loadProjects(projectInfo?.cloudProject);
  }else{
   $('#yandex-settings').onclick=async()=>{try{await native.OpenYandexOAuthSettings()}catch(error){fail(error)}};
   if(pending)watchSignIn();
  }
 }
 async function loginAction(){
  const root=$('#yandex-disk'),button=$('#dialog-action-1');
  button.disabled=true;
  try{
   if(connection.pending)await native.SignOutYandex();
   else await native.SignInYandex($('#yandex-client').value,$('#yandex-secret').value);
   connection=await native.YandexConnectionStatus();
   if(root.isConnected&&active()){
    if(!connection.clientId)connection.clientId=root.querySelector('#yandex-client')?.value||'';
    if(connection.connected&&await resumeYandexProject(root))return;
    if(root.isConnected&&active())renderCloudDialog();
   }
  }catch(error){if(root.isConnected){fail(error);button.disabled=false}}
 }
 function watchSignIn(){
  const root=$('#yandex-disk');
  setTimeout(async()=>{
   if(!root.isConnected||!active())return;
   try{
    const status=await native.YandexConnectionStatus();
    if(!root.isConnected||!active())return;
    if(status.pending){watchSignIn();return}
    connection={...status,clientId:status.clientId||$('#yandex-client').value};
    if(status.connected&&await resumeYandexProject(root))return;
    if(root.isConnected&&active())renderCloudDialog();
   }catch(error){fail(error)}
  },750);
 }
 async function signOut(){
  const release=projectHoldDialog();
  try{await native.SignOutYandex();connection=await native.YandexConnectionStatus();renderCloudDialog()}
  catch(error){fail(error)}
  finally{release()}
 }
 async function loadProjects(preferred){
  const request=++listRequest,root=$('#yandex-disk'),select=$('#yandex-project');
  versionRequest++;select.disabled=true;$('#yandex-version').disabled=true;$('#yandex-open').disabled=true;$('#yandex-update').hidden=true;
  $('#yandex-status').textContent='Читаю список с Яндекс Диска…';
  try{
   const result=await native.YandexProjects();
   if(request!==listRequest||!root.isConnected||!active())return;
   projects=result||[];
   select.innerHTML=projects.map(p=>label(p.name,p.name)).join('')||label('Расписаний пока нет','');
   if(projects.some(p=>p.name===preferred))select.value=preferred;
   select.disabled=!projects.length;
   await loadVersions(select.value);
  }catch(error){if(request===listRequest&&root.isConnected)fail(error)}
 }
 async function loadVersions(name){
  const request=++versionRequest,root=$('#yandex-disk'),select=$('#yandex-version');
  versions=[];select.innerHTML='';select.disabled=true;$('#yandex-open').disabled=true;$('#yandex-update').hidden=true;updateVersionNote();
  if(!name){$('#yandex-status').textContent='';return}
  $('#yandex-status').textContent='Читаю версии…';
  try{
   const result=await native.YandexVersions(name);
   if(request!==versionRequest||!root.isConnected||!active())return;
   versions=result||[];
   const formatter=new Intl.DateTimeFormat('ru-RU',{dateStyle:'short',timeStyle:'medium'});
   select.innerHTML=versions.map((v,index)=>{
    const time=new Date(v.created);
    const timestamp=Number.isFinite(time.getTime())&&time.getFullYear()>1?formatter.format(time):'Дата неизвестна';
    return label(`${timestamp} · ${v.tip?'Актуальная':'Предыдущая'} версия ${index+1}`,v.file);
   }).join('')||label('Версий пока нет','');
   select.disabled=!versions.length;
   const heads=versions.filter(v=>v.tip);
   $('#yandex-open').disabled=heads.length!==1;
   $('#yandex-update').hidden=!(heads.length===1&&name===projectInfo?.cloudProject&&projectInfo.cloudPending&&projectInfo.cloudConflict);
   if(heads.length>1)$('#yandex-history').open=true;
   $('#yandex-status').textContent='';updateVersionNote();
  }catch(error){if(request===versionRequest&&root.isConnected)fail(error)}
 }
 function confirmUpdate(name){
  const heads=versions.filter(v=>v.tip);
  if(heads.length!==1||name!==projectInfo?.cloudProject)return;
  const head=heads[0],stamp=new Date(head.created).toLocaleString('ru-RU');
  dialog('Обновить «'+name+'» на Диске?',`<p>Ваш вариант станет актуальным на всех устройствах. Версия от ${h(stamp)} останется в истории. Если кто-то успеет внести новые изменения, отправка остановится.</p>`,[
   {text:'Назад',action:renderCloudDialog},
   {text:'Записать мои правки',class:'primary',action:async()=>{
    $('#dialog').close();
    await projectTask(async()=>{
     try{
      await projectFlush();
      const info=await native.SaveYandexRevision(name,head.file);
      projectCloudStatus='';projectSetInfo(info);
      message(info.cloudWarning||'Расписание обновлено на Яндекс Диске · '+info.name);
     }catch(error){message(error.message||String(error))}
    });
   }}
  ]);
 }
 function updateVersionNote(){
  const note=$('#yandex-versions-note'),selected=versions.find(v=>v.file===$('#yandex-version').value);
  const branches=versions.filter(v=>v.tip).length>1;
  note.hidden=!branches;
  note.textContent='Одновременно сохранено несколько версий. Просмотрите их в истории и выберите, какую сделать актуальной.';
  $('#yandex-open-history').disabled=!selected;
  $('#yandex-restore').disabled=!selected||selected.tip&&!branches;
 }
 function confirmRestore(name,version){
  const heads=versions.filter(v=>v.tip).map(v=>v.file);
  if(!name||!version||!heads.length)return;
  dialog('Сделать выбранную версию актуальной?', '<p>Появится новая актуальная версия. Все уже сохранённые версии останутся в истории.</p>',[
   {text:'Назад',action:renderCloudDialog},
   {text:'Сделать актуальной',class:'primary',action:()=>openCloudProject(name,version,heads)}
  ]);
 }
 async function openCloudProject(name,version,heads=null){
  if(!name)return;
  $('#dialog').close();
  await projectTask(async()=>{
   try{
    await projectFlush();if(!await projectConfirm())return;
    const selected=heads?await native.RestoreYandexVersion(name,version,heads):await native.ReadYandexProject(name,version);
    const next=normalize(JSON.parse(await ParallelWire.decode(selected.content)));
    const info=await native.ActivateProject(selected.token);
    projectAdopt(next,info);
    message(info.cloudConflict?'Сохранено одновременно с другой версией. Проверьте историю.':heads?'Актуальная версия восстановлена · '+info.name:'Открыто с Яндекс Диска · '+info.name);
   }catch(error){message('Не удалось открыть с Яндекс Диска. '+(error.message||error))}
  });
 }
 async function saveCopy(){
  const name=$('#yandex-name').value.trim();
  if(!name){fail('Введите название расписания');return}
  const release=projectHoldDialog();
  try{
   $('#yandex-status').textContent='Сохраняю на Яндекс Диск…';
   await projectTask(async()=>{
    await projectFlush();
    const info=await native.SaveYandexCopy(name);
    projectSetInfo(info);$('#dialog').close();
    message(info.cloudWarning||'Сохранено на компьютере и Яндекс Диске · '+info.name);
   });
  }catch(error){fail(error)}
  finally{release()}
 }
}
let yandexResumeRunning=false;
async function resumeYandexProject(loginDialog=null){
 const native=projectNative();
 const dialog=$('#dialog'),sameDialog=()=>loginDialog?loginDialog.isConnected&&dialog.open:!dialog.open;
 if(!native?.ResumeYandexProject||yandexResumeRunning||projectBusy||window.parallelClosing||!sameDialog())return false;
 yandexResumeRunning=true;
 try{
  await projectFlush();
  if(projectBusy||!sameDialog())return false;
  if(loginDialog)$('#yandex-status').textContent='Проверяю последнюю версию на Яндекс Диске…';
  let infoAtStart=projectInfo;
  const serial=projectSerial;
  const unchanged=()=>projectInfo===infoAtStart&&projectSerial===serial&&!dirty&&!saving&&!projectBusy&&!projectEditing()&&!window.parallelClosing&&sameDialog();
  if(infoAtStart?.cloudPending){
   if(infoAtStart.cloudConflict||!native.RetryYandexSave)return false;
   const sent=await native.RetryYandexSave();
   if(!unchanged())return false;
   projectSetInfo(sent);
   if(sent.cloudWarning){
    projectCloudStatus=sent.cloudWarning;
    renderStatus();
   }
   if(sent.cloudPending)return false;
   infoAtStart=projectInfo;
  }
  const selected=(projectCheckLatest||loginDialog)&&native.ResumeLatestYandexProject?
   await native.ResumeLatestYandexProject():await native.ResumeYandexProject();
  if(!unchanged())return false;
  projectCheckLatest=false;
  projectCloudStatus='';
  renderStatus();
  if(!selected.token)return false;
  const next=normalize(JSON.parse(await ParallelWire.decode(selected.content)));
  if(!unchanged())return false;
  return await projectTask(async()=>{
   const info=await native.ActivateProject(selected.token);
   if(loginDialog?.isConnected)dialog.close();
   projectAdopt(next,info);
   message('Открыта актуальная версия с Яндекс Диска · '+info.name);
   return true;
  });
 }catch(error){
  const detail=error.message||String(error);
  projectCloudStatus='Яндекс Диск · '+detail;
  renderStatus();
  if(loginDialog?.isConnected)$('#yandex-status').textContent=detail;
  return false;
 }finally{yandexResumeRunning=false}
}
watchProjectCloud(resumeYandexProject);
