/* Full-window timetable editor. One click picks up, the next places; Escape cancels. */
const SM=StudioModel;
let studioPeriod='base',studioAxis='classes',studioTeacherSpan='week',studioTeacherDay=1,studioPick=null,studioWork=null,studioRows=[],studioRoomRows=[],studioDates=[],studioEntities=[],studioSlots=9,studioFilters={bottom:{mode:'all',value:''},side:{mode:'all',value:''}},studioGhost=null,studioRedo=[];
date=new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Moscow'}).format(new Date());
let studioBottom=90,studioSide=160,studioResizeObserver=null;
let studioUnfixedTeachers=false,studioLastEditDate='',studioLastEditPeriod='';
let studioTeacherMaxParts=1,studioSharedTeacherRows=new Set();
let studioReserve=StudioReserve.normalize();
function studioTeacherFocus(){return studioAxis==='teachers'&&studioUnfixedTeachers}
function studioPrintDate(){
 if(studioLastEditPeriod===studioPeriod&&studioDates.includes(studioLastEditDate))return studioLastEditDate;
 return studioPeriod==='weeks'?(studioDates.includes(date)?date:studioDates[0]):(studioDates.length===1?studioDates[0]:studioDates[studioTeacherDay-1]);
}
const studioFields=['meta','classes','teachers','rooms','subjects','courses','groups','teacherSubjects','baseSchedule'];
const studioEditableBefore=editable;
editable=function(extra=[]){return {...studioEditableBefore(),...Object.fromEntries([...studioFields,...extra].map(k=>[k,structuredClone(db[k]??(k==='baseSchedule'?null:[]))])),preferences:structuredClone(settings)}};
function studioHistoryScope(roomOnly=false){
 if(route!=='schedule')return route;
 const axis=roomOnly&&['classes','general'].includes(studioAxis)?'rooms':studioAxis;
 return `schedule:${studioPeriod}:${axis}`;
}
function studioHistoryIndex(entries){
 const scope=studioHistoryScope();
 return entries.findLastIndex(entry=>route==='history'||entry.scope===scope);
}
const studioHistoryOrder=new WeakMap();
let studioHistorySequence=0;
transact=function(label,fn,scope=studioHistoryScope(),extra=[]){
 const before=editable(extra);fn();const entry=ProjectModel.historyEntry(label,before,editable(extra));
 if(!entry)return;
 entry.scope=scope;
 studioRedo=studioRedo.filter(previous=>previous.scope!==scope);
 db.history.push(entry);if(db.history.length>200)db.history.splice(0,db.history.length-200);
 dirty=true;render();message(label+'.');
};
function studioHistoryCollision(next,entry){
 const [,period]=typeof entry.scope==='string'?entry.scope.split(':'):[];
 if(!['base','weeks'].includes(period))return false;
 const order=studioHistoryOrder.get(entry);
 const later=db.history.filter(action=>action!==entry&&typeof action.scope==='string'&&action.scope.startsWith(`schedule:${period}:`)&&
  (!studioHistoryOrder.has(action)||studioHistoryOrder.get(action)>order));
 const edited=new Set(later.flatMap(action=>(action.changes||[]).filter(change=>
  ['baseSchedule.lessons','overrides','extraLessons'].includes(change.key)).map(change=>change.id)));
 if(!edited.size)return false;
 const source={...db,preferences:settings};
 const current=period==='base'?studioBaseContext(source):source;
 const target=period==='base'?studioBaseContext(next):next;
 const dates=new Set([current,target].flatMap(source=>E.effectiveRows(source).filter(l=>edited.has(l.id)).map(l=>l.date)));
 const collisionKeys=source=>new Set([...dates].flatMap(day=>E.conflicts(source,E.effectiveBetween(source,day,day))
  .filter(issue=>issue.lessonIds.length>1&&issue.lessonIds.some(id=>edited.has(id)))
  .map(issue=>JSON.stringify([issue.date,issue.kind,[...issue.lessonIds].sort()]))));
 const existing=collisionKeys(current);
 return [...collisionKeys(target)].some(key=>!existing.has(key));
}
function studioRestore(entry,side){
 const next={...db,preferences:settings};
 if(!ProjectModel.restoreHistory(next,entry,side)){message('Действие связано с более поздним изменением. Сначала отмените связанное изменение.');return false}
 if(studioHistoryCollision(next,entry)){message('Это действие создаст пересечение с более поздним изменением расписания.');return false}
 Object.assign(db,next);settings=db.preferences;
 return true;
}
undo=function(){
 const index=studioHistoryIndex(db.history),entry=db.history[index];
 if(!entry)return;
 for(const action of db.history)if(!studioHistoryOrder.has(action))studioHistoryOrder.set(action,++studioHistorySequence);
 if(!studioRestore(entry,'before'))return;
 db.history.splice(index,1);studioRedo.push(entry);
 studioCancel();dirty=true;render();message('Отменено: '+entry.label+'.');
};
function redo(){
 const index=studioHistoryIndex(studioRedo),entry=studioRedo[index];
 if(!entry)return;
 if(!studioRestore(entry,'after'))return;
 studioRedo.splice(index,1);
 const next=db.history.findIndex(action=>!studioHistoryOrder.has(action)||studioHistoryOrder.get(action)>studioHistoryOrder.get(entry));
 db.history.splice(next===-1?db.history.length:next,0,entry);
 studioCancel();dirty=true;render();message('Повторено: '+entry.label+'.');
}
stateMark=function(){return JSON.stringify([db.overrides,db.extraLessons,db.absences,db.discardedReserveIds,db.history.length,settings,...studioFields.map(k=>db[k])])};
const studioRenderBefore=render;
render=function(){
 settings.studioSuspensions=true;
 document.body.classList.toggle('studio-page',route==='schedule');
 studioRenderBefore();
 if(route==='schedule'){$('#teacher-rooms')?.remove();$('#day-room-edit')?.remove();studioFit()}
};
function studioView(){return {subject:true,className:true,teacher:false,room:true,group:false,abbreviate:true,...settings.studioDisplay}}
function studioSubject(l){
 const s=lookup('subjects',l.subjectId);if(!studioView().abbreviate)return s?.name||'Предмет';
 if(settings.labels?.[l.subjectId])return settings.labels[l.subjectId];
 if(s?.abbreviation)return s.abbreviation;
 return wbLabel(l);
}
function studioGroup(l){
 const g=(db.groups||[]).find(x=>x.id===l.groupId);
 if(g?.shortName)return g.shortName;
 const a=E.profileAudience(l,db);if(a.length)return a.map(x=>E.profileShort[x]||x).join('+');
 return PrintTools.groupLabel(l.groupName||g?.name||'').replace(/подгруппа/gi,'гр.').replace(/Базовый/gi,'баз.').replace(/Углубленный/gi,'угл.');
}
function studioTeacher(id){const t=lookup('teachers',id);return t?.shortName||short(t?.name||'Не назначен')}
function studioBrief(l){return [lookup('classes',l.classId)?.name,lookup('subjects',l.subjectId)?.name,studioTeacher(l.teacherId),l.roomId?PrintTools.roomNumber(roomName(l.roomId)):'Без кабинета',studioGroup(l)].filter(Boolean).join(' · ')}
card=function(l,{showDate=false}={}){
 const v=studioView(),parts=[];
 if(v.subject&&['general','classes'].includes(studioAxis))parts.push(studioSubject(l));
 if(v.subject&&['teachers','rooms'].includes(studioAxis))parts.push(studioSubject(l));
 if(v.className&&['teachers','rooms'].includes(studioAxis))parts.push(lookup('classes',l.classId)?.name||'—');
 if(studioAxis==='general'&&v.teacher)parts.push(studioTeacher(l.teacherId));
 const quickRoom=v.room&&studioAxis==='teachers',roomText=l.roomId?PrintTools.roomNumber(roomName(l.roomId)):'—';
 if(v.room&&studioAxis!=='rooms'&&!quickRoom)parts.push(roomText);
 if(v.teacher&&studioAxis==='rooms')parts.push(studioTeacher(l.teacherId));
 if(v.group&&studioGroup(l))parts.push(studioGroup(l));
 if(l.cycleWeeks===2)parts.push(l.cyclePhase?'II':'I');
 const color=lookup('teachers',l.teacherId)?.color||W.teacherColor(l.teacherId,db);
 const text=parts.join(' · ')||'·',measure=text+(quickRoom?' · '+roomText:'');
 const displaced=l.roomDisplaced&&!l.roomId;
 const details=studioBrief(l)+(displaced?' · Кабинет снят при переназначении':'')+(showDate?' · '+fmt(l.date)+' · урок '+l.slot:'');
 const pair=studioTeacherFocus()&&l.blockId?(l.blockOffset===0?' pair-start':' pair-next'):'';
 return `<button type="button" class="lesson studio-card${l.placementForced?' forced':''}${studioPick?.id===l.id?' picked':''}${displaced?' room-displaced':''}${pair}" data-lesson="${h(l.id)}" style="--subject-color:${h(color)};--text-length:${[...measure].length||1};--text-em:${typeof studioTextMeasure==='function'?studioTextMeasure(measure):1.8}" title="${h(details)}" aria-label="${h(details)}"><span class="studio-card-text">${h(text)}</span>${quickRoom?`<span class="studio-room-chip" data-room-chip="${h(l.id)}" title="${displaced?'Кабинет снят · назначить новый':'Изменить кабинет'}">${h(roomText)}</span>`:''}</button>`;
};
function studioVisualParts(rows,entityId,problemIds=new Set()){
 const sorted=E.sortProfileRows(rows||[],db);
 if(!['classes','general'].includes(studioAxis))return sorted.map((lesson,start)=>({lesson,start,lanes:sorted.length}));
 const className=lookup('classes',entityId)?.name||'';
 const normalized=sorted.map(lesson=>({...lesson,profileAudience:E.profileAudience(lesson,db)}));
 return PrintTools.slotParts(normalized,className).map(part=>part.lesson?{...part,lesson:{...part.lesson,placementForced:part.lesson.placementForced||problemIds.has(part.lesson.id)}}:part);
}
function studioVisualCell(rows,entityId,problemIds=new Set()){
 const parts=studioVisualParts(rows,entityId,problemIds);
 const tracks=Math.max(1,...parts.map(part=>part.lanes||1));
 const direction=studioAxis==='teachers'?'column':'row';
 return {parts:tracks,html:parts.map(part=>{const position=`grid-${direction}:${(part.start??0)+1}/span ${part.span||1}`;return part.lesson?card(part.lesson).replace('style="',`style="${position};`):`<span class="studio-lane-empty" style="${position}" aria-hidden="true"></span>`}).join('')};
}
function studioRowFactor(entity,type){
 return type==='classes'&&entity.name==='10а'?1.7:type==='classes'&&entity.name==='11'?2.25:1;
}
selected=function(){return db.classes.filter(c=>!selectedClasses||selectedClasses.has(c.id))};
function studioBaseContext(source){
 return {...source,basePreview:true,baseSchedule:null,lessons:SM.template(source),overrides:{},extraLessons:[],absences:[],calendar:[]};
}
function studioContext(){
 const source={...db,preferences:settings};
 return studioPeriod==='base'?studioBaseContext(source):source;
}
function studioRoomPosition(l){return [l.teacherId,l.classId,l.date,l.slot,!!l.cancelled,!!l.parked,!!l.suspended,l.cycleWeeks,l.cyclePhase].join('|')}
function studioApply(label,patches,forced=false,carryId=null,roomOnly=false){
 studioCancel();$('#dialog').close();
 if(!patches.length)return;
 studioLastEditDate=patches[0].after.date;studioLastEditPeriod=studioPeriod;
 transact(label,()=>{
  const changes=patches.map(p=>({...p,after:{...p.after,placementForced:forced||(
   E.roomOnlyChange(p.before,p.after)&&!!p.before.placementForced)}}));
  const affectedDates=new Set(changes.filter(({before,after})=>
   studioRoomPosition(before)!==studioRoomPosition(after)||before.roomMode!==after.roomMode||
   before.roomId!==after.roomId||(after.roomHint===null&&before.roomHint!=null)
  ).flatMap(p=>[p.before.date,p.after.date]));
  const editedIds=new Set(changes.map(p=>p.id));
  const retained=studioRows.flatMap(l=>{
   if(!affectedDates.has(l.date)||editedIds.has(l.id)||!W.active(l))return [];
   const hint=RoomAllocator.roomHint(settings.roomPolicy,l);
   return hint&&JSON.stringify(hint)!==JSON.stringify(l.roomHint)?[{id:l.id,after:{...l,roomHint:hint}}]:[];
  });
  function changedFields(before,after){
   return Object.fromEntries(Object.entries(after).filter(([key,value])=>{
    if(roomOnly&&(key==='roomId'||key==='roomMode'))return true;
    if(key==='roomId'&&before.roomMode!=='manual'&&after.roomMode!=='manual')return false;
    return JSON.stringify(value)!==JSON.stringify(before[key]);
   }));
  }
  if(studioPeriod==='base'){
   const template=new Map(SM.template(db).map(l=>[l.id,l]));
   const edits=changes.map(({id,before,after})=>({id,after:template.has(id)?{...template.get(id),...changedFields(before,after)}:after}));
   SM.commitBase(db,[...edits,...retained.map(({id,after})=>({id,after:{...template.get(id),roomHint:after.roomHint}}))]);
  }
  else{
   const knownIds=new Set(SM.expand(db).map(l=>l.id));
   for(const {id,before,after} of changes){
    if(knownIds.has(id)){
     const fields=changedFields(before,after);
     if(Object.keys(fields).length)db.overrides[id]={...db.overrides[id],...fields};
    }else db.extraLessons.push(after);
   }
   for(const {id,after} of retained)db.overrides[id]={...db.overrides[id],roomHint:after.roomHint};
  }
 },studioHistoryScope(roomOnly));
 // A click on an occupied cell completes the exchange in one undoable
 // transaction, then immediately continues with the displaced card.
 if(carryId&&studioRows.some(l=>l.id===carryId&&!l.cancelled))studioTake(carryId);
}
function studioCheck(raw,edits=raw){
 const patches=raw.map(p=>{
  const retain=p.after.roomMode==='auto'&&studioRoomPosition(p.before)===studioRoomPosition(p.after)&&p.after.roomHint!==null;
  return {...p,after:{...p.after,roomHint:retain?RoomAllocator.roomHint(settings.roomPolicy,p.before):null}};
 });
 const result=W.assess(studioWork,patches);
 const restrictions=edits.flatMap(p=>{
  const kinds=SM.restrictions(p.after,db),absence=E.absenceFor(p.after,studioWork);
  if(absence)kinds.push(E.absenceNotice(absence));
  return kinds.map(kind=>({kind,lessonIds:[p.id]}));
 });
 return {patches:result.patches,issues:[...result.issues,...restrictions]};
}
function studioClosePopup(){document.querySelector('#studio-popover')?.remove()}
function studioPoint(event){
 if(event.detail||event.button===2)return {x:event.clientX,y:event.clientY};
 const box=event.currentTarget.getBoundingClientRect();
 return {x:box.left+box.width/2,y:box.top+box.height/2};
}
function studioCenterPanel(panel,point=studioPointer){
 const box=panel.getBoundingClientRect();
 panel.style.left=Math.max(6,Math.min(point.x-box.width/2,innerWidth-box.width-6))+'px';
 panel.style.top=Math.max(6,Math.min(point.y-box.height/2,innerHeight-box.height-6))+'px';
}
function studioOpenAt(event,open){
 studioPointer=studioPoint(event);open();
 const el=$('#dialog');
 if(studioTeacherFocus()&&el.open){el.style.margin='0';studioCenterPanel(el)}
}
function studioPopup(title,body,actions){
 studioClosePopup();$('#dialog').close();
 const panel=document.createElement('section');panel.id='studio-popover';panel.setAttribute('role','dialog');panel.setAttribute('aria-label',title);
 panel.innerHTML=`<header><strong>${h(title)}</strong><button aria-label="Закрыть сообщение">×</button></header><div class="popover-body">${body}</div><div class="popover-actions">${actions.map((a,i)=>`<button data-pop-action="${i}" ${a.room?`data-room-resolution="${h(a.room)}"`:''} class="${a.class||''}">${h(a.text)}</button>`).join('')}</div>`;
 document.body.append(panel);panel.querySelector('header button').onclick=studioClosePopup;
 actions.forEach((a,i)=>panel.querySelector(`[data-pop-action="${i}"]`).onclick=a.action);
 studioCenterPanel(panel);
 panel.querySelector('[data-pop-action]')?.focus({preventScroll:true});
}
function studioConfirm(label,raw,carryId=null,{roomOnly=false,transferRoom=false,freeOnly=false}={}){
 const cancel={room:'cancel',text:'Отмена',action:studioClosePopup};
 const proposal=transferRoom?W.transferRooms(studioWork,studioRows,raw,freeOnly?'free':'displace'):null;
 if(proposal?.forbidden.length&&!freeOnly){
  const notes=[...new Set(proposal.forbidden.map(x=>x.reason))];
  studioPopup('Кабинет недоступен',`<p>${h(notes.slice(0,3).join(' · '))}</p>`,[cancel]);
  return;
 }
 const patches=proposal?.patches??raw;
 if(!patches.length){studioPopup('Кабинет не назначен','<p>Для этого кабинета нет свободных уроков дня.</p>',[cancel]);return}
 const r=studioCheck(patches,freeOnly?patches:raw);
 const issues=r.issues.filter(x=>!x.lessonIds?.includes(carryId)&&(!roomOnly||x.kind==='Кабинет занят одновременно'||x.kind==='Нет свободного кабинета'));
 const roomConflicts=freeOnly?[]:proposal?.conflicts||[];
 const notes=[...new Set([...issues.map(x=>x.kind),...(roomConflicts.length?['Кабинет занят одновременно']:[])])];
 const roomEdit=roomOnly||raw.every(p=>E.roomOnlyChange(p.before,p.after));
 const save=()=>studioApply(freeOnly?`${label} · уроков: ${patches.length}`:label,r.patches,issues.length>0,carryId,roomEdit);
 if(!notes.length){save();return}
 const moving=new Set(raw.map(p=>p.id));
 const otherIds=new Set(issues.flatMap(i=>i.lessonIds||[]).filter(id=>!moving.has(id)));
 const occupied=[...new Map([...roomConflicts.flatMap(x=>x.occupied),...studioRows.filter(l=>otherIds.has(l.id))].map(l=>[l.id,l])).values()];
 const actions=roomConflicts.length?[cancel,{
  room:'share',text:'Назначить вместе',action:()=>{
   const joint=W.transferRooms(studioWork,studioRows,raw,'share');
   studioApply(label,studioCheck(joint.patches,raw).patches,issues.length>0,carryId,roomEdit);
  }
 },{room:'displace',text:'Переназначить с вытеснением',class:'primary',action:save}]:[
  {text:'Не размещать',class:window.ParallelAndroid?'primary':'',action:studioClosePopup},{text:'Игнорировать конфликт и разместить',class:window.ParallelAndroid?'danger':'primary',action:save}
 ];
 studioPopup('Конфликт',`<ul>${notes.slice(0,4).map(n=>`<li>${h(n)}</li>`).join('')}</ul>${roomConflicts.length?`<p>При вытеснении кабинет будет снят с уроков (${proposal.cleared.length}).</p>`:''}${occupied.length?`<small>${occupied.slice(0,3).map(l=>h(lookup('classes',l.classId)?.name+' · '+studioSubject(l)+' · '+days[SM.day(l.date)]+' '+l.slot)).join('<br>')}</small>`:''}`,actions);
}
function studioTime(classId,d,slot){const l=studioRows.find(l=>l.classId===classId&&l.date===d&&l.slot===slot&&l.time)||db.lessons.find(l=>l.classId===classId&&l.slot===slot&&l.time);const bell=SM.bellTime(db,slot);return {time:bell||l?.time||SM.importedBell(db,slot),callId:bell?null:l?.callId||null}}
function studioPlacement(td,targetId=null){
 const old=studioRows.find(l=>l.id===studioPick?.id);if(!old)throw Error('Выберите урок');
 if(!SM.targetAllowed(old,studioAxis,td.dataset.entity))throw Error(studioAxis==='teachers'?'Выберите строку учителя этого урока':studioAxis==='rooms'?'Выберите строку кабинета этого урока':'Карточку можно разместить только в строке её класса');
 const members=old.blockId?studioRows.filter(l=>l.blockId===old.blockId&&l.date===old.date):[old],memberIds=new Set(members.map(l=>l.id));
 if(members.some(l=>l.locked))throw Error('Сначала снимите закрепление всех уроков спарки');
 const targetDate=td.dataset.date,targetSlot=+td.dataset.slot,probes=members.map(l=>({...l,date:targetDate,slot:targetSlot+(l.blockOffset||0)-(old.blockOffset||0),parked:false,suspended:false}));
 if(probes.some(l=>l.slot<1||l.slot>studioSlots))throw Error('Блок уроков не помещается в этот день');
 const occupants=[...td.querySelectorAll('[data-lesson]')].map(e=>studioRows.find(l=>l.id===e.dataset.lesson)).filter(l=>l&&!memberIds.has(l.id)&&!l.cancelled&&!l.parked&&!l.suspended);
 // In class view complementary subgroups may share a cell and only an
 // overlapping audience is displaced.  Teacher/room rows represent a
 // resource, so their visible card is the exchange target even when it
 // belongs to another class.
 const resourceAxis=studioAxis==='teachers'||studioAxis==='rooms',exact=targetId?occupants.find(l=>l.id===targetId):null,overlapping=occupants.filter(l=>resourceAxis||!E.disjoint(old,l,db));
 if(overlapping.length>1)throw Error(resourceAxis?'В ячейке несколько карточек. Выберите конкретную':'В ячейке несколько подгрупп. Перемещайте их отдельно');
 // Complementary subgroups share a slot. Clicking such a card must not
 // displace it; only an overlapping lesson is exchanged.
 const target=exact&&(resourceAxis||!E.disjoint(old,exact,db))?exact:(overlapping[0]||null);
 // Teacher occupancy is deliberately not a hard placement restriction.
 // The final-state assessment reports it as a red warning and lets the user
 // place the card after confirmation.  This also keeps ordinary swaps usable.
 if(target?.locked)throw Error('Целевой урок закреплён. Сначала снимите закрепление');
 if(target?.blockId||members.length>1&&target)throw Error('Спарку можно обменивать только целиком');
 return {old,members,target,probes,action:target?'swap':'together'};
}
function studioPlan(td,action=null,targetId=null){
 const placement=studioPlacement(td,targetId),{old,target,members}=placement;
 const fromReserve=studioReserveActive()&&studioPick.fromReserve;
 action=fromReserve&&target?'stash':action||placement.action;
 const local=W.slice(studioWork,[old.date,td.dataset.date]);
 const patches=W.plan(local,old.id,td.dataset.date,+td.dataset.slot,{targetId:target?.id||null,action,timingDB:studioWork});
 for(const member of members.filter(l=>l.id!==old.id)){
  const slot=+td.dataset.slot+(member.blockOffset||0)-(old.blockOffset||0);
  patches.push({id:member.id,before:member,after:{...member,date:td.dataset.date,slot,parked:false}});
 }
 const memberIds=new Set(members.map(l=>l.id));
 const newBlock=old.blockId&&fromReserve&&SM.monday(old.date)!==SM.monday(td.dataset.date)?
  'block-'+crypto.randomUUID():null;
 for(const {id,after} of patches){
  if(memberIds.has(id)){
   Object.assign(after,studioTime(after.classId,after.date,after.slot),{parkingArea:null,reserveCategory:null,suspended:false});
   const absences=E.absencesFor(after,studioWork);
   after.absenceReturnFor=absences[0]?.id||null;
   after.absenceReturnIds=absences.length>1?absences.map(a=>a.id):null;
   if(newBlock)after.blockId=newBlock;
   if(fromReserve&&!SM.activeWeek(after,db))Object.assign(after,{cycleWeeks:1,cyclePhase:0});
  }else if(fromReserve&&after.parked){
   Object.assign(after,{parkingArea:'side',reserveCategory:'moves'});
  }
 }
 return patches;
}
function studioPlace(td,targetId=null){
 if(!studioPick)return;
 try{
  const old=studioRows.find(l=>l.id===studioPick.id);
  if(!old||!SM.targetAllowed(old,studioAxis,td.dataset.entity)){studioHover(td);return}
  if(!old.parked&&!old.suspended&&old.date===td.dataset.date&&old.slot===+td.dataset.slot&&(['classes','general'].includes(studioAxis)||old[studioAxis==='teachers'?'teacherId':'roomId']===td.dataset.entity)){studioCancel();return}
  const placement=studioPlacement(td,targetId),patches=studioPlan(td,placement.action,targetId);
  studioConfirm(placement.target?'Обмен уроками':'Перенос урока',patches,placement.target?.id||null,{transferRoom:patches.some(p=>p.after.roomMode==='manual'&&p.after.roomId)});
 }catch(e){message(e.message)}
}
function studioPark(area,category=null){
 const picked=studioRows.find(l=>l.id===studioPick?.id);
 if(!picked||picked.cancelled)return;
 if(category&&picked.parked&&picked.parkingArea!=='side'){
  message('В разделы можно переносить уроки из расписания и правого резерва.');return;
 }
 const members=picked.blockId?studioRows.filter(l=>!l.cancelled&&l.blockId===picked.blockId&&l.date===picked.date):[picked];
 if(members.some(l=>l.locked)){message('Сначала снимите закрепление урока');return}
 const patches=members.map(before=>({id:before.id,before,after:{...before,parked:true,suspended:false,parkingArea:area,
  reserveCategory:category||(area==='side'?before.reserveCategory:null)}}));
 studioApply(category?'В резерв · '+StudioReserve.labels[category]:area==='side'?'Убрать в боковую область':'Убрать в неразмещённые',patches);
}
let studioPointer={x:0,y:0};
function studioPositionGhost(){if(studioGhost)studioGhost.style.transform=`translate3d(${studioPointer.x}px,${studioPointer.y}px,0) translate(-50%,-50%)`}
// A period is identified by its physical column (including the day).
// Move only the two guides that changed. The lesson buttons remain untouched.
let studioGuideRow=null,studioGuideColumn=null,studioGuideCells=[];
function studioGuide(td){
 const tr=td?.parentElement||null,table=td?.closest('.studio-matrix');
 const index=td?.cellIndex,head=table?.tHead.rows[1].cells[index-1]||null;
 if(studioGuideRow!==tr){
  studioGuideRow?.classList.remove('studio-guide-row');
  tr?.classList.add('studio-guide-row');
  studioGuideRow=tr;
 }
 if(studioGuideColumn===head)return;
 for(const cell of studioGuideCells)cell.classList.remove('studio-guide-col');
 studioGuideColumn=head;
 studioGuideCells=head?[head,...Array.from(table.tBodies[0].rows,row=>row.cells[index])]:[];
 for(const cell of studioGuideCells)cell.classList.add('studio-guide-col');
}
function studioCancel(){studioGuide(null);studioClosePopup();studioCloseRoomMenu();studioPick=null;studioGhost?.remove();studioGhost=null;$$('.picked,.target-ok,.target-bad,.target-block,.target-pending').forEach(e=>e.classList.remove('picked','target-ok','target-bad','target-block','target-pending'));studioUpdateReserveTrash();$('#studio-hint')?.replaceChildren(document.createTextNode('Клик — взять · следующий клик — разместить · Esc — отменить · правая кнопка — изменить'))}
function studioTake(id){
 const l=studioRows.find(l=>l.id===id);if(!l)return;
 if(l.locked||l.cancelled){message('Сначала снимите закрепление или восстановите урок.');return}
 const source=$$('[data-lesson]').find(e=>e.dataset.lesson===id),fromReserve=!!source?.closest('[data-reserve-category]');
 studioCancel();studioPick={id,fromReserve,cache:new Map()};selectedLesson=id;
 studioGhost=document.createElement('div');studioGhost.id='studio-ghost';studioGhost.innerHTML=card(l)+'<small>Выберите ячейку · Esc — отмена</small>';document.body.append(studioGhost);
 const rect=source?.getBoundingClientRect();
 studioGhost.style.setProperty('--ghost-width',Math.max(32,rect?.width||44)+'px');studioGhost.style.setProperty('--ghost-height',Math.max(14,rect?.height||22)+'px');studioGhost.style.setProperty('--ghost-font',source?getComputedStyle(source).fontSize:'12px');
 studioPositionGhost();
 $$('[data-lesson]').filter(e=>e.dataset.lesson===id).forEach(e=>e.classList.add('picked'));
 studioGuide(source?.closest('td[data-entity]'));
 const key=studioAxis==='teachers'?'teacherId':studioAxis==='rooms'?'roomId':'classId';
 $$('[data-row-head]').forEach(e=>{e.classList.remove('target-ok','target-bad','target-block');if(e.dataset.rowHead===l[key])e.classList.add('target-ok')});
 // Availability uses the already rendered rows and is cheap enough to paint
 // the complete week synchronously.  Full room allocation remains part of
 // the final placement check, not the hover/highlight path.
 for(const head of $$('[data-col-head]')){const [d,n]=head.dataset.colHead.split('|'),td=$(`[data-entity="${CSS.escape(l[key]??'')}"][data-date="${d}"][data-slot="${n}"]`);if(td){const result=studioAvailability(td);if(!result.blocked)head.classList.add(result.notes.length?'target-bad':'target-ok')}}
 studioUpdateReserveTrash();
 $('#studio-hint').textContent=studioBrief(l)+(studioReserveActive()?' · выберите ячейку или раздел резерва':' · выберите место; правая/нижняя область — временно убрать');
}
function studioQuickAvailability(td){
 const placement=studioPlacement(td),changed=new Set([...placement.members.map(l=>l.id),...(placement.target?[placement.target.id]:[])]),candidates=placement.probes.map(l=>({...l,parked:false,suspended:false}));
 // The displaced card is immediately attached to the pointer and is not a
 // final placement yet.  Its temporary source cell must not make the chosen
 // destination red; it will be assessed when the user places that card.
 const notes=[];
 for(const candidate of candidates){
  notes.push(...SM.restrictions(candidate,db));
  const absence=E.absenceFor(candidate,studioWork);
  if(absence)notes.push(E.absenceNotice(absence));
  if((studioWork.calendar||[]).some(c=>c.classId===candidate.classId&&c.date===candidate.date&&c.isHoliday))notes.push('Неучебный день');
  for(const other of studioRows)if(!changed.has(other.id)&&!other.cancelled&&!other.parked&&!other.suspended)notes.push(...E.pairIssues(candidate,other,studioWork).filter(kind=>kind!=='Кабинет занят одновременно'));
 }
 for(let i=0;i<candidates.length;i++)for(let j=i+1;j<candidates.length;j++)notes.push(...E.pairIssues(candidates[i],candidates[j],studioWork).filter(kind=>kind!=='Кабинет занят одновременно'));
 return {notes:[...new Set(notes)]};
}
function studioAvailability(td){
 const key=td.dataset.entity+'|'+td.dataset.date+'|'+td.dataset.slot;
 if(!studioPick.cache.has(key)){try{studioPick.cache.set(key,studioQuickAvailability(td))}catch(e){studioPick.cache.set(key,{blocked:true,notes:[e.message]})}}
 return studioPick.cache.get(key);
}
function studioHover(td){
 if(!studioPick)return;
 studioGuide(td);
 const old=studioRows.find(l=>l.id===studioPick.id),allowed=old&&SM.targetAllowed(old,studioAxis,td.dataset.entity);
 const r=studioAvailability(td),state=r.notes.length?'target-bad':'target-ok';
 const head=$(`[data-col-head="${td.dataset.date}|${td.dataset.slot}"]`),row=td.parentElement.firstElementChild;
 if(allowed&&!r.blocked){head?.classList.remove('target-ok','target-bad','target-block','target-pending');head?.classList.add(state);row.classList.remove('target-ok','target-bad','target-block');row.classList.add(state)}
 studioGhost?.classList.toggle('conflict',allowed&&!r.blocked&&!!r.notes.length);
 if(studioGhost)studioGhost.querySelector('small').textContent=r.notes.join('; ')||'Клик — разместить';
}
function studioFilter(area){const current=studioFilters[area];return typeof current==='string'?studioFilters[area]={mode:current,value:''}:current}
function studioFilterRows(area,rows){
 const f=studioFilter(area),field=f.mode==='teacher'?'teacherId':f.mode==='subject'?'subjectId':'classId';
 const filtered=f.mode==='all'||!f.value?rows:rows.filter(l=>l[field]===f.value);
 return [...filtered].sort((a,b)=>String(lookup(f.mode==='teacher'?'teachers':f.mode==='subject'?'subjects':'classes',a[field])?.name||'').localeCompare(String(lookup(f.mode==='teacher'?'teachers':f.mode==='subject'?'subjects':'classes',b[field])?.name||''),'ru',{numeric:true})||a.slot-b.slot||a.date.localeCompare(b.date));
}
function studioTrayHeader(area,count,total){
 const f=studioFilter(area);
 const selectedLabel=f.value?(f.mode==='teacher'?studioTeacher(f.value):f.mode==='subject'?studioSubject({subjectId:f.value}):lookup('classes',f.value)?.name):'';
 const button=(mode,text)=>`<button type="button" data-tray-filter="${area}" data-filter-mode="${mode}" class="${f.mode===mode?'active':''}" aria-pressed="${f.mode===mode}" title="${h(text)}">${h(f.mode===mode&&selectedLabel?text.split(' ')[0]+': '+selectedLabel:text)}</button>`;
 return `<header><div class="tray-heading"><strong>${area==='side'?'Снятые':'Неразмещённые'} <span>${count}${count!==total?' / '+total:''}</span></strong>${area==='side'?studioReserveToggle():''}</div><span class="tray-filter-buttons" role="group" aria-label="Фильтр уроков">${button('all','Все')}${button('class','Классы')}${button('teacher','Учителя')}${button('subject','Предметы')}</span></header>`;
}
function studioTray(area,rows){
 const f=studioFilter(area),items=studioFilterRows(area,rows);
 if(area==='side'&&studioReserveActive())return studioReserveTray(items,rows.length);
 const label=l=>f.mode==='teacher'?studioTeacher(l.teacherId):f.mode==='subject'?(lookup('subjects',l.subjectId)?.name||'Предмет'):(lookup('classes',l.classId)?.name||'Класс');
 const item=(l,withLabel=true)=>`<div class="tray-item">${withLabel?`<small>${h(label(l))}</small>`:''}${card(l)}</div>`;
 // In the default class view every right-hand row mirrors the matching
 // timetable row.  Keeping empty rows is intentional: a picked card can be
 // put back opposite its class without first searching in a flat pile.
 const classRows=area==='side'&&f.mode==='all'&&['classes','general'].includes(studioAxis);
 const entityIds=new Set(studioEntities.map(e=>e.id)),shown=classRows?items.filter(l=>entityIds.has(l.classId)):items;
 const content=classRows?studioEntities.map(e=>`<div class="side-line" data-side-class="${h(e.id)}" aria-label="${h(e.name)}" title="${h(e.name)}" style="--row-factor:${studioRowFactor(e,'classes')}">${shown.filter(l=>l.classId===e.id).map(l=>item(l,false)).join('')}</div>`).join(''):(shown.map(l=>item(l)).join('')||'<p class="hint">Нет карточек для выбранного фильтра</p>');
 return `${studioTrayHeader(area,shown.length,rows.length)}<div class="studio-tray-content${classRows?' side-class-rows':''}"${classRows?' data-class-rows="true"':''}>${content}</div>`;
}
function studioFreeRooms(rows,d,slot,teacherId=null){
 const occupied=new Set(rows.filter(l=>!l.cancelled&&!l.parked&&!l.suspended&&l.date===d&&l.slot===slot&&l.roomId).map(l=>l.roomId));
 const primary=new Map(db.classes.filter(c=>(c.grade||parseInt(c.name))<=4).flatMap(c=>{const room=c.homeRoomId||settings.roomPolicy?.classRooms?.[c.id]?.[0];return room?[[room,c.id]]:[]})),teacherClasses=new Set(teacherId?[...(db.courses||[]).filter(c=>c.teacherId===teacherId).map(c=>c.classId),...rows.filter(l=>l.teacherId===teacherId).map(l=>l.classId)]:[]);
 const familiarPrimary=new Set([...primary].filter(([,classId])=>teacherClasses.has(classId)).map(([room])=>room));
 const free=db.rooms.filter(r=>!occupied.has(r.id)).map(r=>({id:r.id,text:PrintTools.roomNumber(r.name)||r.name,primary:primary.has(r.id)&&!familiarPrimary.has(r.id)})).sort((a,b)=>Number(a.primary)-Number(b.primary)||a.text.localeCompare(b.text,'ru',{numeric:true}));
 const names=free.map(x=>x.text);return {text:names.length?names.slice(0,4).join(', ')+(names.length>4?' +'+(names.length-4):''):'—',title:names.join(', ')||'Свободных кабинетов нет',names};
}
renderSchedule=function(){
 mode='week';compact=true;grade='all';classFilter='';
 const week=studioPeriod==='base'?SM.anchor(db):monday(date);
 const weekSize=SM.weekLength(db);
 studioTeacherDay=Math.max(1,Math.min(weekSize,studioTeacherDay));
 const weekDates=Array.from({length:weekSize},(_,i)=>E.addDays(week,i));studioDates=window.parallelPhoneDates?.(weekDates) ?? (studioAxis==='teachers'&&studioTeacherSpan==='day'?[studioPeriod==='weeks'?date:weekDates[studioTeacherDay-1]]:weekDates);
 studioWork=studioContext();
 const periodRows=(studioPeriod==='base'?E.effective(studioWork):E.effectiveBetween(studioWork,studioDates[0],studioDates.at(-1))).filter(l=>studioDates.includes(l.date));
 const categorized=studioReserveActive();
 const reserve=categorized?StudioReserve.read(studioWork,studioReserve.scope,date):null;
 const carried=reserve?RoomAllocator.resolve(studioWork,reserve.reserved):studioPeriod==='weeks'?
  [...new Map(E.effective(db).filter(l=>l.parkingArea==='side'&&!l.cancelled&&l.date<=studioDates.at(-1)).map(l=>[String(l.id).split('@')[0],l])).values()]:[];
 const known=new Map(periodRows.map(l=>[l.id,l]));
 for(const l of carried)if(!known.has(l.id))known.set(l.id,l);
 for(const l of reserve?.companions||[])if(!known.has(l.id))known.set(l.id,l);
 studioRows=[...known.values()];
 if(studioPick&&!studioRows.some(l=>l.id===studioPick.id))studioCancel();
 studioWork={...studioWork,baseSchedule:null,studioResolvedRows:true,lessons:studioRows.map(l=>({...l,roomHint:RoomAllocator.roomHint(settings.roomPolicy,l)})),extraLessons:[],overrides:{}};
 const ids=new Set(selected().map(c=>c.id));
 const current=periodRows.filter(l=>!l.cancelled),focused=studioTeacherFocus();
 const passesFocus=l=>!focused||l.teacherId&&!RoomAllocator.isStrictTeacher(settings.roomPolicy,l.teacherId);
 const visible=current.filter(l=>ids.has(l.classId)&&passesFocus(l));
 const side=categorized?carried:[...new Map([...carried,...current.filter(l=>l.suspended)].filter(passesFocus).map(l=>[l.id,l])).values()];
 const bottom=current.filter(l=>l.parked&&l.parkingArea!=='side'&&passesFocus(l));
 const rows=visible.filter(l=>!l.parked&&!l.suspended),roomRows=current.filter(l=>!l.parked&&!l.suspended);studioRoomRows=roomRows;
 const type=studioAxis==='general'?'classes':studioAxis,key=type==='classes'?'classId':type==='teachers'?'teacherId':'roomId';
 studioEntities=type==='classes'?selected():db[type].filter(e=>type==='teachers'&&window.parallelPhoneDates&&!focused||visible.some(l=>l[key]===e.id));
 studioSlots=Math.max(SM.dayLength(db),...current.filter(l=>!l.parked).map(l=>l.slot));
 const index=new Map();
 studioTeacherMaxParts=1;
 studioSharedTeacherRows=new Set();
 for(const l of rows){
  const k=[l[key],l.date,l.slot].join('|');
  if(!index.has(k))index.set(k,[]);
  const parts=index.get(k).push(l);
  if(studioAxis==='teachers'&&l.teacherId&&parts>1){
   studioTeacherMaxParts=Math.max(studioTeacherMaxParts,parts);
   studioSharedTeacherRows.add(l.teacherId);
  }
 }
 $('#heading-actions').innerHTML='';
 if(typeof studioCanReuseView!=='function'||!studioCanReuseView()) $('#controls').innerHTML=`<div class="studio-toolbar"><div class="segmented"><button data-period="base" class="${studioPeriod==='base'?'active':''}">Основное расписание</button><button data-period="weeks" class="${studioPeriod==='weeks'?'active':''}">По неделям</button></div>${studioPeriod==='weeks'?dateBar()+'<button id="studio-today">Сегодня</button><button id="studio-copy-day">Копировать день</button>':''}<div class="segmented">${[['classes','Классы'],['teachers','Учителя'],['rooms','Кабинеты'],['general','Общее']].map(([k,n])=>`<button data-studio-axis="${k}" class="${studioAxis===k?'active':''}">${n}</button>`).join('')}</div>${studioAxis==='teachers'?`<button id="studio-unfixed-teachers" aria-pressed="${focused}" class="${focused?'active':''}">Без строгого кабинета</button><div class="segmented"><button data-teacher-span="week" class="${studioTeacherSpan==='week'?'active':''}">Неделя</button><button data-teacher-span="day" class="${studioTeacherSpan==='day'?'active':''}">День</button></div>${studioPeriod==='base'&&studioTeacherSpan==='day'?`<select id="studio-teacher-day" aria-label="День недели">${weekDates.map((_,i)=>i+1).map(d=>`<option value="${d}" ${studioTeacherDay===d?'selected':''}>${days[d%7]}</option>`).join('')}</select>`:''}`:''}<button id="class-choice">Выбор классов</button><button id="display-settings">Вид карточки</button><div class="studio-toolbar-actions" role="group" aria-label="Действия с расписанием"><button id="studio-calculate" title="${studioPeriod==='base'?'Подобрать варианты основного расписания':'Предложить замены и переносы для выбранного дня'}">${studioPeriod==='base'?'Рассчитать основу':'Пересчитать день'}</button><button id="studio-absence">Отсутствие</button><button id="studio-print">Печать</button><button id="studio-undo" title="Отменить" aria-label="Отменить" ${studioHistoryIndex(db.history)>=0?'':'disabled'}>↶</button><button id="studio-redo" title="Повторить" aria-label="Повторить" ${studioHistoryIndex(studioRedo)>=0?'':'disabled'}>↷</button></div></div>`;
 const problems=E.conflicts(studioWork,rows),problemIds=new Set(problems.flatMap(x=>x.lessonIds));
 const paint={index,problemIds,problems,key,side,bottom,rows,roomRows};if(typeof studioUpdateExisting==='function'&&studioUpdateExisting(paint))return;
 const freeFooter=['teachers','rooms'].includes(studioAxis)?`<tfoot><tr><th title="Свободные кабинеты">Своб.</th>${studioDates.map(d=>Array.from({length:studioSlots},(_,i)=>{const free=studioFreeRooms(roomRows,d,i+1);return `<td title="${h(free.title)}">${h(free.text)}</td>`}).join('')).join('')}</tr></tfoot>`:'';
 const rangeLabel=studioDates.length===1?fmt(studioDates[0]):fmt(studioDates[0])+' — '+fmt(studioDates.at(-1));
 $('#view').innerHTML=`<div class="studio-meta"><span>${studioPeriod==='base'?'Основа · изменения повторяются по неделям':rangeLabel+' · исключения выбранного периода'} · ${studioEntities.length} строк</span></div><div id="studio-workspace"${focused?' class="studio-teacher-focus"':''}><div class="studio-grid"><table class="studio-matrix${type==='teachers'?' studio-teacher-matrix':''}"><colgroup><col class="entity-col">${studioDates.map(()=>Array.from({length:studioSlots},()=>'<col>').join('')).join('')}</colgroup><thead><tr><th rowspan="2">${type==='classes'?'Класс':type==='teachers'?'Учитель':'Кабинет'}</th>${studioDates.map(d=>`<th colspan="${studioSlots}">${days[SM.day(d)]}${studioPeriod==='weeks'?` <small>${fmt(d)}</small>`:''}</th>`).join('')}</tr><tr>${studioDates.map(d=>Array.from({length:studioSlots},(_,i)=>`<th data-col-head="${d}|${i+1}">${i+1}</th>`).join('')).join('')}</tr></thead><tbody>${studioEntities.map(e=>`<tr style="--row-factor:${studioRowFactor(e,type)}"><th data-row-head="${h(e.id)}" title="${h(e.name)}">${h(type==='teachers'?studioTeacher(e.id):type==='rooms'?PrintTools.roomNumber(e.name):e.name)}</th>${studioDates.map(d=>Array.from({length:studioSlots},(_,i)=>{const visual=studioVisualCell(index.get([e.id,d,i+1].join('|'))||[],e.id,problemIds);return `<td data-entity="${h(e.id)}" data-date="${d}" data-slot="${i+1}" tabindex="0" aria-label="${h(e.name)} ${days[SM.day(d)]} урок ${i+1}" class="${i===0?'day-start':''}"><div class="studio-stack" style="--parts:${visual.parts}">${visual.html}</div></td>`}).join('')).join('')}</tr>`).join('')}</tbody>${freeFooter}</table></div><div id="studio-v-split" role="separator" aria-label="Ширина правой области" aria-orientation="vertical" tabindex="0"></div><aside id="studio-side" class="studio-tray" data-park="side">${studioTray('side',side)}</aside><div id="studio-h-split" role="separator" aria-label="Высота нижней области" aria-orientation="horizontal" tabindex="0"></div><section id="studio-bottom" class="studio-tray" data-park="bottom">${studioTray('bottom',bottom)}</section></div><div id="studio-hint" role="status">Клик — взять · следующий клик — разместить · Esc — отменить · правая кнопка — изменить кабинет</div>`;
 $$('[data-period]').forEach(b=>b.onclick=()=>{studioCancel();const next=b.dataset.period;if(next==='weeks'&&studioPeriod!=='weeks')date=new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Moscow'}).format(new Date());studioPeriod=next;render()});
 $$('[data-studio-axis]').forEach(b=>b.onclick=()=>{studioCancel();studioAxis=b.dataset.studioAxis;render()});
 const focusToggle=$('#studio-unfixed-teachers');
 if(focusToggle)focusToggle.onclick=()=>{
  studioCancel();studioUnfixedTeachers=!studioUnfixedTeachers;
  if(studioUnfixedTeachers){
   const focusDate=studioPrintDate();
   studioTeacherSpan='day';
   if(focusDate){if(studioPeriod==='weeks')date=focusDate;else studioTeacherDay=SM.weekdayNumber(focusDate)}
  }
  render();
 };
 $$('[data-teacher-span]').forEach(b=>b.onclick=()=>{studioCancel();studioTeacherSpan=b.dataset.teacherSpan;render()});$('#studio-teacher-day')?.addEventListener('change',e=>{studioTeacherDay=+e.target.value;render()});
 if(studioPeriod==='weeks'){bindDateBar(studioAxis==='teachers'&&studioTeacherSpan==='day'?1:7);$('#studio-today').onclick=()=>{date=new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Moscow'}).format(new Date());render()}}
 const copyDay=$('#studio-copy-day');
 if(copyDay)copyDay.onclick=e=>studioOpenAt(e,studioCopyDay);
 $('#class-choice').onclick=e=>studioOpenAt(e,showClassChoice);
 $('#display-settings').onclick=e=>studioOpenAt(e,showSettings);
 $('#studio-absence').onclick=e=>studioOpenAt(e,()=>{if(studioPeriod==='base'){studioPeriod='weeks';date=SM.anchor(db);render()}showAbsence()});
 $('#studio-print').onclick=()=>showPrint({date:studioPrintDate(),base:studioPeriod==='base'});
 $('#studio-calculate').onclick=e=>studioOpenAt(e,()=>studioPeriod==='base'?showBaseGenerator():showRebuild());
 $('#studio-undo').onclick=undo;$('#studio-redo').onclick=redo;studioBindTrayFilters();
 if(typeof studioRememberCells==='function')studioRememberCells(paint);bindCards();studioBindHover();studioBindSplit();studioResizeObserver?.disconnect();studioResizeObserver=new ResizeObserver(studioFit);studioResizeObserver.observe($('.studio-grid'));studioFit();
};
function studioBindHover(){
 const table=$('.studio-matrix'),body=table.tBodies[0],heads=table.tHead.rows[1].cells;
 let row=null,column=null;
 const mark=(nextRow,nextColumn)=>{
  if(nextRow!==row){
   row?.classList.remove('studio-hover-head');
   nextRow?.classList.add('studio-hover-head');
   row=nextRow;
  }
  if(nextColumn!==column){
   column?.classList.remove('studio-hover-head');
   nextColumn?.classList.add('studio-hover-head');
   column=nextColumn;
  }
 };
 table.onpointerover=e=>{
  const cell=e.target.closest('th,td');
  if(!cell||cell.contains(e.relatedTarget))return;
  const tr=cell.parentElement;
  if(tr.parentElement===body)mark(tr.cells[0],heads[cell.cellIndex-1]||null);
  else mark(null,cell.matches('[data-col-head]')?cell:null);
 };
 const origin=()=>{if(studioPick)studioGuide(table.querySelector('.picked')?.closest('td[data-entity]'))};
 table.onpointerleave=()=>{mark(null,null);origin()};
 table.addEventListener('focusin',e=>{
  const cell=e.target.closest('td[data-entity]');
  if(cell&&studioPick)studioHover(cell);
 });
 origin();
}
bindCards=function(){
 if(route!=='schedule'){ // Existing replacement desk uses selection, not pickup.
  $$('[data-lesson]').forEach(b=>{b.onclick=()=>{selectedLesson=b.dataset.lesson;renderInspector()};b.oncontextmenu=e=>{e.preventDefault();showLesson(b.dataset.lesson)}});return;
 }
 $$('[data-lesson]').forEach(b=>{
  b.draggable=false;
  b.onclick=e=>{
   if(e.target.closest('[data-room-chip]'))return;
   e.stopPropagation();studioPointer=studioPoint(e);
   if(!studioPick){studioTake(b.dataset.lesson);return}
   const td=b.closest('td');
   if(td){studioPlace(td,b.dataset.lesson);return}
   if(b.dataset.lesson===studioPick.id){studioCancel();return}
   const area=b.closest('[data-park]')?.dataset.park;
   if(area)studioPark(area,b.closest('[data-reserve-category]')?.dataset.reserveCategory);
  };
  b.oncontextmenu=e=>{
   e.preventDefault();e.stopPropagation();studioCancel();studioPointer=studioPoint(e);
   if(['teachers','rooms'].includes(studioAxis))studioRoomMenu(b,b.dataset.lesson,true);
   else studioOpenAt(e,()=>showLesson(b.dataset.lesson));
  };
  const chip=b.querySelector('[data-room-chip]');
  if(chip)chip.onclick=e=>{e.preventDefault();e.stopPropagation();studioCancel();studioPointer=studioPoint(e);studioRoomMenu(chip,b.dataset.lesson)};
 });
 $$('[data-entity]').forEach(td=>{
  td.onclick=()=>{if(studioPick)studioPlace(td)};
  td.onpointerenter=()=>studioHover(td);
  td.oncontextmenu=e=>{
   e.preventDefault();studioCancel();const l=td.querySelector('[data-lesson]');
   studioOpenAt(e,()=>{if(l)showLesson(l.dataset.lesson);else if(['classes','general'].includes(studioAxis))showLesson(null,{classId:td.dataset.entity,date:td.dataset.date,slot:+td.dataset.slot})});
  };
  td.onkeydown=e=>{if(e.target===td&&(e.key==='Enter'||e.key===' ')){e.preventDefault();if(studioPick)studioPlace(td);else {const b=td.querySelector('[data-lesson]');if(b){const r=b.getBoundingClientRect();studioPointer={x:r.left+r.width/2,y:r.top+r.height/2};studioTake(b.dataset.lesson)}}}};
 });
 $$('[data-park]').forEach(t=>t.onclick=e=>{
  if(t.dataset.park==='side'&&studioReserveActive())return;
  if(!e.target.closest('select,button')&&studioPick)studioPark(t.dataset.park);
 });
 studioBindReserve();
};
function studioBindTrayFilters(){
 $$('[data-tray-filter]').forEach(button=>button.onclick=e=>{e.stopPropagation();const area=button.dataset.trayFilter,mode=button.dataset.filterMode;if(mode==='all'){studioFilters[area]={mode:'all',value:''};render();return}studioPointer=studioPoint(e);studioOpenTrayMenu(button,area,mode)});
}
function studioOpenTrayMenu(anchor,area,mode){
 document.querySelector('#studio-filter-menu')?.remove();
 const allTeachers=area==='side'&&studioReserveActive();
 const teachers=studioTeacherFocus()&&!allTeachers?db.teachers.filter(t=>!RoomAllocator.isStrictTeacher(settings.roomPolicy,t.id)):db.teachers;
 const source=mode==='class'?db.classes:mode==='teacher'?teachers:db.subjects,current=studioFilter(area);
 const title=mode==='class'?'Выберите класс':mode==='teacher'?'Выберите учителя':'Выберите предмет';
 const rows=source.map(x=>({x,text:mode==='teacher'?studioTeacher(x.id):mode==='subject'?studioSubject({subjectId:x.id}):x.name})).sort((a,b)=>a.text.localeCompare(b.text,'ru',{numeric:true,sensitivity:'base'}));
 // Fill down the columns and add as many columns as the viewport needs.  The
 // menu never becomes a second scrolling area: every option remains visible.
 const stride=29,chrome=44,maxRows=Math.max(1,Math.floor((innerHeight-12-chrome)/stride)),columns=Math.max(1,Math.ceil(rows.length/maxRows)),menuRows=Math.max(1,Math.ceil(rows.length/columns)),ideal=mode==='teacher'?190:mode==='subject'?170:105;
 const menu=document.createElement('div');menu.id='studio-filter-menu';menu.dataset.filterMode=mode;menu.setAttribute('role','menu');menu.setAttribute('aria-label',title);menu.style.setProperty('--filter-columns',columns);menu.style.setProperty('--filter-rows',menuRows);menu.style.width=Math.min(innerWidth-12,Math.max(180,columns*ideal+14))+'px';menu.innerHTML=`<strong>${title}</strong><div>${rows.map(({x,text})=>`<button type="button" role="menuitem" data-filter-value="${h(x.id)}" title="${h(text)}" class="${current.mode===mode&&current.value===x.id?'active':''}">${h(text)}</button>`).join('')}</div>`;
 document.body.append(menu);studioCenterPanel(menu);
 const dispose=()=>{menu.remove();document.removeEventListener('pointerdown',close,true);document.removeEventListener('keydown',escape,true)},close=e=>{if(!menu.contains(e.target)&&e.target!==anchor)dispose()},escape=e=>{if(e.key==='Escape')dispose()};
 menu.querySelectorAll('[data-filter-value]').forEach(b=>b.onclick=()=>{studioFilters[area]={mode,value:b.dataset.filterValue};dispose();render()});menu.querySelector('button')?.focus();
 setTimeout(()=>{document.addEventListener('pointerdown',close,true);document.addEventListener('keydown',escape,true)});
}
function studioRoomLessons(old,scope){
 if(!scope||scope==='lesson')return [old];
 return [old,...studioRows.filter(l=>l.id!==old.id&&l.date===old.date&&l.teacherId===old.teacherId&&W.active(l))];
}
function studioSaveRoom(old,value,scope='lesson'){
 const roomMode=value==='__auto'?'auto':'manual',roomId=value==='__auto'||value==='__none'?null:value;
 const patches=studioRoomLessons(old,scope).map(l=>({id:l.id,before:l,after:{...l,roomId,roomMode,roomHint:null}}));
 studioConfirm(scope==='lesson'?'Изменение кабинета':'Кабинет учителя на день',patches,null,{roomOnly:true,transferRoom:true,freeOnly:scope==='free'});
}
function studioRoomChoices(lessons,scope='lesson'){
 const editing=new Set(lessons.map(l=>l.id)),bookings=new Map();
 for(const l of studioRows){
  if(!W.active(l)||!l.roomId||editing.has(l.id))continue;
  if(!bookings.has(l.roomId))bookings.set(l.roomId,[]);
  bookings.get(l.roomId).push(l);
 }
 const total=lessons.length;
 return db.rooms.map(room=>{
  let allowed=0,available=0,reason='';
  const freeBookings=[...(bookings.get(room.id)||[])];
  for(const l of lessons){
   const rejection=RoomAllocator.roomRestriction(studioWork,l,room.id);
   if(rejection){reason||=rejection;continue}
   allowed++;
   const candidate={...l,roomId:room.id};
   if(!freeBookings.some(x=>RoomAllocator.roomConflict(candidate,x,studioWork))){
    available++;
    freeBookings.push(candidate);
   }
  }
  return {room,free:available===total,available,total,disabled:scope==='free'?!available:allowed!==total,reason};
 }).sort((a,b)=>(scope==='free'?b.available-a.available:0)||(PrintTools.roomNumber(a.room.name)||a.room.name).localeCompare(PrintTools.roomNumber(b.room.name)||b.room.name,'ru',{numeric:true,sensitivity:'base'}));
}
let studioRoomMenuAbort=null;
function studioCloseRoomMenu(){
 studioRoomMenuAbort?.abort();studioRoomMenuAbort=null;
 document.querySelector('#studio-room-menu')?.remove();
}
function studioRoomMenu(anchor,id,fullEditor=false){
 studioCloseRoomMenu();
 const old=studioRows.find(l=>l.id===id);if(!old)return;
 const menu=document.createElement('div');menu.id='studio-room-menu';
 menu.setAttribute('role','dialog');menu.setAttribute('aria-label','Выбор кабинета');
 const heading=studioSubject(old)+' · '+(lookup('classes',old.classId)?.name||'')+(old.slot?' · '+old.slot+'-й урок':'');
 const scopeLabel=studioPeriod==='base'?'Все уроки этого дня недели':'Все уроки этой даты';
 menu.innerHTML=`<header><strong>${h(heading)}</strong><button type="button" data-room-cancel>Отменить</button></header>
  ${old.teacherId?`<label class="studio-room-scope">Назначить <select id="studio-room-scope"><option value="lesson">На этот урок</option><option value="day">${scopeLabel}</option><option value="free">На свободные уроки дня</option></select></label>`:''}
  <div class="studio-room-actions"><button type="button" data-room-value="__auto" class="${old.roomMode!=='manual'?'active':''}">Автоподбор</button><button type="button" data-room-value="__none" class="${old.roomMode==='manual'&&!old.roomId?'active':''}">Без кабинета</button></div>
  <div class="studio-room-key"><span>Свободен</span><span>Занят</span><span>Недоступен</span></div>
  <div class="studio-room-options"></div><div class="studio-room-pages" hidden></div>
  ${fullEditor?'<button type="button" data-room-edit>Редактировать урок</button>':''}`;
 document.body.append(menu);
 const point={...studioPointer},scope=menu.querySelector('#studio-room-scope'),choices=menu.querySelector('.studio-room-options'),nav=menu.querySelector('.studio-room-pages');
 const columns=Math.max(3,Math.min(6,Math.floor((innerWidth-24)/76)));
 const pageSize=columns*Math.max(1,Math.min(10,Math.floor(((window.ParallelAndroid?innerHeight*.9:innerHeight)-(fullEditor?230:198))/(window.ParallelAndroid?41:36))));
 menu.style.setProperty('--room-cols',columns);
 let page=0;
 const update=()=>{
  const mode=scope?.value||'lesson',rooms=studioRoomChoices(studioRoomLessons(old,mode),mode),pages=Math.max(1,Math.ceil(rooms.length/pageSize));
  menu.querySelectorAll('.studio-room-actions button').forEach(b=>b.disabled=mode==='free');
  choices.innerHTML=rooms.slice(page*pageSize,(page+1)*pageSize).map(({room,free,available,total,disabled,reason})=>{
   const status=disabled?(reason||'Нет свободных уроков'):free?'Свободен':'Занят на одном или нескольких уроках';
   return `<button type="button" data-room-value="${h(room.id)}" ${disabled?'disabled':''} class="${old.roomId===room.id?'active ':''}${disabled?'room-forbidden':free?'room-free':'room-busy'}" title="${h(status)}">${h(PrintTools.roomNumber(room.name)||room.name)}${mode==='free'?`<small>${available}/${total}</small>`:''}</button>`;
  }).join('');
  nav.hidden=pages<2;
  nav.innerHTML=pages>1?`<button type="button" data-room-page="-1" ${page===0?'disabled':''}>←</button><span>${page+1} / ${pages}</span><button type="button" data-room-page="1" ${page===pages-1?'disabled':''}>→</button>`:'';
  studioCenterPanel(menu,point);
 };
 if(scope)scope.onchange=()=>{page=0;update()};
 menu.onclick=e=>{
  const b=e.target.closest('button');if(!b||b.disabled)return;
  if(b.hasAttribute('data-room-cancel'))studioCloseRoomMenu();
  if(b.hasAttribute('data-room-edit')){
   studioCloseRoomMenu();showLesson(old.id);
   if(studioTeacherFocus()){$('#dialog').style.margin='0';studioCenterPanel($('#dialog'),point)}
  }
  if(b.dataset.roomPage){page+=+b.dataset.roomPage;update()}
  if(b.dataset.roomValue){studioPointer=studioPoint(e);studioCloseRoomMenu();studioSaveRoom(old,b.dataset.roomValue,scope?.value||'lesson')}
 };
 studioRoomMenuAbort=new AbortController();
 document.addEventListener('pointerdown',e=>{if(!menu.contains(e.target)&&!anchor.contains(e.target))studioCloseRoomMenu()},{capture:true,signal:studioRoomMenuAbort.signal});
 update();
 menu.querySelector('[data-room-cancel]').focus({preventScroll:true});
}
function studioColumnLayout(gridWidth){
 const day=studioDates.length===1,teachers=studioAxis==='teachers',focused=studioTeacherFocus();
 const entity=focused?156:teachers?110:44,columns=studioSlots*Math.max(1,studioDates.length);
 const available=(gridWidth-entity)/columns;
 const minimum=focused?(day?66:58):teachers?44:26;
 const maximum=focused?(day?146:84):day?78:Infinity;
 const card=Math.max(minimum,Math.min(maximum,available));
 // Keep the lesson headers aligned while leaving space for side-by-side cards.
 const slot=studioTeacherMaxParts>1?Math.max(card,studioTeacherMaxParts*48):card;
 return {entity,columns,card,slot,matrixWidth:entity+columns*slot};
}
function studioFit(){
 const workspace=$('#studio-workspace');if(!workspace)return;
 workspace.style.setProperty('--side-width',studioSide+'px');workspace.style.setProperty('--bottom-height',studioBottom+'px');
 const grid=$('.studio-grid'),n=Math.max(1,studioEntities.length),rowType=studioAxis==='general'?'classes':studioAxis,weight=studioEntities.reduce((sum,e)=>sum+studioRowFactor(e,rowType),0)||1,footer=['teachers','rooms'].includes(studioAxis)?30:0,rowHeight=Math.max(1,(grid.clientHeight-38-footer-n)/weight);
 workspace.style.setProperty('--row-height',rowHeight+'px');workspace.style.setProperty('--footer-height',footer+'px');
 workspace.style.setProperty('--row-tracks',studioEntities.map(e=>`minmax(0,${studioRowFactor(e,rowType)}fr)`).join(' '));
 $$('.studio-matrix tbody tr').forEach((tr,i)=>tr.style.setProperty('--entity-row-height',rowHeight*studioRowFactor(studioEntities[i],rowType)+'px'));
 const {entity,card,slot,matrixWidth}=studioColumnLayout(grid.clientWidth);
 workspace.style.setProperty('--entity-width',entity+'px');workspace.style.setProperty('--matrix-width',matrixWidth+'px');workspace.style.setProperty('--column-track',slot+'px');
 workspace.style.setProperty('--card-width',card+'px');workspace.style.setProperty('--card-height',Math.max(7,Math.min(24,rowHeight))+'px');
 workspace.style.setProperty('--card-font',Math.max(6,Math.min(12,card/3.2,rowHeight*.65))+'px');
 const horizontal=studioAxis==='teachers';
 $$('#studio-workspace .studio-card').forEach(c=>{
  const stack=c.closest('.studio-stack'),parts=stack?.children.length||1;
  const height=stack?stack.clientHeight/(horizontal?1:parts):Math.min(24,rowHeight);
  const width=stack?slot/(horizontal?parts:1):card,len=[...c.textContent].length||1;
  const size=Math.max(6,Math.min(16,height*.9,(width-2)/(len*.56)));
  if(c.style.getPropertyValue('--studio-font')!==size+'px')c.style.setProperty('--studio-font',size+'px');
 });

}
function studioBindSplit(){
 for(const [id,kind]of [['studio-v-split','side'],['studio-h-split','bottom']]){
  const el=$('#'+id);el.onpointerdown=e=>{e.preventDefault();el.setPointerCapture(e.pointerId);const x=e.clientX,y=e.clientY,initial=kind==='side'?studioSide:studioBottom;
   el.onpointermove=ev=>{if(kind==='side')studioSide=Math.max(60,Math.min(innerWidth*.4,initial+x-ev.clientX));else studioBottom=Math.max(40,Math.min(innerHeight*.35,initial+y-ev.clientY));studioFit()};
   el.onpointerup=()=>{el.onpointermove=null;settings.studioLayout={side:studioSide,bottom:studioBottom};dirty=true;persist()};
  };
  el.onkeydown=e=>{if(!e.key.startsWith('Arrow'))return;e.preventDefault();if(kind==='side')studioSide=Math.max(60,studioSide+(e.key==='ArrowLeft'?10:-10));else studioBottom=Math.max(40,studioBottom+(e.key==='ArrowUp'?10:-10));settings.studioLayout={side:studioSide,bottom:studioBottom};studioFit();dirty=true;persist()};
 }
}
function showBaseGenerator(){
 const count=SM.template(db).filter(l=>l.parked&&!l.cancelled&&selected().some(c=>c.id===l.classId)).length;
 dialog('Расчёт основного расписания',`<p>В нижней области для выбранных классов: <strong>${count}</strong> неразмещённых карточек.</p><label class="field">Максимальный номер урока<input id="base-max-slot" type="number" required min="1" max="${SM.dayLength(db)}" value="${SM.dayLength(db)}"></label><p class="hint">Будут рассчитаны три обычных варианта и один аварийный. Учитываются занятость классов и учителей, рабочие дни, разрешённые уроки, подгруппы, спарки и правила кабинетов. Закреплённые и уже размещённые карточки сохраняются. Результат применяется только после выбора.</p>`,[{text:'Рассчитать варианты',class:'primary',action:()=>{
  const maxSlot=+$('#base-max-slot').value;if(!Number.isInteger(maxSlot)||maxSlot<1||maxSlot>SM.dayLength(db)){$('#base-max-slot').reportValidity();return}
  const labels={balanced:'Сбалансированный',compact:'Компактнее для классов',teachers:'Меньше окон учителей',emergency:'Аварийный: допустить спарку учителя'},results=['balanced','compact','teachers','emergency'].map(strategy=>E.generateBase(db,SM.template(db),{classIds:selected().map(c=>c.id),maxSlot,strategy}));
  $('#dialog').close();dialog('Варианты основного расписания',`<p>Выберите вариант. Все изменения можно отменить одной стрелкой «Назад».</p><div class="generator-variants">${results.map((r,i)=>`<label><input type="radio" name="base-variant" value="${i}" ${i===0?'checked':''}><strong>${labels[r.strategy]}</strong><span>${r.patches.length} размещено · ${r.unresolved.length} не размещено${r.strategy==='emergency'?' · конфликты будут отмечены':''}</span></label>`).join('')}</div><div class="table-wrap"><table class="data-table"><thead><tr><th>Класс</th><th>Предмет</th><th>Предложение</th></tr></thead><tbody>${results[0].patches.slice(0,80).map(p=>`<tr><td>${h(lookup('classes',p.after.classId)?.name)}</td><td>${h(studioSubject(p.after))}</td><td>${days[SM.day(p.after.date)]}, урок ${p.after.slot}</td></tr>`).join('')}</tbody></table></div><p class="hint">Аварийный вариант выбирайте только как крайний: он допускает одновременные карточки одного учителя, но не пересечения классов. В таблице показаны первые 80 назначений.</p>`,[{text:'Не применять',action:()=>$('#dialog').close()},{text:'Применить выбранный вариант',class:'primary',action:()=>{const r=results[+$('input[name="base-variant"]:checked').value];if(!r.patches.length){message('Для выбранного варианта нет применимых изменений.');return}studioApply('Расчёт основного расписания: '+labels[r.strategy],r.patches,r.strategy==='emergency')}}]);
 }}]);
}
showSettings=function(){
 const v=studioView();dialog('Вид карточки',`<p>Настройки применяются к карточкам на экране. В режиме классов удобно оставить предмет и кабинет; в режиме учителей можно добавить предмет, класс и кабинет.</p><div class="form-grid">${[['subject','Предмет'],['className','Класс'],['teacher','Учитель: фамилия и инициалы'],['room','Номер кабинета'],['group','Подгруппа / профиль'],['abbreviate','Сокращения предметов']].map(([k,n])=>`<label class="checkbox-line"><input type="checkbox" data-studio-field="${k}" ${v[k]?'checked':''}>${n}</label>`).join('')}</div>`,[{text:'Отмена',action:()=>$('#dialog').close()},{text:'Применить',class:'primary',action:()=>{settings.studioDisplay=Object.fromEntries($$('[data-studio-field]').map(e=>[e.dataset.studioField,e.checked]));$('#dialog').close();dirty=true;render()}}]);
};
const studioOldLesson=showLesson;
showLesson=function(id,initial){
 if(route!=='schedule'){studioOldLesson(id,initial);return}
 const old=id?studioRows.find(l=>l.id===id):{id:'studio-'+crypto.randomUUID(),teacherId:null,roomId:null,subjectId:db.subjects[0]?.id,...initial};if(!old)return;
 const roomSelection=old.roomMode==='manual'?old.roomId||'__none':'__auto';
 const roomChoices=[{id:'__auto',name:old.roomMode==='auto'&&old.roomId?'Автоматически · '+roomName(old.roomId):'Автоматически'},{id:'__none',name:'Нет'},...db.rooms];
 const editDates=[...new Set([...studioDates,old.date])].sort();
 const groups=db.groups.filter(g=>g.classId===old.classId);const originalGroup=old.groupId||groups.find(g=>g.name===old.groupName)?.id||'';
 dialog(id?'Редактировать урок':'Добавить урок',`<p>${h(lookup('classes',old.classId)?.name)} · ${studioPeriod==='base'?'основное расписание':'выбранная неделя'}</p><div class="form-grid"><label>Предмет<select id="studio-edit-subject">${options(db.subjects,old.subjectId)}</select></label><label>Учитель<select id="studio-edit-teacher">${options(db.teachers,old.teacherId,'Не назначен')}</select></label><label>Кабинет<select id="studio-edit-room">${options(roomChoices,roomSelection)}</select></label><label>Подгруппа<select id="studio-edit-group">${options(groups,originalGroup,'Весь класс')}</select></label><label>День<select id="studio-edit-day">${editDates.map(d=>`<option value="${d}" ${d===old.date?'selected':''}>${days[SM.day(d)]}${studioPeriod==='weeks'?' '+fmt(d):''}</option>`).join('')}</select></label><label>Номер урока<input id="studio-edit-slot" type="number" min="1" max="${studioSlots}" value="${old.slot}"></label><label>Время (чч:мм - чч:мм)<input id="studio-edit-time" value="${h(old.time||E.slotInfo(db,old.classId,old.date,old.slot).time||'')}" placeholder="08:30 - 09:15"></label><label class="checkbox-line"><input id="studio-edit-lock" type="checkbox" ${old.locked?'checked':''}>Закрепить урок</label></div><p id="studio-edit-error" role="alert" class="error"></p>`,[{text:'Отмена',action:()=>$('#dialog').close()},...(id?[{text:'В резерв',action:()=>studioApply('Убрать в резерв',[{id:old.id,before:old,after:{...old,parked:true,parkingArea:'bottom'}}])}]:[]),{text:'Сохранить',class:'primary',action:()=>{
  const slot=+$('#studio-edit-slot').value,d=$('#studio-edit-day').value;if(!Number.isInteger(slot)||slot<1||slot>studioSlots){$('#studio-edit-error').textContent='Номер урока от 1 до '+studioSlots;return}
  const group=db.groups.find(g=>g.id===$('#studio-edit-group').value);
  const clock=$('#studio-edit-time').value.trim();if(clock&&!/^([01]\d|2[0-3]):[0-5]\d\s*[-–]\s*([01]\d|2[0-3]):[0-5]\d$/.test(clock)){$('#studio-edit-error').textContent='Время: чч:мм - чч:мм';return}
  const roomValue=$('#studio-edit-room').value,automatic=roomValue==='__auto';
  const after={...old,subjectId:$('#studio-edit-subject').value,teacherId:$('#studio-edit-teacher').value||null,roomId:automatic?old.roomId||null:roomValue==='__none'?null:roomValue,roomMode:automatic?'auto':'manual',roomHint:roomValue===roomSelection?old.roomHint:null,groupId:group?.id||null,groupName:group?.name||null,profileAudience:group?.id===originalGroup?old.profileAudience:null,date:d,slot,locked:$('#studio-edit-lock').checked,...(id&&old.date===d&&old.slot===slot?{}:E.slotInfo(db,old.classId,d,slot)),time:clock};
  studioConfirm('Редактирование урока',[{id:old.id,before:old,after}],null,{
   transferRoom:!automatic&&(roomValue!==roomSelection||studioRoomPosition(old)!==studioRoomPosition(after))
  });
 }}]);
 const roomSelect=$('#studio-edit-room');
 const refreshRooms=()=>{
  const lesson={...old,teacherId:$('#studio-edit-teacher').value,subjectId:$('#studio-edit-subject').value};
  for(const option of [...roomSelect.options].slice(2)){
   const reason=RoomAllocator.roomRestriction(studioWork,lesson,option.value);
   option.disabled=!!reason;
   option.title=reason;
  }
  if(roomSelect.selectedOptions[0]?.disabled)roomSelect.value='__auto';
 };
 let manualTime=false;
 $('#studio-edit-time').oninput=()=>{manualTime=true};
 const updateTime=()=>{
  const slot=$('#studio-edit-slot').valueAsNumber,day=$('#studio-edit-day').value;
  if(!manualTime&&Number.isInteger(slot)&&slot>0&&slot<=studioSlots)
   $('#studio-edit-time').value=day===old.date&&slot===old.slot&&old.time?old.time:studioTime(old.classId,day,slot).time;
 };
 $('#studio-edit-slot').oninput=updateTime;
 $('#studio-edit-day').onchange=updateTime;
 $('#studio-edit-teacher').onchange=refreshRooms;
 $('#studio-edit-subject').onchange=refreshRooms;
 refreshRooms();
};
const studioAbsenceBefore=showAbsence;
showAbsence=function(){
 studioAbsenceBefore();const b=$('#dialog-action-0'),act=b.onclick;
 b.textContent='Добавить и показать снятые уроки';b.onclick=()=>{act();if(!$('#dialog').open){studioPeriod='weeks';setRoute('schedule')}};
};
let studioPointerFrame=0;
document.addEventListener('pointermove',e=>{studioPointer={x:e.clientX,y:e.clientY};if(studioGhost&&!studioPointerFrame)studioPointerFrame=requestAnimationFrame(()=>{studioPointerFrame=0;studioPositionGhost()})});
document.addEventListener('keydown',e=>{if(e.key==='Escape')studioCancel()});
$('#dialog').addEventListener('close',()=>{$('#dialog').style.margin='';$('#dialog').style.left='';$('#dialog').style.top=''});
const studioBootRender=render;
render=function(){if(db?.preferences?.studioLayout){studioSide=db.preferences.studioLayout.side;studioBottom=db.preferences.studioLayout.bottom}if(route!=='schedule')studioCancel();studioBootRender()};
