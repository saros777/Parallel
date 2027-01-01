/* Recurring timetable and dated exceptions. Originals remain intact for undo/import. */
(function(root){
 const day=d=>new Date(d+'T12:00:00Z').getUTCDay();
 const add=(d,n)=>{const t=new Date(d+'T12:00:00Z');t.setUTCDate(t.getUTCDate()+n);return t.toISOString().slice(0,10)};
 const monday=d=>add(d,-((day(d)+6)%7));
 // These are document settings. Never infer teacher availability from a free
 // column, or change dated exceptions when extending a week.
 const weekdayNumber=date=>day(date)||7;
 const inRange=(n,max)=>Number.isInteger(n)&&n>=1&&n<=max;
 const weekLength=db=>inRange(db.meta?.daysPerWeek,7)?db.meta.daysPerWeek:5;
 const dayLength=db=>inRange(db.meta?.lessonsPerDay,20)?db.meta.lessonsPerDay:9;
 const workDays=db=>Array.from({length:weekLength(db)},(_,i)=>(i+1)%7);
 const slotNumbers=db=>Array.from({length:dayLength(db)},(_,i)=>i+1);
 function gridBounds(db){
  let days=1,slots=1;
  const check=(l,date=l.date,base=false)=>{
   if(l.cancelled)return;
   if(date&&(base||!l.parked))days=Math.max(days,weekdayNumber(date));
   if(!l.parked&&inRange(l.slot,20))slots=Math.max(slots,l.slot);
  };
  for(const l of db.baseSchedule?.lessons||[])check(l,l.date,true);
  for(const l of [...(db.lessons||[]),...(db.extraLessons||[])])check({...l,...db.overrides?.[l.id]});
  for(const [id,l] of Object.entries(db.overrides||{})){
   check(l,l.date||id.match(/@(\d{4}-\d{2}-\d{2})$/)?.[1]);
  }
  return {days,slots};
 }
 function importedBell(db,slot){
  const times=(db.calls||[]).filter(c=>c.number===slot&&c.time);
  return times.length&&times.every(c=>c.time===times[0].time)?times[0].time:'';
 }
 function bellTime(db,slot){
  const t=db.meta?.bellTimes?.[slot];
  return typeof t==='string'&&/^(?:[01]\d|2[0-3]):[0-5]\d - (?:[01]\d|2[0-3]):[0-5]\d$/.test(t)?t:'';
 }
 const signature=l=>[l.classId,l.courseId||l.subjectId,l.groupId||l.groupName||'',day(l.date),l.slot].join('|');
 function anchor(db){
  if(db.baseSchedule)return db.baseSchedule.week;
  const weeks=new Map();for(const l of db.lessons){const w=monday(l.date);weeks.set(w,(weeks.get(w)||0)+1)}
  return [...weeks].sort((a,b)=>b[1]-a[1]||a[0].localeCompare(b[0]))[0]?.[0]||monday(new Date().toISOString().slice(0,10));
 }
 function template(db){
  if(db.baseSchedule)return db.baseSchedule.lessons.map(l=>({...l}));
  const w=anchor(db),end=add(w,6);return db.lessons.filter(l=>l.date>=w&&l.date<=end).map(l=>({...l,roomMode:l.roomMode||'auto'}));
 }
 function datedTemplate(lesson){
  const row={...lesson};
  // A base timetable names the regular teacher. Replacement metadata must
  // only travel with a dated record or override, never a recurring template.
  delete row.substitutedTeacherId;
  delete row.substitutionReason;
  delete row.replacementTeacherId;
  delete row.replacementMethod;
  return row;
 }
 function expand(db,start=null,end=null){
  const holidays=new Set((db.calendar||[]).filter(c=>c.isHoliday).map(c=>c.classId+'|'+c.date));
  let rows=[...db.lessons];
  if(db.baseSchedule){
   const base=db.baseSchedule,baseEnd=add(base.week,6),original=db.lessons.filter(l=>l.date>=base.week&&l.date<=baseEnd);
   const byId=new Map(base.lessons.map(l=>[l.id,l])),sourceById=new Map(original.map(l=>[l.id,l]));
   const changes=new Map(original.map(l=>[signature(l),byId.get(l.id)]));
   const originals=new Set(original.map(l=>l.id));
   if(start&&end){
    const deltas=original.map(l=>byId.has(l.id)?Math.round((Date.parse(byId.get(l.id).date)-Date.parse(l.date))/86400000):0),low=add(start,-Math.max(0,...deltas)),high=add(end,-Math.min(0,...deltas));
    rows=rows.filter(l=>(l.date>=low&&l.date<=high)||(db.overrides?.[l.id]?.date>=start&&db.overrides[l.id].date<=end));
   }
   rows=rows.map(l=>{
    const t=changes.get(signature(l));if(!t)return l;
    const source=sourceById.get(t.id);if(!source)return l;
    const delta=Math.round((Date.parse(t.date)-Date.parse(source.date))/86400000);
    const targetDate=add(l.date,delta);return {...l,...datedTemplate(t),id:l.id,date:targetDate,...(holidays.has(l.classId+'|'+targetDate)?{cancelled:true,baseHoliday:true}:{})};
   });
   const dates=new Map(),sourceClasses=new Set();for(const l of db.lessons){sourceClasses.add(l.classId);if(start&&end&&(l.date<start||l.date>end))continue;if(!dates.has(l.classId))dates.set(l.classId,new Set());dates.get(l.classId).add(l.date)}
   // New projects store weekly templates, not thousands of generated annual rows.
   const year=(db.meta?.academicYear||base.week).match(/\d{4}/)?.[0]||base.week.slice(0,4),schoolStart=year+'-09-01',schoolEnd=(+year+1)+'-05-31',from=start&&start>schoolStart?start:schoolStart,to=end&&end<schoolEnd?end:schoolEnd;
   const teachingDays=weekLength(db),weekDates=new Set();
   for(let d=from;d<=to;d=add(d,1))if(weekdayNumber(d)<=teachingDays)weekDates.add(d);
   for(const c of db.classes)if(!sourceClasses.has(c.id))dates.set(c.id,weekDates);
   const movedOrigins=new Map();
   if(start&&end)for(const [id,patch] of Object.entries(db.overrides||{})){
    if(!patch.date||patch.date<start||patch.date>end)continue;
    const split=id.lastIndexOf('@'),origin=id.slice(split+1);
    if(split<1||origin>=start&&origin<=end||!/^\d{4}-\d{2}-\d{2}$/.test(origin))continue;
    const template=byId.get(id.slice(0,split));
    if(!template||originals.has(template.id))continue;
    const exists=sourceClasses.has(template.classId)
     ?db.lessons.some(l=>l.classId===template.classId&&l.date===origin)
     :origin>=schoolStart&&origin<=schoolEnd&&weekdayNumber(origin)<=teachingDays;
    if(exists){
     if(!movedOrigins.has(template.id))movedOrigins.set(template.id,[]);
     movedOrigins.get(template.id).push(origin);
    }
   }
   for(const t of base.lessons.filter(l=>!originals.has(l.id)))for(const d of [...(dates.get(t.classId)||[]),...(movedOrigins.get(t.id)||[])]){
    if(day(d)!==day(t.date)||holidays.has(t.classId+'|'+d))continue;
    rows.push({...datedTemplate(t),id:t.id+'@'+d,date:d});
   }
  }else if(start&&end)rows=rows.filter(l=>(l.date>=start&&l.date<=end)||(db.overrides?.[l.id]?.date>=start&&db.overrides[l.id].date<=end));
  // Recurring templates can move or replace original lessons. Dated additions
  // keep their own coordinates, even when they have the same class and slot.
  const extras=(db.extraLessons||[]).filter(l=>!start||!end||
   (l.date>=start&&l.date<=end)||(db.overrides?.[l.id]?.date>=start&&db.overrides[l.id].date<=end));
  const copied=new Set();
  if(extras.some(row=>row.substitutedTeacherId||row.substitutionReason)){
   for(const entry of db.history||[]){
    if(!entry.label?.startsWith('Скопировано расписание '))continue;
    for(const change of entry.changes||[]){
     if(change.key==='extraLessons'&&!change.before&&change.after)copied.add(change.id);
    }
   }
  }
  rows.push(...extras.map(row=>copied.has(row.id)?datedTemplate(row):row));
  const courses=new Map((db.courses||[]).filter(c=>c.studioEdited).map(c=>[c.id,c]));
  return rows.map(l=>{const c=courses.get(l.courseId);return c?{...l,subjectId:c.subjectId,teacherId:c.teacherId,classId:c.classId,groupId:c.groupId||null,groupName:c.groupName||null}:l});
 }
 function commitBase(db,patches){
  const lessons=template(db),map=new Map(lessons.map(l=>[l.id,l]));
  for(const p of patches)map.set(p.id,{...p.after});
  db.baseSchedule={...db.baseSchedule,week:anchor(db),lessons:[...map.values()]};
 }
 function restrictions(l,db){
  if(l.cancelled||l.parked)return [];
  const t=db.teachers.find(t=>t.id===l.teacherId),out=[];
  if(t?.availability&&!t.availability[day(l.date)]?.includes(l.slot))out.push('Учитель недоступен в этот день / урок');
  if(t?.workDays?.length&&!t.workDays.includes(day(l.date)))out.push('Нерабочий день учителя');
  if(t?.allowedSlots?.length&&!t.allowedSlots.includes(l.slot))out.push('Урок вне разрешённого времени учителя');
  return out;
 }
 function suspended(l,db){
  if(!db.preferences?.studioSuspensions||l.parked||l.cancelled)return false;
  const E=root.ScheduleEngine;
  return E.absencesFor(l,db).some(a=>!E.absenceAcknowledged(l,a));
 }
 function activeWeek(l,db){if(db.basePreview||db.studioResolvedRows||l.cycleWeeks!==2)return true;const week=Math.round((Date.parse(monday(l.date))-Date.parse(db.baseSchedule?.week||anchor(db)))/604800000);return ((week%2)+2)%2===(l.cyclePhase||0)}
 function targetAllowed(l,axis,entity){return l[axis==='teachers'?'teacherId':axis==='rooms'?'roomId':'classId']===entity}
 const api={targetAllowed,suspended,activeWeek,day,add,monday,signature,anchor,template,expand,commitBase,restrictions,
  weekLength,dayLength,workDays,slotNumbers,weekdayNumber,gridBounds,bellTime,importedBell};
 root.StudioModel=api;if(typeof module!=='undefined')module.exports=api;
})(globalThis);
