/* Files from the app folder work with the same Windows cloud history. */
(()=>{
 const files=window.parallelPhoneFiles;
 const call=(action,value)=>files.request('drive-'+action,'',typeof value==='string'?value:JSON.stringify(value??{}));
 const localSave=projectSaveInternal;
 const stateData=()=>({...db,preferences:settings});
 let waiting=false,refreshing=false;

 async function contentHash(data,legacy=false){
  const {preferences,...content}=data;
  if(!legacy&&preferences?.roomPolicy)content.preferences={roomPolicy:preferences.roomPolicy};
  const bytes=new TextEncoder().encode(JSON.stringify(content));
  const hash=await crypto.subtle.digest('SHA-256',bytes);
  return Array.from(new Uint8Array(hash),byte=>byte.toString(16).padStart(2,'0')).join('');
 }
 async function matchesCloud(hash,expected,data){
  if(hash===expected)return true;
  // Before 5.4.56 the digest did not include room rules. A dirty project
  // must be saved explicitly before that older digest can be replaced.
  return !!(expected&&!projectModified&&data.preferences?.roomPolicy&&await contentHash(data,true)===expected);
 }

 async function saveCloud(name,ref){
  await projectFlush();
  const state=stateData(),serialized=JSON.stringify(state);
  const hash=await contentHash(state), title=name+'.parallel';
  if(ref){
   if(!ref.pendingHash&&!ref.conflict&&await matchesCloud(hash,ref.baseHash,state)){
    const unchanged={...ref,baseHash:hash};
    await files.persistCopy(title,state,unchanged,null,false);
    projectSetInfo(files.projectInfo(title,unchanged,false));
    message('Нет изменений для отправки на Диск.');
    setTimeout(()=>refreshCloud(),0);
    return true;
   }
   // Record the user's Save before attempting the network operation.
   const pending={...ref,pendingHash:hash};
   await files.persistCopy(title,state,pending,null,false);
   projectSetInfo(files.projectInfo(title,pending,false));
  }
  try{
   const saved=await call('save',{name,ref,state:serialized});
   const cloud={...saved.ref,baseHash:hash};
   await files.persistCopy(title,stateData(),cloud,null,false);
   projectCloudStatus='';
   projectSetInfo(files.projectInfo(title,cloud,false));
   message(cloud.conflict?'Версия записана. Есть параллельное сохранение. Откройте историю версий.':'Сохранено на Яндекс Диске');
   return true;
  }catch(error){
   if(!ref)throw error;
   const pending={...files.cloud(),conflict:!!(ref.conflict||error.cloudConflict),warning:error.message};
   await files.persistCopy(title,stateData(),pending,null,false);
   projectSetInfo(files.projectInfo(title,pending,false));
   projectCloudStatus=error.message;
   renderStatus();
   message(error.message+' Рабочая копия остаётся на телефоне.');
   return false;
  }
 }

 projectSaveInternal=async(saveAs=false)=>{
  const cloud=files.cloud();
  if(!cloud||saveAs)return localSave(saveAs);
  try{return await saveCloud(cloud.name,cloud)}
  catch(error){message(error.message+' Рабочая копия остаётся на телефоне.');return false}
 };

 async function openSelection(file,next){
  const nextRef={...file.ref,baseHash:await contentHash(next)};
  projectCloudStatus='';
  await files.openCloud(file,next,nextRef);
  message(nextRef.conflict?'Есть параллельное сохранение. Откройте историю версий.':'');
 }

 async function promptReplace(){
  const linked=files.cloud();
  if(linked&&!linked.pendingHash&&await matchesCloud(await contentHash(stateData()),linked.baseHash,stateData()))return true;
  if(!projectModified&&!linked)return true;
  return new Promise(resolve=>{
   let answered=false;
   const modal=$('#dialog');
   const close=()=>{if(!modal.open&&!answered){answered=true;resolve(false)}};
   dialog('Открыть другое расписание?', '<p>Сохраните текущие правки отдельным файлом, чтобы их можно было открыть позже.</p>',[
    {text:'Вернуться',action:()=>modal.close()},
    {text:'Сохранить копию и продолжить',class:'primary',action:async()=>{
     const release=projectHoldDialog(modal);
     try{
      if(await localSave(true)){answered=true;modal.close();resolve(true)}
     }finally{release()}
    }}
   ]);
   modal.addEventListener('close',close,{once:true});
  });
 }

 const localConfirm=projectConfirm;
 projectConfirm=()=>files.cloud()?.pendingHash?promptReplace():localConfirm();

 function driveDialog(connection,selectedName,selectedVersion){
  const active=connection.connected;
  const linked=files.cloud();
  const name=(projectInfo?.name||db.meta.projectName||'Расписание').replace(/\.parallel$/i,'');
  const controls=active?`<p><strong>${h(connection.login||'Яндекс ID подключён')}</strong></p>
   ${linked?`<p>Открыто на Диске · <strong>${h(linked.name)}</strong>. «Сохранить» обновляет это расписание.</p>`:''}
   ${linked?.warning||projectCloudStatus?`<p class="yandex-warning" role="alert">${h(linked?.warning||projectCloudStatus)}</p>`:''}
   ${linked?.pendingHash&&!linked.conflict?'<button id="phone-drive-retry">Повторить отправку</button>':''}
   <label class="field">Расписание<select id="phone-drive-project" disabled></select></label>
   <button id="phone-drive-open" class="primary" disabled>Открыть с Яндекс Диска</button>
   <button id="phone-drive-update" hidden>Записать мои правки в это расписание…</button>
   <details id="phone-drive-history"><summary>История версий</summary>
    <label class="field">Версия<select id="phone-drive-version" disabled></select></label>
    <button id="phone-drive-open-history" disabled>Открыть выбранную версию</button>
    <button id="phone-drive-restore" disabled>Сделать актуальной</button>
   </details>
   <details>
    <summary>Создать отдельное расписание</summary>
    <label class="field">Название<input id="phone-drive-name" maxlength="80" value="${h(name)}"></label>
    <button id="phone-drive-copy">Создать расписание на Диске</button>
   </details>
   <button id="phone-drive-logout">Выйти из Яндекс ID</button>`:
   `<p>Войдите под тем же Яндекс ID, что на компьютере.</p>
    <details><summary>Настройки входа</summary>
     <label class="field">Client ID<input id="phone-drive-client" autocomplete="off" value="${h(connection.clientId||'')}"></label>
     <label class="field">Client Secret, если требуется<input id="phone-drive-secret" type="password" autocomplete="off"></label>
    </details>
    <button id="phone-drive-login" class="primary">${connection.pending?'Отменить вход':'Войти через Яндекс ID'}</button>
    <button id="phone-drive-logout" ${connection.pending?'hidden':''}>Сбросить сохранённый вход</button>`;
  dialog('Яндекс Диск',`<div class="phone-cloud" id="phone-cloud">${controls}<p id="phone-drive-status" role="status">${h(connection.error||'')}</p></div>`,
   [{text:'Закрыть',action:()=>$('#dialog').close()}]);
  const view=$('#phone-cloud');
  const status=$('#phone-drive-status');
  const current=()=>view.isConnected&&$('#dialog').open;
  const show=error=>{if(current())status.textContent=error.message||error};
  const lock=async button=>{
   button.disabled=true;
   return ()=>{if(button.isConnected)button.disabled=false};
  };

  $('#phone-drive-logout').onclick=async()=>{
   try{await call('logout');if(current())driveDialog(await call('status'))}
   catch(error){show(error)}
  };
  if(!active){
   async function poll(){
    if(!current())return;
    try{
     const info=await call('status');
     if(!current())return;
     if(info.pending){setTimeout(poll,800);return}
     if(info.connected){
      $('#dialog').close();
      projectCheckLatest=true;
      if(!await refreshCloud()&&!$('#dialog').open&&!projectBusy)driveDialog(info);
     }else driveDialog(info);
    }catch(error){show(error)}
   }
   $('#phone-drive-login').onclick=async event=>{
    const release=await lock(event.currentTarget);
    try{
     if(connection.pending)await call('logout');
     else await call('login',{clientId:$('#phone-drive-client').value,secret:$('#phone-drive-secret').value});
     if(current())driveDialog(await call('status'));
    }catch(error){show(error);release()}
   };
   if(connection.pending){
    status.textContent='Завершите вход в браузере и вернитесь в «Параллель».';
    setTimeout(poll,650);
   }
   return;
  }

  const projects=$('#phone-drive-project'),versions=$('#phone-drive-version'),open=$('#phone-drive-open');
  const update=$('#phone-drive-update');
  $('#phone-drive-retry')?.addEventListener('click',()=>{$('#dialog').close();projectSave()});
  update.onclick=()=>{
   const tips=entries.filter(item=>item.tip);
   if(!linked?.pendingHash||projects.value!==linked.name||tips.length!==1)return;
   const head=tips[0],stamp=new Date(head.created).toLocaleString('ru-RU');
   dialog('Обновить «'+linked.name+'» на Диске?',`<p>Ваш вариант станет актуальным на всех устройствах. Версия от ${h(stamp)} останется в истории. Если кто-то успеет внести новые изменения, отправка остановится.</p>`,[
    {text:'Назад',action:()=>driveDialog(connection)},
    {text:'Записать мои правки',class:'primary',action:async()=>{
     $('#dialog').close();
     try{await projectTask(()=>saveCloud(linked.name,{...linked,version:head.file,conflict:false,baseHash:null}))}
     catch(error){message(error.message)}
    }}
   ]);
  };
  const openHistory=$('#phone-drive-open-history'),restore=$('#phone-drive-restore');
  let listed=0, entries=[];
  function historySelection(){
   const chosen=entries.find(item=>item.file===versions.value);
   openHistory.disabled=!chosen;
   restore.disabled=!chosen||chosen.tip&&entries.filter(item=>item.tip).length===1;
  }
  async function listVersions(){
   const batch=++listed;
   versions.disabled=true;
   open.disabled=true;
   update.hidden=true;
   entries=[];versions.replaceChildren();historySelection();
   if(!projects.value)return;
   try{
    const {items}=await call('versions',projects.value);
    if(!current()||batch!==listed)return;
    entries=items;
    const tips=items.filter(item=>item.tip);
    versions.replaceChildren(...items.map(item=>{
     const stamp=new Date(item.created);
     const label=Number.isNaN(+stamp)?item.file:stamp.toLocaleString('ru-RU');
     return new Option(label+(item.tip?' · последняя':''),item.file);
    }));
    if(tips.length>1){
     versions.insertBefore(new Option('Выберите версию',''),versions.firstChild);
     versions.value='';
     $('#phone-drive-history').open=true;
    }
    if(projects.value===selectedName&&items.some(item=>item.file===selectedVersion))versions.value=selectedVersion;
    versions.disabled=!items.length;
    open.disabled=tips.length!==1;
    update.hidden=!(tips.length===1&&linked?.conflict&&linked.pendingHash&&linked.name===projects.value);
    historySelection();
    status.textContent=connection.error|| (tips.length>1?'На Диске несколько новых версий. Выберите нужную.':items.length?'':'У расписания пока нет версий.');
   }catch(error){if(batch===listed)show(error)}
  }
  projects.onchange=listVersions;
  versions.onchange=historySelection;
  async function openDocument(name,version,heads=null){
   $('#dialog').close();
   await projectTask(async()=>{
    try{
     await projectFlush();
     if(!await promptReplace())return;
     const file=await call(heads?'restore':'open',{name,version,heads});
     await openSelection(file,normalize(files.read(file)));
    }catch(error){
     if(!$('#dialog').open)driveDialog({...connection,error:error.message},name,version);
    }
   });
  }
  open.onclick=()=>openDocument(projects.value,'');
  openHistory.onclick=()=>openDocument(projects.value,versions.value);
  restore.onclick=()=>{
   const name=projects.value,version=versions.value,heads=entries.filter(item=>item.tip).map(item=>item.file);
   dialog('Сделать выбранную версию актуальной?', '<p>Появится новая актуальная версия. Все уже сохранённые версии останутся в истории.</p>',[
    {text:'Назад',action:()=>driveDialog(connection,name,version)},
    {text:'Сделать актуальной',class:'primary',action:()=>openDocument(name,version,heads)}
   ]);
  };
  $('#phone-drive-copy').onclick=async event=>{
   const button=event.currentTarget,release=await lock(button);
   const name=$('#phone-drive-name').value.trim().replace(/\.parallel$/i,'');
   if(!name){show('Введите название расписания.');release();return}
   status.textContent='Сохраняем на Диск…';
   try{
    await projectTask(()=>saveCloud(name,null));
    if(current())$('#dialog').close();
   }catch(error){show(error)}
   finally{release()}
  };
  call('projects').then(({items})=>{
   if(!current())return;
   projects.replaceChildren(...items.sort((a,b)=>a.localeCompare(b,'ru')).map(name=>new Option(name,name)));
   const preferred=selectedName||linked?.name;
   if(items.includes(preferred))projects.value=preferred;
   projects.disabled=!items.length;
   if(items.length)listVersions();
   else status.textContent='На Диске пока нет расписаний.';
  }).catch(show);
 }

 window.parallelOpenDrive=async()=>{
  if(waiting||projectBusy||$('#dialog').open)return;
  waiting=true;
  try{driveDialog(await call('status'))}
  catch(error){message(error.message)}
  finally{waiting=false}
 };

 async function refreshCloud(){
  if(refreshing||waiting||projectBusy||projectEditing()||$('#dialog').open)return false;
  const cloud=files.cloud();
  if(!cloud&&!files.empty())return false;
  refreshing=true;
  try{
   await projectFlush();
   if(projectBusy||$('#dialog').open||files.cloud()!==cloud)return false;
   const info=projectInfo,serial=projectSerial;
   const unchanged=()=>files.cloud()===cloud&&info===projectInfo&&serial===projectSerial&&!projectBusy&&!projectEditing()&&!$('#dialog').open&&!dirty&&!saving;
   const hash=cloud?await contentHash(stateData()):'';
   if(!unchanged())return false;
   if(cloud?.pendingHash){
    if(!await matchesCloud(hash,cloud.pendingHash,stateData())){
     if(!projectModified)projectSetInfo({...projectInfo,modified:true});
     return false;
    }
    if(cloud.conflict)return false;
    const status=await call('status');
    if(!unchanged()||!status.connected)return false;
    return await projectTask(()=>saveCloud(cloud.name,cloud));
   }
   if(cloud&&(!cloud.baseHash||!await matchesCloud(hash,cloud.baseHash,stateData()))){
    if(!projectModified)projectSetInfo({...projectInfo,modified:true});
    return false;
   }
   const status=await call('status');
   if(!unchanged()||!status.connected)return false;
   const {ref}=await call('latest',{ref:cloud,atLaunch:projectCheckLatest&&!cloud?.conflict});
   if(!unchanged())return false;
   projectCloudStatus='';
   renderStatus();
   if(!ref||ref.name===cloud?.name&&ref.version===cloud?.version){projectCheckLatest=false;return false}
   const file=await call('open',ref);
   const next=normalize(files.read(file));
   if(!unchanged()||cloud&&await contentHash(stateData())!==hash||!unchanged())return false;
   return await projectTask(async()=>{await openSelection(file,next);return true});
  }catch(error){
   projectCloudStatus='Яндекс Диск · '+error.message;
   renderStatus();
   return false;
  }finally{refreshing=false}
 }
 watchProjectCloud(refreshCloud);
})();
