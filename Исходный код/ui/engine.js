/* Pure scheduling functions shared by UI and tests. */
(function(root){
const id=x=>String(x??'');
const addDays=(d,n)=>{const t=new Date(d+'T12:00:00Z');t.setUTCDate(t.getUTCDate()+n);return t.toISOString().slice(0,10)};
function effectiveRows(db,start=null,end=null,source=null){
 const model=root.StudioModel;
 source??=model?model.expand(db,start,end):[...db.lessons,...(db.extraLessons||[])];
 const rows=source.map(l=>({...l,...db.overrides?.[l.id]})).filter(l=>
  (!start||l.date>=start)&&(!end||l.date<=end)&&(!model||model.activeWeek(l,db)));
 const discarded=new Set(db.basePreview?[]:db.discardedReserveIds||[]);
 const affectedBlocks=new Map();
 const blockKey=l=>l.blockId?JSON.stringify([l.blockId,l.date]):null;
 if(discarded.size)for(const l of rows)if(discarded.has(l.id)&&l.blockId)affectedBlocks.set(blockKey(l),0);
 if(affectedBlocks.size)for(const l of rows){
  const key=blockKey(l);
  if(affectedBlocks.has(key)&&!l.cancelled&&!discarded.has(l.id))affectedBlocks.set(key,affectedBlocks.get(key)+1);
 }
 return rows.filter(l=>!discarded.has(l.id)).map(l=>{
  const lesson=affectedBlocks.size&&affectedBlocks.get(blockKey(l))===1?{...l,blockId:null,blockOffset:0,blockLength:1}:l;
  return model?{...lesson,suspended:model.suspended(lesson,db)}:lesson;
 });
}
function effective(db){const rows=effectiveRows(db);return root.RoomAllocator?root.RoomAllocator.resolve(db,rows):rows}
function effectiveBetween(db,start,end){
 const rows=effectiveRows(db,start,end);
 return root.RoomAllocator?root.RoomAllocator.resolve({...db,baseSchedule:null,lessons:rows,extraLessons:[]},rows):rows;
}
function patchedDB(db,patches){
 const work={...db,overrides:{...db.overrides},extraLessons:[...(db.extraLessons||[])]};
 const ids=new Set([...db.lessons,...work.extraLessons].map(x=>x.id));
 const baseIds=new Set((db.baseSchedule?.lessons||[]).map(l=>l.id));
 for(const p of patches){
  if(ids.has(p.id)||baseIds.has(p.id)||baseIds.has(p.id.replace(/@\d{4}-\d{2}-\d{2}$/,'')))work.overrides[p.id]={...work.overrides[p.id],...p.after};
  else{work.extraLessons.push(p.after);ids.add(p.id)}
 }
 return work;
}
function resolvePatches(db,patches){
 if(!patches.length||!root.RoomAllocator?.hasRules(db.preferences?.roomPolicy))return patches;
 const dates=[...new Set(patches.map(p=>p.after.date))].sort();
 const next=patchedDB(db,patches);
 const rows=new Map(dates.flatMap(date=>effectiveBetween(next,date,date)).map(x=>[x.id,x]));
 return patches.map(p=>({...p,after:rows.get(p.id)||p.after}));
}
function roomOnlyChange(before,after){
 const keys=['classId','date','slot','time','teacherId','subjectId','groupName'];
 return keys.every(k=>(before[k]??null)===(after[k]??null))&&JSON.stringify(before.profileAudience||[])===JSON.stringify(after.profileAudience||[])&&!!before.cancelled===!!after.cancelled&&!!before.locked===!!after.locked&&
  (before.roomId!==after.roomId||before.roomMode!==after.roomMode);
}
function minutes(l){
 const m=(l.time||'').match(/(\d{1,2}):(\d{2})\s*[-–]\s*(\d{1,2}):(\d{2})/);
 return m?[+m[1]*60 + +m[2],+m[3]*60 + +m[4]]:[l.slot*60,l.slot*60+45];
}
// Grid coordinates are the scheduling authority; bell text is descriptive only.
function overlap(a,b){return !a.cancelled&&!b.cancelled&&!a.parked&&!b.parked&&!a.suspended&&!b.suspended&&!(a.cycleWeeks===2&&b.cycleWeeks===2&&(a.cyclePhase||0)!==(b.cyclePhase||0))&&a.date===b.date&&Number.isInteger(a.slot)&&a.slot===b.slot}

const profileKeys=['social','chemical','physical'];
const profileNames={social:'Социально-гуманитарный',chemical:'Химико-биологический',physical:'Физико-математический'};
const profileShort={social:'СГ',chemical:'ХБ',physical:'ФМ'};
function classProfiles(l,db){
 const name=db.classes.find(c=>id(c.id)===id(l.classId))?.name;
 return name==='10а'?profileKeys.slice(0,2):name==='11'?[...profileKeys]:[];
}
function audience(l,db){
 const c=db.classes.find(c=>id(c.id)===id(l.classId)),n=(l.groupName||'').toLowerCase();
 const explicit=Array.isArray(l.profileAudience)?l.profileAudience.filter(x=>classProfiles(l,db).includes(x)):[];
 if(l.profileManual&&explicit.length)return explicit;
 if(!n)return explicit.length?explicit:null;
 const compact=n.replace(/ё/g,'е').replace(/[\s._-]+/g,''),tokens=n.split(/[+,;/|]/).map(x=>x.trim().replace(/[\s._-]+/g,''));
 const named=[
  [/социальногуманитар|соцгум/,/^сг$/,'social'],
  [/химикобиолог|химбио/,/^хб$/,'chemical'],
  [/физикоматемат|физмат/,/^фм$/,'physical']
 ].filter(([long,short])=>long.test(compact)||tokens.some(x=>short.test(x))).map(x=>x[2]);
 if(named.length)return named.filter(x=>classProfiles(l,db).includes(x));
 if(explicit.length)return explicit;
 if((c?.name==='11'||c?.name==='10а')&&/базов|углуб/.test(n)){
  const s=db.subjects.find(s=>id(s.id)===id(l.subjectId))?.name.toLowerCase()||'';
  const advanced=n.includes('углуб');
  let high=null;
  if(/истор|обществ/.test(s))high='social';
  if(/хими|биолог/.test(s))high='chemical';
  if(/алгебр|геометр|вероят|математ|физик/.test(s))high='physical';
  if(high)return classProfiles(l,db).filter(x=>advanced?x===high:x!==high);
 }
 return null;
}
function profileAudience(l,db){return audience(l,db)||[]}
function profileRank(l,db){
 const profiles=classProfiles(l,db),a=profileAudience(l,db);
 return a.length?Math.min(...a.map(x=>profiles.indexOf(x)).filter(x=>x>=0)):profiles.length+1;
}
function sortProfileRows(rows,db){return [...rows].sort((a,b)=>profileRank(a,db)-profileRank(b,db)||String(a.id).localeCompare(String(b.id),'ru',{numeric:true}))}
function profileLines(rows,db,classId){
 const profiles=classProfiles({classId},db);
 const split=profiles.length&&rows.some(l=>{const a=profileAudience(l,db);return a.length>0&&a.length<profiles.length});
 if(!split)return sortProfileRows(rows,db).map(lesson=>({lesson,profile:null}));
 return profiles.flatMap(profile=>{
  const ls=rows.filter(l=>{const a=profileAudience(l,db);return !a.length||a.includes(profile)});
  return ls.length?sortProfileRows(ls,db).map(lesson=>({lesson,profile})):[{lesson:null,profile}];
 });
}
function disjoint(a,b,db){
 function groupParts(row){
  if(row.profileManual||!row.groupId)return [row];
  const members=(db.groups||[]).find(g=>g.id===row.groupId)?.memberGroupIds;
  if(!members?.length)return [row];
  return members.map(groupId=>{
   const group=db.groups.find(g=>g.id===groupId&&g.classId===row.classId);
   return group?{...row,groupId,groupName:group.name,profileAudience:null}:null;
  });
 }
 const right=groupParts(b);
 return groupParts(a).every(x=>x&&right.every(y=>y&&individualDisjoint(x,y,db)));
}
function individualDisjoint(a,b,db){
 // A profile may include several directory groups. Check the actual pupils first.
 const aa=audience(a,db),bb=audience(b,db);
 if(aa||bb)return !!(aa?.length&&bb?.length&&!aa.some(x=>bb.includes(x)));
 if(a.groupId&&a.groupId===b.groupId)return false;
 if(a.groupId&&b.groupId){const ga=(db.groups||[]).find(g=>g.id===a.groupId),gb=(db.groups||[]).find(g=>g.id===b.groupId);if(ga&&gb&&ga.classId===gb.classId&&ga.subjectId===gb.subjectId)return true;}
 function ordinal(n){if(/первая|первой/i.test(n))return '1';if(/вторая|второй/i.test(n))return '2';return n.match(/(?:^|\D)([12])(?:\D|$)/)?.[1]}
 const ga=ordinal(a.groupName||''),gb=ordinal(b.groupName||'');
 return !!(ga&&gb&&ga!==gb);
}
function absenceMatches(a,l){
 const start=a.startDate||a.date,end=a.endDate||start;
 const target=a.classId?l.classId===a.classId:a.teacherId&&l.teacherId===a.teacherId;
 return !!target&&!l.parked&&start<=l.date&&end>=l.date&&l.slot>=(a.startSlot||1)&&l.slot<=(a.endSlot||20);
}
function absencesFor(l,db){return (db.absences||[]).filter(a=>absenceMatches(a,l))}
function classAbsenceFor(l,db){return (db.absences||[]).findLast(a=>a.classId&&absenceMatches(a,l))}
function absenceFor(l,db){return classAbsenceFor(l,db)||(db.absences||[]).findLast(a=>a.teacherId&&absenceMatches(a,l))}
function absenceAcknowledged(l,a){return !!a.id&&(l.absenceReturnFor===a.id||l.absenceReturnIds?.includes(a.id))}
function absenceNotice(a){return a.classId?'Класс отмечен отсутствующим':'Учитель отмечен отсутствующим'}
function sameTeachingBlock(a,b,db){return !!(a.teacherId&&a.teacherId===b.teacherId&&a.classId===b.classId&&a.subjectId===b.subjectId&&disjoint(a,b,db))}
function pairIssues(a,b,db){
 if(a.id===b.id||a.cancelled||b.cancelled||!overlap(a,b))return [];
 const r=[],sharedBlock=sameTeachingBlock(a,b,db);
 if(a.teacherId&&a.teacherId===b.teacherId&&!sharedBlock)r.push('Учитель занят одновременно');
 if(a.roomId&&a.roomId===b.roomId&&!sharedBlock&&!root.RoomAllocator?.explicitlyShared(a,b))r.push('Кабинет занят одновременно');
 if(a.classId===b.classId&&!disjoint(a,b,db))r.push('Пересечение класса / состава подгрупп');
 return r;
}
function conflicts(db,rows=effective(db)){
 const out=[],days={};
 for(const x of rows.filter(x=>!x.cancelled&&!x.parked&&!x.suspended)){
  (days[x.date+'|'+x.slot]??=[]).push(x);
  if(!x.teacherId)out.push({lessonIds:[x.id],date:x.date,kind:'Не назначен учитель'});
  if(root.RoomAllocator?.needsRoom(db,x)&&x.roomMode==='auto'&&!x.roomId)out.push({lessonIds:[x.id],date:x.date,kind:'Нет свободного кабинета'});
  for(const kind of root.StudioModel?.restrictions(x,db)||[])out.push({lessonIds:[x.id],date:x.date,kind});
  const absence=absenceFor(x,db);
  if(absence)out.push({lessonIds:[x.id],date:x.date,kind:absence.classId?absenceNotice(absence):'Назначен отсутствующий учитель'});
 }
 for(const ls of Object.values(days))for(let i=0;i<ls.length;i++)for(let j=i+1;j<ls.length;j++){
  for(const kind of pairIssues(ls[i],ls[j],db))out.push({lessonIds:[ls[i].id,ls[j].id],date:ls[i].date,kind});
 }
 return out;
}
function changeIssues(candidate,db,rows=effective(db),ignore=[]){
 const issues=root.StudioModel?root.StudioModel.restrictions(candidate,db):[];
 if(!candidate.cancelled&&!candidate.parked){
  const absence=absenceFor(candidate,db);
  if(absence)issues.push(absenceNotice(absence));
  if(root.RoomAllocator?.needsRoom(db,candidate)&&candidate.roomMode==='auto'&&!candidate.roomId)issues.push('Нет свободного кабинета: выберите другой слот или добавьте кабинет');
  for(const other of rows)if(other.id!==candidate.id&&!other.suspended&&!ignore.includes(other.id))issues.push(...pairIssues(candidate,other,db));
  const cal=(db.calendar||[]).find(x=>x.classId===candidate.classId&&x.date===candidate.date);
  if(cal?.isHoliday)issues.push('В календаре ВШ этот день отмечен неучебным');
 }
 return [...new Set(issues)];
}
function subjectIdentity(name){
 return String(name||'').toLowerCase().replace(/ё/g,'е').replace(/\s*\((?:базовый|углубленный)(?: уровень)?\)\s*/g,' ').replace(/\s+/g,' ').trim();
}
function subjectFamily(name){
 const n=subjectIdentity(name);
 if(/^(математика|алгебра(?: и начала (?:математического )?анализа)?|геометрия|вероятность и статистика)$/.test(n))return 'math';
 if(/^(история(?: россии| всеобщая| россии\. всеобщая история)?|всеобщая история|обществознание|актуальные вопросы (?:истории|(?:изучения )?обществознания)|подготовка к огэ по обществознанию)$/.test(n))return 'history-social';
 return null;
}
function teachingAssignments(db){
 return db.baseSchedule||db.courses?.length
  ?(db.courses||[]).filter(c=>!c.cancelled&&(c.weeklyHours==null||Number(c.weeklyHours)>0))
  :[...(db.teacherSubjects||[]),...db.lessons.filter(l=>!l.cancelled)];
}
function replacementLesson(lesson,teacherId,db,method="manual"){
 const original=lesson.substitutedTeacherId||lesson.teacherId;
 return {...lesson,teacherId,substitutedTeacherId:original,replacementTeacherId:teacherId,replacementMethod:method,roomMode:'auto',roomShares:[],
  cancelled:false,cancelReason:null,absenceId:null,parked:false,parkingArea:null,reserveCategory:null,suspended:false,
  substitutionReason:absenceFor({...lesson,parked:false},db)?.reason||lesson.substitutionReason||'Замена вручную'};
}
function replacementOriginal(lesson,source){
 if(lesson.replacementTeacherId&&lesson.replacementTeacherId!==lesson.teacherId)return null;
 return lesson.substitutedTeacherId||(lesson.substitutionReason&&source?.teacherId)||null;
}
function activeReplacement(lesson,original){
 return !!(original&&lesson.teacherId&&lesson.teacherId!==original&&!lesson.cancelled&&!lesson.parked&&!lesson.suspended);
}
function replacementPeriod(date,scope){
 if(scope==='all')return {start:null,end:null};
 if(scope==='week'){
  const start=root.StudioModel.monday(date);
  return {start,end:addDays(start,6)};
 }
 if(scope==='month'){
  const start=date.slice(0,7)+'-01',last=new Date(start+'T12:00:00Z');
  last.setUTCMonth(last.getUTCMonth()+1,0);
  return {start,end:last.toISOString().slice(0,10)};
 }
 return {start:date,end:date};
}
function replacementRows(db,start,end){
 const source=root.StudioModel.expand(db,start,end);
 const originals=new Map(source.map(l=>[l.id,l]));
 return effectiveRows(db,start,end,source).flatMap(lesson=>{
  const original=replacementOriginal(lesson,originals.get(lesson.id));
  return activeReplacement(lesson,original)&&!classAbsenceFor(lesson,db)?[{lesson,original}]:[];
 });
}
function replacementAvailability(lesson,db,rows){
 const restrictions=root.StudioModel?.restrictions(lesson,db)||[];
 const absences=absencesFor(lesson,db).filter(a=>a.teacherId===lesson.teacherId);
 const occupied=rows.filter(row=>{
  if(!pairIssues(lesson,row,db).includes('Учитель занят одновременно'))return false;
  const absence=classAbsenceFor(row,db);
  return !absence||absenceAcknowledged(row,absence);
 });
 return {restrictions,absences,occupied};
}
function candidates(lesson,db,rows=effectiveRows(db,lesson.date,lesson.date)){
 if(classAbsenceFor({...lesson,parked:false},db))return [];
 const names=new Map(db.subjects.map(s=>[id(s.id),s.name]));
 const target=subjectIdentity(names.get(id(lesson.subjectId))),family=subjectFamily(target);
 const qualifications=new Map();
 const legacyLinks=db.baseSchedule||db.courses?.length?[]:db.teacherSubjects||[];
 for(const x of teachingAssignments(db)){
  if(!x.teacherId||!x.subjectId)continue;
  const key=id(x.teacherId);if(!qualifications.has(key))qualifications.set(key,new Set());
  qualifications.get(key).add(id(x.subjectId));
 }
 return db.teachers.filter(t=>!t.hasMaternityVacation&&id(t.id)!==id(lesson.teacherId)).map(t=>{
  const taught=[...(qualifications.get(id(t.id))||[])];
  const exact=taught.filter(s=>s===id(lesson.subjectId)||(target&&subjectIdentity(names.get(s))===target));
  const relatedSubjects=taught.filter(s=>family&&subjectFamily(names.get(s))===family);
  if(!exact.length&&!relatedSubjects.length)return null;
  const l=replacementLesson(lesson,t.id,db);
  const availability=replacementAvailability(l,db,rows);
  const busy=Object.values(availability).some(reasons=>reasons.length>0);
  const subject=!!exact.length,related=!subject&&!!relatedSubjects.length;
  const matchingSubjects=[...new Set((subject?exact:relatedSubjects).map(s=>names.get(s)).filter(Boolean))];
  const explicit=legacyLinks.some(x=>id(x.teacherId)===id(t.id)&&(subject?exact:relatedSubjects).includes(id(x.subjectId)));
  return {teacher:t,busy,availability,subject,related,matchingSubjects,qualification:subject?'Преподаёт этот предмет':'Смежный: '+matchingSubjects.join(', '),score:(subject?100:0)+(explicit?5:0)};
 }).filter(Boolean).sort((a,b)=>Number(a.busy)-Number(b.busy)||b.score-a.score||a.teacher.name.localeCompare(b.teacher.name,'ru'));
}
function directReplacementPatches(db,patches){
 const replacementIds=new Set(patches.map(p=>p.id));
 const allocator=root.RoomAllocator;
 const result=new Map();
 for(const date of new Set(patches.map(p=>p.after.date))){
  const existing=effectiveBetween(db,date,date).filter(l=>!replacementIds.has(l.id));
  const additions=patches.filter(p=>p.after.date===date).map(p=>p.after);
  const timetable=[...existing,...additions];
  const incoming=additions.map(lesson=>{
   const availability=replacementAvailability(lesson,db,timetable);
   const classOverlap=timetable.some(other=>pairIssues(lesson,other,db).includes('Пересечение класса / состава подгрупп'));
   if(!classOverlap&&!Object.values(availability).some(reasons=>reasons.length))return lesson;
   return {...lesson,placementForced:true,blockId:null,blockOffset:0,blockLength:1,
    absenceReturnFor:null,absenceReturnIds:availability.absences.map(a=>a.id)};
  });
  const rows=[...existing.map(l=>({...l,roomMode:'manual'})),...incoming];
  const allocated=allocator?.resolve({...db,overrides:{}},rows)||rows;
  const byId=new Map(allocated.map(l=>[l.id,l]));
  const booked=[...existing];
  for(const lesson of incoming){
   const planned=byId.get(lesson.id)||lesson;
   const conflict=booked.some(other=>pairIssues(planned,other,db).includes('Кабинет занят одновременно'));
   const roomId=conflict||allocator?.roomRestriction(db,planned,planned.roomId)?null:planned.roomId||null;
   const after={...lesson,roomId,roomMode:'manual',roomHint:null,
    roomDisplaced:!roomId&&(!!lesson.roomId||!!allocator?.needsRoom(db,lesson))};
   result.set(lesson.id,after);
   booked.push(after);
  }
 }
 return patches.map(p=>({...p,after:result.get(p.id)}));
}
function directReplacementIssue(issue,patches,db){
 return patches.some(({id,after})=>issue.lessonIds.includes(id)&&(
  issue.kind==='Учитель занят одновременно'||issue.kind==='Назначен отсутствующий учитель'||
  issue.kind==='Пересечение класса / состава подгрупп'||
  (root.StudioModel?.restrictions(after,db)||[]).includes(issue.kind)
 ));
}
function slotInfo(db,classId,date,slot,dayRows=effectiveRows(db,date,date)){
 const bell=root.StudioModel?.bellTime(db,slot);
 if(bell)return {time:bell,callId:null};
 const same=dayRows.find(x=>x.classId===classId&&x.date===date&&x.slot===slot)||db.lessons.find(x=>x.classId===classId&&x.slot===slot);
 return {time:same?.time||root.StudioModel?.importedBell(db,slot)||'',callId:same?.callId||null};
}
function rebuild(db,date,classIds){
 const rows=effective(db).map(x=>({...x})),proposals=[];
 for(const c of classIds){
  const classRows=rows.filter(x=>x.classId===c&&x.date===date&&!x.cancelled&&!x.parked);
  const slots=[...new Set(classRows.map(x=>x.slot))].sort((a,b)=>a-b);
  for(const old of slots){
   const block=classRows.filter(x=>x.slot===old);
   if(block.some(x=>x.locked||absenceFor(x,db)))continue;
   // Keep subgroup blocks together; never merge or reorder teaching audiences.
   const previous=classRows.filter(x=>x.slot<old).map(x=>x.slot);
   const earliest=previous.length?Math.max(...previous)+1:1;
   for(let target=earliest;target<old;target++){
    if(classRows.some(x=>x.slot===target))continue;
    const proposed=block.map(x=>({...x,slot:target,...slotInfo(db,c,date,target)}));
    if(proposed.some(x=>changeIssues(x,db,rows,block.map(b=>b.id)).length))continue;
    if(proposed.some((x,i)=>proposed.slice(i+1).some(y=>pairIssues(x,y,db).length)))continue;
    block.forEach((x,i)=>{proposals.push({id:x.id,before:{...x},after:proposed[i]});Object.assign(x,proposed[i]);});
    break;
   }
  }
 }
 return proposals;
}
function generateBase(db,template,options={}){
 const ids=new Set(options.classIds||db.classes.map(c=>c.id)),limit=root.StudioModel?.dayLength(db)||9,maxSlot=Math.max(1,Math.min(limit,+options.maxSlot||limit)),strategy=options.strategy||'balanced';
 const rows=template.map(l=>({...l})),placed=rows.filter(l=>!l.cancelled&&!l.parked),parked=rows.filter(l=>!l.cancelled&&l.parked&&ids.has(l.classId)),groups=[],seen=new Set(),unresolved=[];
 const baseDate=rows.map(l=>l.date).sort()[0]||new Date().toISOString().slice(0,10),baseMonday=addDays(baseDate,-((new Date(baseDate+'T12:00:00Z').getUTCDay()+6)%7)),dates=Array.from({length:root.StudioModel?.weekLength(db)||5},(_,i)=>addDays(baseMonday,i));
 for(const lesson of parked){if(seen.has(lesson.id))continue;const block=lesson.blockId?parked.filter(l=>l.blockId===lesson.blockId):[lesson];block.forEach(l=>seen.add(l.id));groups.push(block.sort((a,b)=>(a.blockOffset||0)-(b.blockOffset||0)))}
 const teacher=id=>db.teachers.find(t=>t.id===id),allowed=l=>{const t=teacher(l.teacherId),day=new Date(l.date+'T12:00:00Z').getUTCDay();return (!t?.workDays?.length||t.workDays.includes(day))&&(!t?.allowedSlots?.length||t.allowedSlots.includes(l.slot))&&(!t?.availability||t.availability[day]?.includes(l.slot))};
 const gapCount=(key,id,date,list)=>{const slots=[...new Set(list.filter(l=>!l.cancelled&&!l.parked&&l[key]===id&&l.date===date).map(l=>l.slot))].sort((a,b)=>a-b);return slots.length?slots.at(-1)-slots[0]+1-slots.length:0};
 const score=(trial,list)=>{
  const first=trial[0],classGaps=gapCount('classId',first.classId,first.date,list),teacherIds=[...new Set(trial.map(l=>l.teacherId).filter(Boolean))],teacherGaps=teacherIds.reduce((n,id)=>n+gapCount('teacherId',id,first.date,list),0),same=list.filter(l=>l.classId===first.classId&&l.date===first.date&&l.subjectId===first.subjectId).length,late=Math.max(...trial.map(l=>l.slot));
  if(strategy==='compact')return classGaps*80+teacherGaps*15+late*5+same*8;
  if(strategy==='teachers')return teacherGaps*90+classGaps*25+late*3+same*8;
  return classGaps*55+teacherGaps*45+late*4+same*8;
 };
 groups.sort((a,b)=>{const ta=teacher(a[0].teacherId),tb=teacher(b[0].teacherId),ca=(ta?.allowedSlots?.length||maxSlot)*(ta?.workDays?.length||dates.length),cb=(tb?.allowedSlots?.length||maxSlot)*(tb?.workDays?.length||dates.length);return ca-cb||b.length-a.length});
 const patches=[];
 for(const block of groups){let best=null;
  for(const d of dates)for(let slot=1;slot+block.length-1<=maxSlot;slot++){
   const trial=block.map((l,i)=>({...l,date:d,slot:slot+i,parked:false,parkingArea:null,roomId:l.roomMode==='manual'?l.roomId:null,...slotInfo(db,l.classId,d,slot+i)}));
   if(trial.some(l=>!allowed(l)))continue;
   const issues=trial.flatMap((l,i)=>[...placed,...trial.slice(i+1)].flatMap(x=>pairIssues(l,x,db)));
   if(issues.length&&(strategy!=='emergency'||issues.some(x=>x!=='Учитель занят одновременно')))continue;
   const list=[...placed,...trial];
   if(trial.some(l=>exceedsDailyLimit(teacher(l.teacherId),d,list)))continue;
   const value=score(trial,list)+issues.length*2500;if(!best||value<best.value)best={trial,value};
  }
  if(!best){unresolved.push({...block[0],reason:'Нет места без пересечения и нарушения ограничений'});continue}
  block.forEach((l,i)=>{const after=best.trial[i];patches.push({id:l.id,before:{...l},after,reason:'Расстановка основного расписания'});placed.push(after)});
 }
 const total=placed.reduce((n,l)=>n+gapCount('classId',l.classId,l.date,placed)+gapCount('teacherId',l.teacherId,l.date,placed),0);
 return {patches,unresolved,score:total,strategy};
}
function validate(db){
 for(const k of ['classes','teachers','subjects','lessons','rooms'])if(!Array.isArray(db[k]))throw Error('В файле отсутствует массив '+k);
 if(db.meta?.schemaVersion!=='1.0')throw Error('Поддерживается схема 1.0');
 if(db.discardedReserveIds!=null&&(!Array.isArray(db.discardedReserveIds)||db.discardedReserveIds.some(id=>typeof id!=='string'||!id.trim())))throw Error('Неверный список удалённых карточек резерва');
 for(const k of ['classes','teachers','subjects','lessons','rooms']){
  const ids=new Set();for(const r of db[k]){if(typeof r.id!=='string'||!r.id||ids.has(r.id))throw Error('Некорректные или повторяющиеся ID в '+k);ids.add(r.id)}
 }
 const cls=new Set(db.classes.map(x=>x.id)),subs=new Set(db.subjects.map(x=>x.id));
 for(const l of db.lessons)if(!/^\d{4}-\d{2}-\d{2}$/.test(l.date)||!Number.isInteger(l.slot)||l.slot<1||l.slot>20||!cls.has(l.classId)||!subs.has(l.subjectId))throw Error('Некорректная запись урока '+l.id);
 return true;
}
function newIssues(db,patches,rowsOn=date=>effectiveBetween(db,date,date)){
 if(!patches.length)return [];
 const dates=new Set(patches.flatMap(p=>[p.before.date,p.after.date]));
 const next=patchedDB(db,patches);
 const original=[...dates].flatMap(rowsOn);
 const after=[...dates].flatMap(date=>effectiveBetween(next,date,date));
 const key=i=>i.kind+'|'+i.lessonIds.slice().sort().join('|');
 const existing=new Set(conflicts(db,original).map(key));
 const errors=conflicts(db,after).filter(x=>!existing.has(key(x)));
 for(const p of patches)if(!p.after.cancelled&&!p.after.parked){
  const absence=classAbsenceFor(p.after,db);
  if(absence&&!absenceAcknowledged(p.after,absence)&&!absenceMatches(absence,p.before)&&!errors.some(x=>x.kind===absenceNotice(absence)&&x.lessonIds.includes(p.id)))errors.push({kind:absenceNotice(absence),lessonIds:[p.id]});
  if((db.calendar||[]).some(c=>c.classId===p.after.classId&&c.date===p.after.date&&c.isHoliday))errors.push({kind:'Неучебный день',lessonIds:[p.id]});
 }
 return errors;
}
function transfer(db,lessonId,targetDate,targetSlot){
 const rows=effective(db),l=rows.find(x=>x.id===lessonId);
 if(!l||l.locked||l.cancelled)throw Error('Закрепленное или отмененное занятие нельзя переносить');
 const from=rows.filter(x=>!x.cancelled&&!x.parked&&x.classId===l.classId&&x.date===l.date&&x.slot===l.slot);
 const to=rows.filter(x=>!x.cancelled&&!x.parked&&x.classId===l.classId&&x.date===targetDate&&x.slot===targetSlot);
 if([...from,...to].some(x=>x.locked))throw Error('В одном из блоков есть закрепленный урок');
 const changes=[...from.map(x=>({id:x.id,before:x,after:{...x,date:targetDate,slot:targetSlot,...slotInfo(db,x.classId,targetDate,targetSlot)}})),...to.map(x=>({id:x.id,before:x,after:{...x,date:l.date,slot:l.slot,...slotInfo(db,x.classId,l.date,l.slot)}}))];
 if(newIssues(db,changes).length)throw Error('Перенос создаст новое пересечение. Выберите свободный слот или другого учителя.');
 return resolvePatches(db,changes);
}
function exceedsDailyLimit(teacher,day,rows){
 const limit=teacher?.maxDailyLessons;
 if(!Number.isInteger(limit)||limit<1)return false;
 return new Set(rows.filter(l=>l.teacherId===teacher.id&&l.date===day&&!l.cancelled&&!l.parked&&!l.suspended).map(l=>l.slot)).size>limit;
}
function classWindows(rows){
 const slots=new Set(rows.filter(l=>!l.suspended).map(l=>l.slot));
 if(!slots.size)return [];
 const windows=[],last=Math.max(...slots);
 for(let slot=Math.min(...slots);slot<last;slot++)if(!slots.has(slot))windows.push(slot);
 return windows;
}
function linkedClassBlock(rows,slot){
 const slots=new Set([slot]),blocks=new Set(),members=new Set();
 let changed=true;
 while(changed){
  changed=false;
  for(const row of rows){
   if(members.has(row)||!slots.has(row.slot)&&!blocks.has(row.blockId))continue;
   members.add(row);slots.add(row.slot);
   if(row.blockId)blocks.add(row.blockId);
   changed=true;
  }
 }
 return [...members];
}
function optimize(db,date,options={}){
 const work={...db,overrides:structuredClone(db.overrides||{})},changes=new Map(),unresolved=[];
 const ids=options.classIds||db.classes.map(c=>c.id);
 const teachers=new Map(db.teachers.map(t=>[t.id,t]));
 const weekday=(new Date(date+'T12:00:00Z').getUTCDay()+6)%7;
 const weekEnd=options.pullForward?addDays(date,Math.max(0,(root.StudioModel?.weekLength(db)||5)-1-weekday)):date;
 const template=root.StudioModel?.expand(db,date,weekEnd)||db.lessons;
 const originals=new Map(template.map(l=>[l.id,l]));
 const extras=new Set((db.extraLessons||[]).map(l=>l.id));
 const dayCache=new Map();
 function rowsOn(day){
  if(!dayCache.has(day))dayCache.set(day,effectiveBetween(work,day,day));
  return dayCache.get(day);
 }
 const classRows=(day,classId)=>rowsOn(day).filter(l=>l.classId===classId&&!l.cancelled&&!l.parked);
 function safe(patches){
  const changed=new Set(patches.map(p=>p.id));
  const proposed=patches.map(p=>p.after);
  const projected=[...rowsOn(date).filter(l=>!changed.has(l.id)&&!l.cancelled&&!l.parked),...proposed];
  for(const lesson of proposed){
   const teacher=teachers.get(lesson.teacherId);
   if(!teacher||teacher.hasMaternityVacation||absenceFor(lesson,work)||root.StudioModel?.restrictions(lesson,work).length)return false;
   if(lesson.date!==date||lesson.suspended)return false;
   if(projected.some(other=>{
    if(other.id===lesson.id||other.date!==lesson.date||other.slot!==lesson.slot)return false;
    if(other.classId===lesson.classId&&!disjoint(lesson,other,work))return true;
    return !other.suspended&&other.teacherId===lesson.teacherId;
   }))return false;
   if(exceedsDailyLimit(teacher,lesson.date,projected))return false;
  }
  return !newIssues(work,patches,rowsOn).length;
 }
 function manuallyPlaced(lesson){
  const original=originals.get(lesson.id);
  return extras.has(lesson.id)||lesson.placementForced||replacementOriginal(lesson,original)||
   original&&['date','slot','teacherId','subjectId','classId','groupId','groupName'].some(k=>(original[k]??null)!==(lesson[k]??null))||
   lesson.profileManual&&JSON.stringify(lesson.profileAudience)!==JSON.stringify(original?.profileAudience);
 }
 function movable(lesson){
  return !lesson.locked&&!lesson.suspended&&!absenceFor(lesson,work)&&(changes.has(lesson.id)||!manuallyPlaced(lesson));
 }
 function moveBlock(block,target,oldStart){
  return block.map(before=>{
   const slot=target+before.slot-oldStart;
   return {id:before.id,before,after:{...before,date,slot,...slotInfo(work,before.classId,date,slot,rowsOn(date))}};
  });
 }
 function put(before,after,reason){
  const prev=changes.get(before.id);changes.set(before.id,{id:before.id,before:prev?.before||before,after,reason:prev?prev.reason+'; '+reason:reason});
  work.overrides[before.id]={...work.overrides[before.id],...after};
  dayCache.delete(before.date);
  dayCache.delete(after.date);
 }
 const original=effectiveRows(work,date,date,template);
 const affected=original.filter(l=>ids.includes(l.classId)&&!l.cancelled&&!l.parked&&
  !classAbsenceFor(l,work)&&absencesFor(l,work).some(a=>!absenceAcknowledged(l,a)));
 // Start with the most constrained lessons. Count actual free periods and
 // available daily capacity, including the classes outside the current filter.
 const choices=new Map(affected.map(l=>[l.id,candidates(l,work,original).filter(c=>
  !c.busy&&(c.subject||options.allowRelated!==false)&&
  !exceedsDailyLimit(c.teacher,date,[...original,replacementLesson(l,c.teacher.id,work)]))]));
 affected.sort((a,b)=>choices.get(a.id).length-choices.get(b.id).length);
 const replace=(l,c)=>({id:l.id,before:l,after:replacementLesson(l,c.teacher.id,work,"automatic")});
 function replacements(l){
  for(const candidate of choices.get(l.id)){
   const patch=replace(l,candidate);
   if(safe([patch]))return [patch];
  }
  // An earlier automatic choice can occupy the last place for this lesson.
  // Try to free that period or the last hour of a daily quota, as one change.
  for(const candidate of choices.get(l.id)){
   const patch=replace(l,candidate);
   for(const assigned of changes.values()){
    if(assigned.after.cancelled||assigned.after.teacherId!==candidate.teacher.id||
     assigned.after.slot!==l.slot&&!candidate.teacher.maxDailyLessons)continue;
    for(const alternative of choices.get(assigned.id)){
     if(alternative.teacher.id===candidate.teacher.id)continue;
     const pair=[replace(assigned.before,alternative),patch];
     if(safe(pair))return pair;
    }
   }
  }
  return null;
 }
 for(const l of affected){
  if(l.locked||manuallyPlaced(l)){
   unresolved.push({...l,reason:l.locked?'Закреплённый урок требует ручного решения':'Урок изменён вручную. Проверьте отсутствие учителя.'});continue;
  }
  const planned=replacements(l);
  if(planned)for(const p of resolvePatches(work,planned))put(p.before,p.after,'Замена учителя');
  else if(options.cancelUnresolved)put(l,{...l,cancelled:true,cancelReason:'Нет доступной замены: '+(absenceFor(l,work)?.reason||'отсутствие')},'Отмена без замены');
  else unresolved.push({...l,reason:'Нет подходящего свободного преподавателя'});
 }
 function compactMove(classId){
  const rows=classRows(date,classId),active=rows.filter(l=>!l.suspended);
  if(!active.length)return null;
  const last=Math.max(...active.map(l=>l.slot)),windows=classWindows(active).length;
  if(!windows&&active.some(l=>l.slot===1))return null;
  const external=rowsOn(date).filter(l=>l.classId!==classId&&!l.suspended&&!l.cancelled&&!l.parked);
  const blocks=[],seen=new Set();
  for(const row of rows){
   if(seen.has(row.id))continue;
   const block=linkedClassBlock(rows,row.slot);
   block.forEach(l=>seen.add(l.id));
   const start=Math.min(...block.map(l=>l.slot)),end=Math.max(...block.map(l=>l.slot));
   const choices=[{shift:0,patch:[]}];
   // Keep an entire pair or parallel set of groups together. A short shift
   // later is allowed only as part of a plan that finishes the day earlier.
   if(block.every(movable))for(let dest=1;dest+end-start<=last;dest++){
    if(dest===start)continue;
    const patch=moveBlock(block,dest,start);
    if(patch.some(({after:l})=>absenceFor(l,work)||root.StudioModel?.restrictions(l,work).length||
     external.some(o=>o.slot===l.slot&&o.teacherId===l.teacherId)))continue;
    choices.push({shift:dest-start,patch});
   }
   blocks.push({slots:[...new Set(block.map(l=>l.slot))],active:[...new Set(block.filter(l=>!l.suspended).map(l=>l.slot))],choices});
  }
  blocks.sort((a,b)=>a.choices.length-b.choices.length||b.slots.length-a.slots.length);
  // Bounded search over complete class layouts. Validate the best few against
  // the actual room allocator, daily limits and all classes before committing.
  const occupied=new Set(),plans=[],pending=[];
  let budget=5000;
  const better=(a,b)=>a.gaps-b.gaps||a.end-b.end||a.patch.length-b.patch.length||a.distance-b.distance;
  function visit(index,first,end,count,distance,later){
   if(--budget<0)return;
   if(index===blocks.length){
    const gaps=end-first+1-count;
    if(!pending.length||gaps>windows||end===last&&(later||gaps===windows))return;
    const plan={gaps,end,patch:pending.slice(),distance};
    if(plans.length===12&&better(plan,plans.at(-1))>=0)return;
    plans.push(plan);plans.sort(better);
    if(plans.length>12)plans.pop();
    return;
   }
   const block=blocks[index];
   for(const {shift,patch} of block.choices){
    if(budget<0)return;
    if(block.slots.some(s=>occupied.has(s+shift)))continue;
    block.slots.forEach(s=>occupied.add(s+shift));
    pending.push(...patch);
    const slots=block.active.map(s=>s+shift);
    visit(index+1,Math.min(first,...slots),Math.max(end,...slots),count+slots.length,distance+Math.abs(shift),later||shift>0);
    pending.length-=patch.length;
    block.slots.forEach(s=>occupied.delete(s+shift));
   }
  }
  visit(0,Infinity,0,0,0,false);
  return plans.find(plan=>safe(plan.patch))?.patch;
 }
 function compactClasses(){
  if(options.compact===false)return;
  // A move in another class can release a teacher needed by an earlier class.
  for(let pass=0;pass<3;pass++){
   let improved=false;
   for(const classId of ids){
    const patch=compactMove(classId);
    if(!patch)continue;
    improved=true;
    for(const p of patch)put(p.before,p.after,'Уплотнение расписания');
   }
   if(!improved)break;
  }
 }
 compactClasses();
 if(options.pullForward){
  for(const cid of ids){
   const current=classRows(date,cid).filter(l=>!l.suspended);
   if(!current.length)continue;
   const max=Math.max(...current.map(x=>x.slot)),first=Math.min(...current.map(x=>x.slot));
   const targets=[...classWindows(current),...Array.from({length:first-1},(_,i)=>first-1-i)];
   for(const target of targets){
    if(classRows(date,cid).some(x=>x.slot===target))continue;
    for(let sourceDay=addDays(date,1);sourceDay<=weekEnd;sourceDay=addDays(sourceDay,1)){
     const rows=classRows(sourceDay,cid),last=Math.max(0,...rows.map(x=>x.slot));
     const block=linkedClassBlock(rows,last);
     if(!block.length||block.some(l=>!movable(l)))continue;
     const start=Math.min(...block.map(l=>l.slot));
     if(target+last-start>=max||rows.some(l=>l.slot>=start&&!block.includes(l)))continue;
     const patch=moveBlock(block,target,start);
     if(patch.some(p=>classRows(date,cid).some(l=>l.slot===p.after.slot)))continue;
     const existing=classRows(date,cid);
     if(classWindows([...existing,...patch.map(p=>p.after)]).length>classWindows(existing).length||!safe(patch))continue;
     patch.forEach(p=>put(p.before,p.after,'Перенос с '+p.before.date+' в свободное окно'));break;
    }
   }
  }
 }
 if(options.pullForward)compactClasses();
 const patches=resolvePatches(db,[...changes.values()].filter(({before,after})=>
  before.date!==after.date||before.slot!==after.slot||before.teacherId!==after.teacherId||!!before.cancelled!==!!after.cancelled));
 const gaps=ids.map(classId=>({classId,slots:classWindows(classRows(date,classId))})).filter(row=>row.slots.length);
 return {patches,unresolved,gaps,errors:newIssues(db,patches)};
}
const api={id,addDays,effectiveRows,effective,effectiveBetween,minutes,overlap,disjoint,sameTeachingBlock,absenceFor,absencesFor,classAbsenceFor,absenceMatches,absenceAcknowledged,absenceNotice,pairIssues,conflicts,changeIssues,candidates,teachingAssignments,replacementLesson,replacementOriginal,activeReplacement,replacementPeriod,replacementRows,directReplacementPatches,directReplacementIssue,subjectFamily,slotInfo,rebuild,generateBase,validate,newIssues,transfer,optimize,patchedDB,resolvePatches,roomOnlyChange,profileKeys,profileNames,profileShort,classProfiles,profileAudience,profileRank,sortProfileRows,profileLines};
root.ScheduleEngine=api;
if(typeof module!=='undefined')module.exports=api;
})(globalThis);
