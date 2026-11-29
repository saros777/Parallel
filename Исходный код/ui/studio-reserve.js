/* Dated reserves and safe return to the timetable. */
(function(root){
 const E=root.ScheduleEngine||require('./engine.js');
 const SM=root.StudioModel||require('./studio-model.js');
 const rooms=root.RoomAllocator||require('./room-engine.js');
 const labels=Object.freeze({sick:'Больничный',leave:'Отгул',removed:'Снятие',moves:'Перестановки'});
 const categories=Object.keys(labels);
 const normalize=(value={})=>({
  mode:value?.mode==='categories'?'categories':'classic',
  scope:value?.scope==='all'?'all':'week',
  categories:Array.isArray(value?.categories)?categories.filter(key=>value.categories.includes(key)):[...categories]
 });
 function category(l,db){
  if(l.cancelled)return null;
  const parked=l.parked&&l.parkingArea==='side';
  if(!parked&&!l.suspended)return null;
  if(parked&&Object.hasOwn(labels,l.reserveCategory))return l.reserveCategory;
  const absence=E.absenceFor(parked?{...l,parked:false}:l,db);
  const reason=String(absence?.reason||'').trim().toLocaleLowerCase('ru');
  if(reason.startsWith('больничный'))return 'sick';
  if(reason.startsWith('отгул'))return 'leave';
  return 'removed';
 }
 const weekRange=date=>[SM.monday(date),SM.add(SM.monday(date),6)];
 function read(db,scope,date){
  const range=scope==='week'?weekRange(date):[];
  const source=E.effectiveRows(db,...range);
  const reserved=source.filter(l=>category(l,db))
   .sort((a,b)=>a.date.localeCompare(b.date)||a.slot-b.slot||a.id.localeCompare(b.id));
  const blocks=new Set(reserved.filter(l=>l.blockId).map(l=>JSON.stringify([l.date,l.blockId])));
  const companions=blocks.size?source.filter(l=>l.blockId&&!l.cancelled&&blocks.has(JSON.stringify([l.date,l.blockId]))):[];
  return {reserved,companions};
 }
 const rows=(db,scope,date)=>read(db,scope,date).reserved;
 function reset(db,scope,date){
  const reserved=rows(db,scope,date),parked=reserved.filter(l=>l.parked);
  const dates=new Set(parked.map(l=>l.date));
  const slots=new Map(),groups=new Map(),patches=[];
  const slotKey=l=>l.date+'|'+l.slot;
  const add=l=>{
   const key=slotKey(l);
   if(!slots.has(key))slots.set(key,[]);
   slots.get(key).push(l);
  };
  if(dates.size){
   const [first,...rest]=dates;
   const last=rest.at(-1)||first;
   const active=E.effectiveRows(db,first,last).filter(l=>dates.has(l.date)&&!l.cancelled&&!l.parked&&!l.suspended);
   for(const l of rooms.resolve({...db},active))add(l);
  }
  for(const l of parked){
   const key=l.blockId?JSON.stringify([l.date,l.blockId]):l.id;
   if(!groups.has(key))groups.set(key,[]);
   groups.get(key).push(l);
  }
  const holidays=new Set((db.calendar||[]).filter(x=>x.isHoliday).map(x=>x.date+'|'+x.classId));
  for(const group of groups.values()){
   const changes=group.map(before=>({id:before.id,before,after:{
    ...before,parked:false,parkingArea:null,reserveCategory:null,suspended:false,
    roomId:before.roomMode==='auto'&&rooms.needsRoom(db,before)?null:before.roomId,
    roomHint:null
   }}));
   const blocked=changes.some(({after:l},i)=>l.locked||SM.restrictions(l,db).length||
    SM.suspended(l,db)||holidays.has(l.date+'|'+l.classId)||
    (l.roomMode==='manual'&&rooms.roomRestriction(db,l,l.roomId))||
    (slots.get(slotKey(l))||[]).some(other=>E.pairIssues(l,other,db).length)||
    changes.slice(0,i).some(({after:other})=>E.pairIssues(l,other,db).length));
   if(blocked)continue;
   for(const change of changes){add(change.after);patches.push(change);}
  }
  return {patches,blocked:parked.length-patches.length,absences:reserved.length-parked.length};
 }
 root.StudioReserve={labels,normalize,category,weekRange,read,rows,reset};
 if(typeof module!=='undefined')module.exports=root.StudioReserve;
})(globalThis);

