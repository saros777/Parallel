/* Dated reserves and disposal of selected occurrences. */
(function(root){
 const E=root.ScheduleEngine||require('./engine.js');
 const SM=root.StudioModel||require('./studio-model.js');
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
  const absences=E.absencesFor(parked?{...l,parked:false}:l,db).filter(a=>parked||!E.absenceAcknowledged(l,a));
  const absence=absences.findLast(a=>a.classId)||absences.at(-1);
  const reason=String(absence?.reason||'').trim().toLocaleLowerCase('ru');
  if(reason.startsWith('больничный'))return 'sick';
  if(reason.startsWith('отгул'))return 'moves';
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
 const discardedIds=(db,lessons)=>[...new Set([...(db.discardedReserveIds||[]),...lessons.map(l=>l.id)])];
 root.StudioReserve={labels,normalize,category,weekRange,read,rows,discardedIds};
 if(typeof module!=='undefined')module.exports=root.StudioReserve;
})(globalThis);

function studioReserveActive(){return studioPeriod==='weeks'&&studioReserve.mode==='categories'}
function studioReserveToggle(){
 if(studioPeriod!=='weeks')return '';
 const active=studioReserveActive();
 return `<button type="button" id="studio-reserve-toggle" aria-pressed="${active}" title="${active?'Вернуться к обычному резерву':'Показать четыре раздела резерва'}">По разделам</button>`;
}
function studioReserveTray(rows,total){
 const groups=Object.entries(StudioReserve.labels).map(([key,name])=>{
  const items=rows.filter(l=>StudioReserve.category(l,studioWork)===key);
  return {key,name,items,shown:studioReserve.categories.includes(key)};
 });
 const [start,end]=StudioReserve.weekRange(date);
 const period=fmt(start)+' — '+fmt(end);
 const visible=groups.filter(g=>g.shown);
 const sections=visible.map(({key,name,items})=>`
  <section class="reserve-section" data-reserve-category="${key}" aria-labelledby="reserve-title-${key}">
   <button type="button" id="reserve-title-${key}" class="reserve-destination">${name}<span>${items.length}</span></button>
   <div class="reserve-items studio-tray-content">${items.map(l=>card(l,{showDate:true})).join('')||'<span class="reserve-empty">Нет уроков</span>'}</div>
  </section>`).join('');
 return `${studioTrayHeader('side',visible.reduce((count,g)=>count+g.items.length,0),total)}
  <div class="reserve-toolbar">
   <div class="reserve-filters" role="group" aria-label="Разделы резерва">${groups.map(({key,name,shown})=>`<button type="button" data-reserve-filter="${key}" aria-pressed="${shown}">${name}</button>`).join('')}</div>
   <div class="reserve-period" role="group" aria-label="Период резерва"><button type="button" data-reserve-scope="week" aria-pressed="${studioReserve.scope==='week'}" title="${h(period)}">Текущая неделя</button><button type="button" data-reserve-scope="all" aria-pressed="${studioReserve.scope==='all'}">Все недели</button></div>
  </div>
  <div class="reserve-sections">${sections||'<p class="reserve-empty">Включите хотя бы один раздел</p>'}</div>
  <div class="reserve-footer" role="group" aria-label="Действия с резервом"><button type="button" id="studio-reserve-trash" class="danger" disabled title="Выберите одну карточку в резерве">Корзина</button><button type="button" data-reserve-reset="week" title="${h('Удалить карточки за '+period)}">Сброс недели</button><button type="button" data-reserve-reset="all" title="Удалить карточки за все недели">Сброс всех</button></div>`;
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
 studioDiscardReserveLessons([picked],picked.date);
}
function studioResetReserve(scope){
 const label=scope==='week'?'Сброс резерва за текущую неделю':'Сброс резерва за все недели';
 const [start,end]=StudioReserve.weekRange(date);
 const period=scope==='week'?fmt(start)+' — '+fmt(end):'Все даты расписания';
 const lessons=StudioReserve.rows({...db,preferences:settings},scope,date);
 const description=`<p>${h(period)}</p>${lessons.length?'<p>Удаление охватывает все разделы правого резерва, включая карточки, скрытые фильтрами.</p>':'<p>В правом резерве за этот период нет карточек.</p>'}`;
 studioConfirmReserveDiscard(label,description,lessons,date);
}
function studioConfirmReserveDiscard(title,description,lessons,editDate){
 studioCancel();
 const count=lessons.length;
 dialog(title,description+(count?`<p>Карточек к удалению: <strong>${count}</strong>. Удаление нельзя отменить. Повторяющееся расписание сохраняется.</p>`:''),[
  {text:count?'Отмена':'Закрыть',action:()=>$('#dialog').close()},
  ...(count?[{text:'Удалить безвозвратно',class:'danger',action:()=>{
   $('#dialog').close();
   studioDiscardReserveLessons(lessons,editDate);
  }}]:[])
 ]);
}
function studioDiscardReserveLessons(lessons,editDate){
 studioCancel();
 // Keep deletion outside the edit history, including earlier parking entries.
 db.discardedReserveIds=StudioReserve.discardedIds(db,lessons);
 studioRedo=studioRedo.filter(entry=>entry.scope!==studioHistoryScope());
 studioLastEditDate=editDate;studioLastEditPeriod='weeks';
 dirty=true;render();message('Удалено из правого резерва: '+lessons.length+'.');
}
