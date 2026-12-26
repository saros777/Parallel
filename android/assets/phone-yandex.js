/* Files from the app folder work with the same Windows cloud history. */
(()=>{
 const files=window.parallelPhoneFiles;
 const call=(action,value)=>files.request('drive-'+action,'',typeof value==='string'?value:JSON.stringify(value??{}));
 const localSave=projectSaveInternal;
 const stateData=()=>({...db,preferences:settings});
 let waiting=false;

 async function contentHash(data){
  const {preferences,...content}=data;
  const bytes=new TextEncoder().encode(JSON.stringify(content));
  const hash=await crypto.subtle.digest('SHA-256',bytes);
  return Array.from(new Uint8Array(hash),byte=>byte.toString(16).padStart(2,'0')).join('');
 }

 async function saveCloud(name,ref){
  await projectFlush();
  const state=stateData(),serialized=JSON.stringify(state);
  const hash=await contentHash(state);
  const saved=await call('save',{name,ref,state:serialized});
  const changed=serialized!==JSON.stringify(stateData());
  const cloud={...saved.ref,baseHash:hash};
  await files.persistCopy(name+'.parallel',stateData(),cloud);
  projectSetInfo({name:name+'.parallel',cloud:true,cloudProject:cloud.name,modified:changed});
  message(cloud.conflict?'Версия записана. На Диске есть ещё одна новая версия.':'Сохранено на Яндекс Диске');
  return true;
 }

 projectSaveInternal=async(saveAs=false)=>{
  const cloud=files.cloud();
  if(!cloud||saveAs)return localSave(saveAs);
  try{return await saveCloud(cloud.name,cloud)}
  catch(error){message(error.message+' Рабочая копия остаётся на телефоне.');return false}
 };

 async function adoptCloud(name,version,allowDirty){
  await projectFlush();
  const startingState=JSON.stringify(stateData());
  if(!allowDirty&&await contentHash(stateData())!==files.cloud()?.baseHash)return;
  const file=await call('open',{name,version});
  const next=normalize(files.read(file));
  if(JSON.stringify(stateData())!==startingState)throw Error('Расписание изменилось во время загрузки. Повторите открытие.');
  const nextRef={...file.ref,baseHash:await contentHash(next)};
  await files.openCloud(file,next,nextRef);
  message('');
 }

 async function promptReplace(){
  const linked=files.cloud();
  if(linked&&await contentHash(stateData())===linked.baseHash)return true;
  if(!projectModified&&!linked)return true;
  return new Promise(resolve=>{
   let answered=false;
   const modal=$('#dialog');
   const close=()=>{if(!modal.open&&!answered){answered=true;resolve(false)}};
   dialog('Открыть другое расписание?', '<p>Текущая рабочая копия будет заменена. Чтобы её сохранить, вернитесь и нажмите «Сохранить».</p>',[
    {text:'Вернуться',action:()=>modal.close()},
    {text:'Открыть расписание',action:()=>{answered=true;modal.close();resolve(true)}}
   ]);
   modal.addEventListener('close',close,{once:true});
  });
 }

 function driveDialog(connection,selectedName,selectedVersion){
  const active=connection.connected;
  const linked=files.cloud();
  const name=(projectInfo?.name||db.meta.projectName||'Расписание').replace(/\.parallel$/i,'');
  const controls=active?`<p><strong>${h(connection.login||'Яндекс ID подключён')}</strong></p>
   <label class="field">Расписание<select id="phone-drive-project" disabled></select></label>
   <label class="field">Версия<select id="phone-drive-version" disabled></select></label>
   <button id="phone-drive-open" class="primary" disabled>Открыть с Яндекс Диска</button>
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
     driveDialog(info);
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
  let listed=0;
  async function listVersions(){
   const batch=++listed;
   versions.disabled=true;
   open.disabled=true;
   versions.replaceChildren();
   if(!projects.value)return;
   try{
    const {items}=await call('versions',projects.value);
    if(!current()||batch!==listed)return;
    const tips=items.filter(item=>item.tip);
    versions.replaceChildren(...items.map(item=>{
     const stamp=new Date(item.created);
     const label=Number.isNaN(+stamp)?item.file:stamp.toLocaleString('ru-RU');
     return new Option(label+(item.tip?' · последняя':''),item.file);
    }));
    if(tips.length>1){
     versions.insertBefore(new Option('Выберите версию',''),versions.firstChild);
     versions.value='';
    }
    if(projects.value===selectedName&&items.some(item=>item.file===selectedVersion))versions.value=selectedVersion;
   versions.disabled=!items.length;
    open.disabled=!versions.value;
    status.textContent=connection.error|| (tips.length>1?'На Диске несколько новых версий. Выберите нужную.':items.length?'':'У расписания пока нет версий.');
   }catch(error){if(batch===listed)show(error)}
  }
  projects.onchange=listVersions;
  versions.onchange=()=>{open.disabled=!versions.value};
  open.onclick=async()=>{
   const name=projects.value,version=versions.value;
   $('#dialog').close();
   await projectTask(async()=>{
    try{if(await promptReplace())await adoptCloud(name,version,true)}
    catch(error){
     if(!$('#dialog').open)driveDialog({...connection,error:error.message},name,version);
    }
   });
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

 document.addEventListener('parallel:workspace-ready',async()=>{
  if(!await window.parallelProjectReady)return;
  const cloud=files.cloud();
  if(!cloud||!cloud.baseHash)return;
  try{
   if(await contentHash(stateData())!==cloud.baseHash){
    projectSetInfo({...projectInfo,modified:true});
    return;
   }
   const status=await call('status');
   if(!status.connected)return;
   const {version}=await call('latest',cloud);
   if(version!==cloud.version&&!$('#dialog').open&&!projectBusy){
    await projectTask(()=>adoptCloud(cloud.name,version,false));
   }
  }catch(error){message(error.message)}
 },{once:true});
})();
