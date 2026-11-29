/* Pure manual scheduling operations. No automatic deletion, class reassignment or silent override. */
(function(root){
 const E=root.ScheduleEngine||require('./engine.js');
 const active=l=>!l.cancelled&&!l.parked&&!l.suspended;
 function slice(db,dates){const ds=new Set(dates);if(db.baseSchedule)return {...db,baseSchedule:null,lessons:E.effective(db).filter(l=>ds.has(l.date)),extraLessons:[],overrides:{}};return {...db,lessons:db.lessons.filter(l=>ds.has(l.date)),extraLessons:(db.extraLessons||[]).filter(l=>ds.has(l.date))}}
 function plan(db,id,date,slot,{targetId=null,action='swap',block=false,timingDB=db}={}){
  const rows=E.effective(db),old=rows.find(l=>l.id===id);
  if(!old||old.cancelled)throw Error('Урок удалён или не найден');
  if(old.locked)throw Error('Сначала снимите закрепление урока');
  if(!date||!Number.isInteger(slot)||slot<1||slot>20)throw Error('Некорректная дата или номер урока');
  const from=block&&!old.parked?rows.filter(l=>active(l)&&l.classId===old.classId&&l.date===old.date&&l.slot===old.slot):[old];
  const targets=rows.filter(l=>active(l)&&l.classId===old.classId&&l.date===date&&l.slot===slot&&!from.some(f=>f.id===l.id));
  // An explicit target comes from the currently visible axis.  In teacher or
  // room view it can belong to another class and still must be exchanged.
  const target=targetId?rows.find(l=>active(l)&&l.id===targetId&&l.date===date&&l.slot===slot&&!from.some(f=>f.id===l.id)):null;
  const to=block?targets:target?[target]:[];
  if([...from,...to].some(l=>l.locked))throw Error('Затронут закреплённый урок. Сначала снимите закрепление.');
  const moved=l=>({...l,date,slot,parked:false,...E.slotInfo(timingDB,l.classId,date,slot)});
  const changes=from.map(l=>({id:l.id,before:l,after:moved(l)}));
  if(action!=='together')for(const l of to){
   const after=action==='stash'||old.parked?{...l,parked:true}:{...l,date:old.date,slot:old.slot,parked:false,...E.slotInfo(timingDB,l.classId,old.date,old.slot)};
   changes.push({id:l.id,before:l,after});
  }
  return changes;
 }
 function assess(db,patches){
  const local=slice(db,patches.flatMap(p=>[p.before.date,p.after.date]));
  const resolved=E.resolvePatches(local,patches);
  return {patches:resolved,issues:E.newIssues(local,resolved)};
 }
 function transferRooms(db,rows,patches,mode='displace'){
  const R=root.RoomAllocator||require('./room-engine.js');
  const original=new Map(rows.map(l=>[l.id,l]));
  const working=new Map(original),changes=new Map(),assigned=new Set(),cleared=new Map(),conflicts=[],forbidden=[];
  const keepsBooking=(before,after)=>before.roomId===after.roomId&&before.roomMode===after.roomMode&&
   before.date===after.date&&before.slot===after.slot&&active(before)===active(after)&&
   before.cycleWeeks===after.cycleWeeks&&before.cyclePhase===after.cyclePhase;
  const overlaps=(a,b)=>R.roomConflict(a,b,db)&&!R.explicitlyShared(a,b);
  const pending=new Map();
  for(const p of patches){
   const lesson=p.after,reason=lesson.roomMode==='manual'?R.roomRestriction(db,lesson,lesson.roomId):'';
   if(reason){forbidden.push({lesson,reason});continue}
   pending.set(p.id,p);
  }
  const write=(lesson,before)=>{working.set(lesson.id,lesson);changes.set(lesson.id,{id:lesson.id,before:original.get(lesson.id)||before,after:lesson})};
  const clear=lesson=>{
   cleared.set(lesson.id,original.get(lesson.id)||lesson);
   write({...lesson,roomId:null,roomMode:'manual',roomHint:null,roomShares:[],roomDisplaced:true},lesson);
  };
  const share=(lesson,token)=>{
   const matches=Array.isArray(lesson.roomShares)?lesson.roomShares.filter(x=>x?.pair!==token.pair):[];
   return {...lesson,roomMode:'manual',roomHint:null,roomDisplaced:false,roomShares:[...matches,token]};
  };
  for(const p of patches){
   if(!pending.delete(p.id))continue;
   const current=working.get(p.id)||p.before;
   const roomShares=keepsBooking(current,p.after)&&Array.isArray(current.roomShares)?current.roomShares:[];
   let lesson={...p.after,roomDisplaced:false,roomShares};
   if(lesson.roomMode!=='manual'||!lesson.roomId){write(lesson,p.before);continue}
   const occupied=[...working.values()].filter(other=>{
    const upcoming=pending.get(other.id);
    if(mode!=='free'&&upcoming&&!keepsBooking(other,upcoming.after))return false;
    return overlaps(lesson,other);
   });
   if(occupied.length){
    conflicts.push({lesson,occupied});
    if(mode==='free')continue;
    if(mode==='displace'&&occupied.some(other=>assigned.has(other.id))){
     if([...working.values()].some(other=>assigned.has(other.id)&&overlaps(current,other)))clear(current);
     continue;
    }
    for(const other of occupied){
     if(mode==='share'){
      const token=R.sharingToken(lesson,other,!!db.basePreview);
      write(share(other,token),other);
      lesson=share(lesson,token);
     }else clear(other);
    }
   }
   assigned.add(lesson.id);
   write(lesson,p.before);
  }
  return {patches:[...changes.values()],cleared:[...cleared.values()],conflicts,forbidden};
 }
 function park(db,id,block=false){
  const rows=E.effective(db),old=rows.find(l=>l.id===id);
  if(!old||old.cancelled)throw Error('Урок не найден');
  const selected=block?rows.filter(l=>active(l)&&l.classId===old.classId&&l.date===old.date&&l.slot===old.slot):[old];
  if(selected.some(l=>l.locked))throw Error('Сначала снимите закрепление урока');
  return selected.map(l=>({id:l.id,before:l,after:{...l,parked:true}}));
 }
 function assignment(db,l){
  const courses=(db.courses||[]).filter(c=>c.classId===l.classId&&c.subjectId===l.subjectId&&(!c.startDate||c.startDate<=l.date)&&(!c.endDate||c.endDate>=l.date));
  const sameGroup=x=>(x.groupName||'')===(l.groupName||'');
  const direct=courses.filter(c=>c.teacherId&&sameGroup(c));
  const original=db.lessons.filter(x=>x.classId===l.classId&&x.subjectId===l.subjectId&&x.teacherId&&sameGroup(x)).sort((a,b)=>Math.abs(Date.parse(a.date)-Date.parse(l.date))-Math.abs(Date.parse(b.date)-Date.parse(l.date)));
  const sources=direct.length?direct:original;
  const teachers=[...new Set(sources.map(x=>x.teacherId))].filter(id=>db.teachers.some(t=>t.id===id&&!t.hasMaternityVacation));
  return {teacherId:teachers[0]||null,teachers,courseId:(direct[0]||courses.find(sameGroup))?.id||original[0]?.courseId||null};
 }
 const colorCache=new WeakMap();
 function teacherColor(id,db){if(!id)return '#e3e6eb';let colors=colorCache.get(db.teachers);if(!colors||colors.size!==db.teachers.length){colors=new Map(db.teachers.map(t=>t.id).sort().map((id,i)=>[id,`hsl(${Math.round((i*137.508)%360)} 62% 79%)`]));colorCache.set(db.teachers,colors)}return colors.get(id)||'hsl(0 62% 79%)'}
 const api={active,slice,plan,assess,transferRooms,park,assignment,teacherColor};
 root.WorkbenchEngine=api;if(typeof module!=='undefined')module.exports=api;
})(globalThis);