function studioReserveActive(){return studioPeriod==='weeks'&&studioReserve.mode==='categories'}
function studioReserveToggle(){
 if(studioPeriod!=='weeks')return '';
 const active=studioReserveActive();
 return `<button type="button" id="studio-reserve-toggle" aria-pressed="${active}" title="${active?'Вернуться к обычному резерву':'Показать четыре раздела резерва'}">По разделам</button>`;
}
function studioReserveTray(rows){
 const groups=Object.entries(StudioReserve.labels).map(([key,name])=>{
  const items=rows.filter(l=>StudioReserve.category(l,studioWork)===key);
  return {key,name,items,shown:studioReserve.categories.includes(key)};
 });
 const [start,end]=StudioReserve.weekRange(date);
 const period=fmt(start)+' — '+fmt(end);
 const sections=groups.filter(g=>g.shown).map(({key,name,items})=>`
  <section class="reserve-section" data-reserve-category="${key}" aria-labelledby="reserve-title-${key}">
   <button type="button" id="reserve-title-${key}" class="reserve-destination">${name}<span>${items.length}</span></button>
   <div class="reserve-items">${items.map(l=>{
    const title=studioBrief(l)+' · '+fmt(l.date)+' · урок '+l.slot;
    const label=[lookup('classes',l.classId)?.name,studioSubject(l),studioGroup(l)].filter(Boolean).join(' · ');
    const color=lookup('teachers',l.teacherId)?.color||W.teacherColor(l.teacherId,db);
    return `<button type="button" class="reserve-card${studioPick?.id===l.id?' picked':''}" data-lesson="${h(l.id)}" title="${h(title)}" aria-label="${h(title)}" style="--subject-color:${h(color)}"><strong>${h(label)}</strong><small>${h(fmt(l.date))} · ${l.slot} ур. · ${h(studioTeacher(l.teacherId))}</small></button>`;
   }).join('')||'<span class="reserve-empty">Нет уроков</span>'}</div>
  </section>`).join('');
 return `<header><strong>Снятые уроки</strong>${studioReserveToggle()}</header>
  <div class="reserve-toolbar">
   <div class="reserve-filters" role="group" aria-label="Разделы резерва">${groups.map(({key,name,shown})=>`<button type="button" data-reserve-filter="${key}" aria-pressed="${shown}">${name}</button>`).join('')}</div>
   <div class="reserve-period" role="group" aria-label="Период резерва"><button type="button" data-reserve-scope="week" aria-pressed="${studioReserve.scope==='week'}" title="${h(period)}">Текущая неделя</button><button type="button" data-reserve-scope="all" aria-pressed="${studioReserve.scope==='all'}">Все недели</button></div>
  </div>
  <div class="reserve-sections">${sections||'<p class="reserve-empty">Включите хотя бы один раздел</p>'}</div>
  <div class="reserve-footer" role="group" aria-label="Действия с резервом"><button type="button" id="studio-reserve-trash" class="danger" disabled title="Выберите одну карточку в резерве">Корзина</button><button type="button" data-reserve-reset="week" title="${h('Вернуть карточки за '+period)}">Сброс недели</button><button type="button" data-reserve-reset="all">Сброс всех</button></div>`;
}
function studioBindReserve(){
 const toggle=$('#studio-reserve-toggle');
 if(toggle)toggle.onclick=()=>{
  studioCancel();
  studioReserve.mode=studioReserveActive()?'classic':'categories';
  render();
  $('#studio-reserve-toggle')?.focus();
 };
 $$('[data-reserve-filter]').forEach(button=>button.onclick=()=>{
  const key=button.dataset.reserveFilter;
  studioReserve.categories=studioReserve.categories.includes(key)?
   studioReserve.categories.filter(x=>x!==key):[...studioReserve.categories,key];
  render();
  $(`[data-reserve-filter="${key}"]`)?.focus();
 });
 $$('[data-reserve-scope]').forEach(button=>button.onclick=()=>{
  const scope=button.dataset.reserveScope;
  studioReserve.scope=scope;
  render();
  $(`[data-reserve-scope="${scope}"]`)?.focus();
 });
 $$('[data-reserve-category]').forEach(section=>section.onclick=e=>{
  if(studioPick&&!e.target.closest('[data-lesson]'))studioPark('side',section.dataset.reserveCategory);
 });
 const trash=$('#studio-reserve-trash');
 if(trash)trash.onclick=()=>studioDiscardReserve();
 $$('[data-reserve-reset]').forEach(button=>button.onclick=e=>studioOpenAt(e,()=>studioResetReserve(button.dataset.reserveReset)));
 studioUpdateReserveTrash();
}
function studioUpdateReserveTrash(){
 const button=$('#studio-reserve-trash');
 if(button)button.disabled=!studioPick?.fromReserve;
}
function studioDiscardReserve(){
 if(!studioReserveActive()||!studioPick?.fromReserve)return;
 const picked=studioRows.find(l=>l.id===studioPick.id);
 if(!picked||!StudioReserve.category(picked,studioWork))return;
 studioCancel();
 dialog('Удалить урок из резерва?',`<p>${h(studioBrief(picked))} · ${h(fmt(picked.date))} · урок ${picked.slot}</p><p>Будет безвозвратно удалена одна карточка на эту дату. Повторяющееся расписание сохраняется.</p>`,[
  {text:'Отмена',action:()=>$('#dialog').close()},
  {text:'Удалить безвозвратно',class:'danger',action:()=>{
   // The deletion survives undo of preceding edits and reset of either scope.
   db.discardedReserveIds=[...(db.discardedReserveIds||[]),picked.id];
   studioRedo=[];
   studioLastEditDate=picked.date;studioLastEditPeriod='weeks';
   $('#dialog').close();
   dirty=true;render();message('Карточка удалена из резерва.');
  }}
 ]);
}
function studioResetReserve(scope){
 const label=scope==='week'?'Сброс резерва за текущую неделю':'Сброс резерва за все недели';
 const [start,end]=StudioReserve.weekRange(date);
 const result=StudioReserve.reset({...db,preferences:settings},scope,date);
 const notes=[
  scope==='week'?fmt(start)+' — '+fmt(end):'Все даты расписания',
  'Вернутся в свои ячейки: '+result.patches.length,
  ...(result.blocked?['Останутся из-за конфликтов или ограничений: '+result.blocked]:[]),
  ...(result.absences?['Останутся по журналу отсутствий: '+result.absences]:[])
 ];
 studioCancel();
 dialog(label,`<p>${notes.map(h).join('<br>')}</p>`,[
  {text:result.patches.length?'Отмена':'Закрыть',action:()=>$('#dialog').close()},
  ...(result.patches.length?[{text:'Вернуть уроки',class:'primary',action:()=>studioApply(label,result.patches)}]:[])
 ]);
}
