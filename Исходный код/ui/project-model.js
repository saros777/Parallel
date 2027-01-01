/* Project documents, workload and spreadsheet changes. No DOM or file access. */
(function(root){
 const SM=root.StudioModel||(typeof require!=='undefined'?require('./studio-model.js'):null);
 const engine=()=>root.ScheduleEngine||require('./engine.js');
 const clone=x=>structuredClone(x),equal=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
 const fields=['classes','teachers','subjects','rooms','groups','courses','teacherSubjects','extraLessons','absences'];
 const uid=prefix=>prefix+'-'+crypto.randomUUID();
 const names={classes:'Классы',teachers:'Учителя',subjects:'Предметы',rooms:'Кабинеты',groups:'Подгруппы',courses:'Нагрузка учителей',base:'Основное расписание',dated:'Расписание по датам'};
 const short=name=>{const p=String(name||'').trim().split(/\s+/);return p[0]+p.slice(1,3).map((s,i)=>(i?'':' ')+s[0]+'.').join('')};
 const norm=s=>String(s??'').trim().toLowerCase().replace(/ё/g,'е').replace(/[\s._()\/\-]+/g,'');
 const by=(rows,value)=>rows.find(x=>x.id===value)||rows.find(x=>norm(x.name)===norm(value))||rows.find(x=>x.shortName&&norm(x.shortName)===norm(value));
 function slots(value,max=20){
  const out=new Set();for(const piece of String(value||'').replace(/[–—]/g,'-').split(/[,;\s]+/).filter(Boolean)){
   const m=piece.match(/^(\d+)(?:-(\d+))?$/);if(!m)throw Error('Номера уроков: используйте 1, 3 или 3-5');
   const a=+m[1],b=+(m[2]||m[1]);if(a<1||b<a||b>max)throw Error('Номера уроков от 1 до '+max);for(let n=a;n<=b;n++)out.add(n);
  }return [...out].sort((a,b)=>a-b);
 }
 const dayNames=['Вс','Пн','Вт','Ср','Чт','Пт','Сб'];
 function weekday(value){const s=norm(value);const full=['воскресенье','понедельник','вторник','среда','четверг','пятница','суббота'];const en=['sun','mon','tue','wed','thu','fri','sat'];const n=dayNames.findIndex((x,i)=>norm(x)===s||norm(full[i])===s||en[i]===s);if(n>=0)return n;if(/^\d$/.test(s)&&+s<=6)return +s;throw Error('Неизвестный день недели: '+value)}
 function workDays(value){return String(value||'Пн, Вт, Ср, Чт, Пт').split(/[,;\s]+/).filter(Boolean).map(weekday)}
 function availability(value){if(!value)return null;const out={};for(const item of String(value).split(';').filter(Boolean)){const [day,...rest]=item.split(':');out[weekday(day)]=slots(rest.join(':'))}return out}
 function courseCount(c){return c.weeklyCount??(+c.weeklyHours||0)/(c.length||1)}
 function syncTeachingAssignments(db){
  const links=new Map();
  for(const {teacherId,subjectId} of engine().teachingAssignments(db)){
   if(teacherId&&subjectId)links.set(JSON.stringify([teacherId,subjectId]),{teacherId,subjectId});
  }
  db.teacherSubjects=[...links.values()];
 }
 const baseId=id=>id.replace(/@\d{4}-\d{2}-\d{2}$/,'');
 function syncCourseOverrides(db,before,after,template){
  if(!before)return;
  const ids=new Set([...db.lessons,...template,...(db.extraLessons||[])].filter(l=>l.courseId===before.id).map(l=>l.id));
  for(const [id,patch] of Object.entries(db.overrides||{})){
   if(patch.courseId!==before.id&&!ids.has(id)&&!ids.has(baseId(id)))continue;
   for(const key of ['teacherId','subjectId','classId','groupId','groupName']){
    if(Object.hasOwn(patch,key)&&(patch[key]??null)===(before[key]??null))patch[key]=after[key]??null;
   }
   if(before.roomId&&before.roomId!==after.roomId&&patch.roomId===before.roomId){
    patch.roomId=after.roomId||null;
    patch.roomMode=after.roomId?'manual':'auto';
   }
  }
 }
 function courseGroups(db,classId,subjectId){
  return db.groups.filter(g=>g.classId===classId&&(!g.subjectId||g.subjectId===subjectId));
 }
 function combinedGroup(db,classId,subjectId,selection){
  const groups=courseGroups(db,classId,subjectId),byId=new Map(groups.map(g=>[g.id,g]));
  if(!selection.length)return null;
  if(selection.length===1&&byId.has(selection[0]))return byId.get(selection[0]);
  const members=new Map();
  for(const id of selection){
   const picked=byId.get(id);
   if(!picked)throw Error('Выберите подгруппы этого класса и предмета');
   for(const member of picked.memberGroupIds||[id]){
    const row=byId.get(member);
    if(!row||row.memberGroupIds?.length)throw Error('Обновите состав объединённой группы в справочнике');
    members.set(member,row);
   }
  }
  const rows=[...members.values()],ids=[...members.keys()];
  if(rows.length===1)return rows[0];
  const existing=groups.find(g=>g.memberGroupIds?.length===ids.length&&g.memberGroupIds.every(id=>members.has(id)));
  if(existing)return existing;
  const name=rows.map(g=>g.name).join(' + ');
  const profileKeys=engine().classProfiles({classId},db);
  if(profileKeys.length){
   const parts=rows.map(g=>engine().profileAudience({...g,groupName:g.name,subjectId},db));
   if(parts.every(keys=>keys.length)){
    const audience=new Set(parts.flat());
    const same=groups.find(g=>{
     const keys=engine().profileAudience({...g,groupName:g.name,subjectId},db);
     return keys.length===audience.size&&keys.every(key=>audience.has(key));
    });
    if(same)return same;
   }
  }
  const record={id:uid('group'),classId,subjectId,name,shortName:rows.map(g=>g.shortName||g.name).join(' + '),
   level:rows.every(g=>g.level===rows[0].level)?rows[0].level:'',memberGroupIds:ids,studioEdited:true};
  db.groups.push(record);
  return record;
 }
 function syncGroup(db,before,group){
  if(!before)return;
  const template=SM.template(db);
  const fields={classId:group.classId,groupName:group.name,...(group.subjectId?{subjectId:group.subjectId}:{})};
  for(const course of db.courses.filter(c=>c.groupId===group.id)){
   const next={...course,...fields,level:group.level,studioEdited:true};
   syncCourseOverrides(db,course,next,template);
   Object.assign(course,next);
  }
  for(const row of template.filter(l=>l.groupId===group.id))Object.assign(row,fields);
  for(const patch of Object.values(db.overrides||{})){
   if(patch.groupId!==group.id)continue;
   if(patch.classId===before.classId)patch.classId=group.classId;
   if(group.subjectId&&patch.subjectId===before.subjectId)patch.subjectId=group.subjectId;
   if(Object.hasOwn(patch,'groupName'))patch.groupName=group.name;
  }
  if(db.baseSchedule||template.some(l=>l.groupId===group.id))db.baseSchedule={...db.baseSchedule,week:SM.anchor(db),lessons:template};
  if(!group.memberGroupIds?.length&&before.name!==group.name){
   for(const combined of db.groups.filter(g=>g.memberGroupIds?.includes(group.id))){
    const members=combined.memberGroupIds.map(id=>db.groups.find(g=>g.id===id)).filter(Boolean);
    if(members.length!==combined.memberGroupIds.length)continue;
    const previous={...combined};
    combined.name=members.map(g=>g.name).join(' + ');
    combined.shortName=members.map(g=>g.shortName||g.name).join(' + ');
    syncGroup(db,previous,combined);
   }
  }
  syncTeachingAssignments(db);
 }
 function roomDetails(room){
  if(!room)return {number:'',title:''};
  if(Object.hasOwn(room,'number'))return {number:room.number||'',title:room.title||''};
  const formatter=root.PrintTools||require('./print-tools.js');
  const text=(room.name||'').trim(),number=formatter.roomNumber(text);
  if(number==='—')return {number:'',title:text};
  const title=text.slice(text.indexOf(number)+number.length).trim().replace(/^\((.*)\)$/,'$1').trim();
  return {number,title};
 }
 function roomRecord(number,title){
  if(!number&&!title)throw Error('Укажите номер или название кабинета');
  if(number&&!/^\d+[а-яa-z]?(?:[-/]\d+[а-яa-z]?)?$/i.test(number))throw Error('Укажите номер кабинета, например 12, 12а или 13/2');
  return {number,title,name:number&&title?number+' ('+title+')':number||title};
 }
 function setRoomTeacher(policy,roomId,teacherId){
  policy.teacherRooms??={};policy.teacherRules??={};
  for(const id of new Set([...Object.keys(policy.teacherRooms),...Object.keys(policy.teacherRules)])){
   const rule=policy.teacherRules[id];
   if(rule?rule.mode==='fixed'&&rule.rooms?.[0]===roomId:policy.teacherRooms[id]===roomId){
    delete policy.teacherRooms[id];
    if(rule)policy.teacherRules[id]={...rule,mode:'none',rooms:[]};
   }
  }
  if(teacherId){
   const forbidden=(policy.teacherRules[teacherId]?.forbidden||[]).filter(room=>room!==roomId);
   policy.teacherRooms[teacherId]=roomId;
   policy.teacherRules[teacherId]={mode:'fixed',rooms:[roomId],forbidden};
  }
 }
 function workingCopy(db){const out={...db,overrides:clone(db.overrides||{}),preferences:clone(db.preferences||{}),baseSchedule:clone(db.baseSchedule||null)};for(const key of fields)out[key]=clone(db[key]||[]);return out}
 function upsertCourse(db,input,{returnToReserve=false}={}){
  const next={...input},length=+next.length||1,count=next.weeklyCount==null?(+next.weeklyHours||0)/length:+next.weeklyCount;delete next.returnToReserve;
  if(!Number.isInteger(count*2)||count<0.5||!Number.isInteger(length)||length<1||length>8||count*length>40)throw Error('Занятий: от 0,5 с шагом 0,5; длительность 1–8; суммарно не более 40 часов в неделю');
  if(!db.classes.some(c=>c.id===next.classId)||!db.subjects.some(s=>s.id===next.subjectId))throw Error('Укажите класс и предмет');
  if(next.teacherId&&!db.teachers.some(t=>t.id===next.teacherId))throw Error('Учитель не найден');
  const group=next.groupId?db.groups.find(g=>g.id===next.groupId&&g.classId===next.classId):null;if(next.groupId&&!group)throw Error('Подгруппа относится к другому классу');
  Object.assign(next,{weeklyCount:count,weeklyHours:count*length,length,groupId:group?.id||null,groupName:group?.name||null,studioEdited:true});
  const template=SM.template(db),existing=template.filter(l=>l.courseId===next.id&&!l.cancelled),placed=existing.filter(l=>!l.parked);
  const old=db.courses.find(c=>c.id===next.id);
  const cards=Math.ceil(count)*length;
  if(!returnToReserve&&placed.length>cards)throw Error('Размещено '+placed.length+' часов. Сначала верните лишние карточки в резерв или отметьте «Снять размещённые уроки»');
  if(!returnToReserve&&placed.length&&old&&(old.length||1)!==length)throw Error('Для изменения длительности отметьте «Снять размещённые уроки»');
  for(const l of existing){
   Object.assign(l,{teacherId:next.teacherId||null,subjectId:next.subjectId,classId:next.classId,groupId:next.groupId,groupName:next.groupName});
   if((old?.groupId||null)!==next.groupId){delete l.profileManual;delete l.profileAudience}
   if((next.roomId||null)!==(old?.roomId||null)&&(next.roomId||l.roomId===old?.roomId)){
    l.roomId=next.roomId||null;
    l.roomMode=next.roomId?'manual':'auto';
   }
   if(returnToReserve)Object.assign(l,{parked:true,parkingArea:'bottom'});
  }
  const active=[...existing.filter(l=>!l.parked),...existing.filter(l=>l.parked)];
  for(const excess of active.slice(cards)){excess.cancelled=true;excess.cancelReason='Уменьшение недельной нагрузки'}
  const kept=active.slice(0,cards);
  while(kept.length<cards){const l={id:uid('lesson'),courseId:next.id,classId:next.classId,subjectId:next.subjectId,teacherId:next.teacherId||null,groupId:next.groupId,groupName:next.groupName,date:SM.anchor(db),slot:1,time:'',roomId:next.roomId||null,roomMode:next.roomId?'manual':'auto',parked:true,parkingArea:'bottom'};template.push(l);kept.push(l)}
  if(returnToReserve||!placed.length||!old||(old.length||1)!==length||courseCount(old)!==count||(old.cyclePhase||0)!==(next.cyclePhase||0)||existing.length<cards){for(let i=0;i<kept.length;i+=length){const block=uid('block'),alternate=i/length>=Math.floor(count);for(let j=0;j<length;j++)Object.assign(kept[i+j],{blockId:length>1?block:null,blockOffset:j,blockLength:length,cycleWeeks:alternate?2:1,cyclePhase:alternate?(next.cyclePhase||0):0,slot:kept[i+j].parked?j+1:kept[i+j].slot})}}
  const i=db.courses.findIndex(c=>c.id===next.id);if(i<0)db.courses.push(next);else db.courses[i]=next;
  db.baseSchedule={...db.baseSchedule,week:SM.anchor(db),lessons:template};
  syncCourseOverrides(db,old,next,template);
  syncTeachingAssignments(db);
  return next;
 }
 function removeCourse(db,id){
  const template=SM.template(db);for(const l of template)if(l.courseId===id){l.cancelled=true;l.cancelReason='Удаление нагрузки'}
  for(const l of db.lessons)if(l.courseId===id)db.overrides[l.id]={...db.overrides[l.id],cancelled:true,cancelReason:'Удаление нагрузки'};
  for(const l of db.extraLessons||[])if(l.courseId===id)Object.assign(l,{cancelled:true,cancelReason:'Удаление нагрузки'});
  const ids=new Set(template.filter(l=>l.courseId===id).map(l=>l.id));
  for(const [key,patch] of Object.entries(db.overrides||{})){
   if(patch.courseId===id||ids.has(key)||ids.has(baseId(key)))Object.assign(patch,{cancelled:true,cancelReason:'Удаление нагрузки'});
  }
  db.courses=db.courses.filter(c=>c.id!==id);db.baseSchedule={...db.baseSchedule,week:SM.anchor(db),lessons:template};
  syncTeachingAssignments(db);
 }
 function removeDirectory(db,kind,id){
  const record=db[kind].find(row=>row.id===id);
  if(!record)return;
  if(kind==='groups'&&db.groups.some(g=>g.memberGroupIds?.includes(id)))
   throw Error('Подгруппа входит в состав объединённой группы. Сначала измените назначение объединённой группы.');
  const groupIds=new Set(db.groups.filter(g=>kind==='groups'&&g.id===id||kind==='classes'&&g.classId===id).map(g=>g.id));
  const removesAudience=row=>kind==='classes'&&row.classId===id||kind==='subjects'&&row.subjectId===id||groupIds.has(row.groupId);
  const courseIds=new Set(db.courses.filter(removesAudience).map(c=>c.id));
  const removesLesson=row=>removesAudience(row)||courseIds.has(row.courseId);
  function unlink(row,lesson=false){
   if(kind==='teachers'){
    if(row.teacherId===id)row.teacherId=null;
    if(row.substitutedTeacherId===id)row.substitutedTeacherId=null;
   }
   if(kind==='rooms'){
    if(row.roomId===id){
     row.roomId=null;
     if(lesson)row.roomMode='auto';
    }
    if(row.roomShares)row.roomShares=row.roomShares.filter(share=>share.roomId!==id);
   }
   return row;
  }
  const original=new Map([...db.lessons,...db.extraLessons,...(db.baseSchedule?.lessons||[])].map(l=>[l.id,l]));
  const removed=new Set([...original].filter(([,row])=>removesLesson(row)).map(([key])=>key));
  db.groups=db.groups.filter(g=>!groupIds.has(g.id)).map(g=>kind==='subjects'&&g.subjectId===id?{...g,subjectId:null}:g);
  db.courses=db.courses.filter(c=>!courseIds.has(c.id)).map(c=>unlink({...c}));
  db.lessons=db.lessons.filter(l=>!removesLesson(l)).map(l=>unlink({...l},true));
  db.extraLessons=db.extraLessons.filter(l=>!removesLesson(l)).map(l=>unlink({...l},true));
  if(db.baseSchedule)db.baseSchedule={...db.baseSchedule,lessons:db.baseSchedule.lessons.filter(l=>!removesLesson(l)).map(l=>unlink({...l},true))};
  for(const [key,patch] of Object.entries(db.overrides)){
   const row=original.get(key)||original.get(baseId(key));
   if(removed.has(key)||removed.has(baseId(key))){delete db.overrides[key];continue}
   db.overrides[key]=row&&removesLesson({...row,...patch})?
    {cancelled:true,cancelReason:'Удаление нагрузки'}:unlink({...patch},true);
  }
  if(db.discardedReserveIds)db.discardedReserveIds=db.discardedReserveIds.filter(key=>!removed.has(key)&&!removed.has(baseId(key)));
  if(kind==='classes'){
   db.absences=db.absences.filter(a=>a.classId!==id);
   db.calendar=(db.calendar||[]).filter(row=>row.classId!==id);
   db.calls=(db.calls||[]).filter(row=>row.classId!==id);
  }
  if(kind==='teachers'){
   db.absences=db.absences.filter(a=>a.teacherId!==id);
   db.classes=db.classes.map(c=>c.classHeadId===id||!c.classHeadId&&c.classHeadName===record.name?{...c,classHeadId:null,classHeadName:''}:c);
   db.teacherSubjects=db.teacherSubjects.filter(link=>link.teacherId!==id);
  }
  if(kind==='rooms')db.classes=db.classes.map(c=>c.homeRoomId===id?{...c,homeRoomId:null}:c);
  if(kind==='subjects')db.teacherSubjects=db.teacherSubjects.filter(link=>link.subjectId!==id);
  db[kind]=db[kind].filter(row=>row.id!==id);
  syncTeachingAssignments(db);
  const preferences=db.preferences,policy=preferences?.roomPolicy;
  if(kind==='subjects'&&preferences?.labels)delete preferences.labels[id];
  if(!policy)return;
  if(kind==='teachers'){
   if(policy.teacherRooms)delete policy.teacherRooms[id];
   if(policy.teacherRules)delete policy.teacherRules[id];
  }
  if(kind==='classes'){
   if(policy.classRooms)delete policy.classRooms[id];
   if(policy.classLocks)policy.classLocks=Object.fromEntries(Object.entries(policy.classLocks).filter(([,classId])=>classId!==id));
  }
  if(kind==='subjects'&&policy.subjectRules)delete policy.subjectRules[id];
  if(kind==='rooms'){
   if(policy.pool)policy.pool=policy.pool.filter(room=>room!==id);
   if(policy.classLocks)delete policy.classLocks[id];
   if(policy.teacherRooms)policy.teacherRooms=Object.fromEntries(Object.entries(policy.teacherRooms).filter(([,room])=>room!==id));
   for(const rule of Object.values(policy.teacherRules||{})){
    rule.rooms=(rule.rooms||[]).filter(room=>room!==id);
    rule.forbidden=(rule.forbidden||[]).filter(room=>room!==id);
    if(rule.mode==='fixed'&&!rule.rooms.length)rule.mode='none';
   }
   for(const [key,rooms] of Object.entries(policy.classRooms||{}))policy.classRooms[key]=rooms.filter(room=>room!==id);
   for(const [key,rule] of Object.entries(policy.subjectRules||{}))if(rule.roomId===id)delete policy.subjectRules[key];
  }
 }
 function schoolMeta(db,{school,academicYear,daysPerWeek,lessonsPerDay,bellTimes}){
  const next={...db.meta};
  school=String(school??'').trim();
  if(!school||school.length>200)throw Error('Укажите название школы длиной до 200 символов.');
  if(!Number.isInteger(daysPerWeek)||daysPerWeek<1||daysPerWeek>7)throw Error('Выберите от 1 до 7 учебных дней.');
  if(!Number.isInteger(lessonsPerDay)||lessonsPerDay<1||lessonsPerDay>20)throw Error('Укажите целое число уроков от 1 до 20.');
  const min=SM.gridBounds(db);
  if(daysPerWeek<min.days&&daysPerWeek<SM.weekLength(db))
   throw Error('Есть занятия в другие дни. Сначала перенесите их или оставьте не менее '+min.days+' учебных дней.');
  if(lessonsPerDay<min.slots&&lessonsPerDay<SM.dayLength(db))
   throw Error('В расписании занят '+min.slots+'-й урок. Сначала перенесите занятия за пределами новой сетки.');
  if(academicYear!==next.academicYear){
   const years=String(academicYear).trim().match(/^(\d{4})\s*[-–/]\s*(\d{4})$/);
   if(!years||+years[1]<1900||+years[1]>9998||+years[2]!==+years[1]+1)throw Error('Укажите два последовательных года, например 2026–2027.');
   const year=years[1]+'-'+years[2];
   if(year!==next.academicYear&&hasDatedData(db))throw Error('В расписании есть данные на конкретные даты. Для другого учебного года создайте новое расписание с копированием справочников.');
   next.academicYear=year;
  }
  if(bellTimes){
   const times={...next.bellTimes};
   let end='';
   for(let slot=1;slot<=lessonsPerDay;slot++){
    const value=bellTimes[slot];
    if(value)times[slot]=value;
    else delete times[slot];
    const time=value||SM.importedBell(db,slot);
    if(!time)continue;
    const [from,to]=String(time).split(' - ');
    if((value&&!SM.bellTime({meta:{bellTimes}},slot))||from>=to||from<end){
     const e=Error('Проверьте звонки для урока № '+slot+'. Время окончания должно быть позже начала, без пересечения с предыдущим уроком.');
     e.bellSlot=slot;
     throw e;
    }
    end=to||'';
   }
   if(Object.keys(times).length)next.bellTimes=times;
   else delete next.bellTimes;
  }
  return Object.assign(next,{school,daysPerWeek,lessonsPerDay});
 }
 function hasDatedData(db){
  return !!(db.lessons?.length||db.extraLessons?.length||db.absences?.length||
   db.calendar?.length||db.periods?.length||Object.keys(db.overrides||{}).length||
   db.courses?.some(c=>c.startDate||c.endDate));
 }
 function newProject(source,title,academicYear,copyDirectories=true){
  const year=academicYear.match(/\d{4}/)?.[0]||String(new Date().getFullYear()),sep=year+'-09-01',week=SM.monday(sep);
  const previousYear=+(source?.meta?.academicYear||year).match(/\d{4}/)?.[0]||+year,shift=d=>d?String(+d.slice(0,4)+(+year-previousYear))+d.slice(4):d;
  const out={meta:{schemaVersion:'1.0',subjectCatalogRevision:source?.meta?.subjectCatalogRevision||2,school:source?.meta?.school||'Школа',academicYear,projectName:title},classes:[],teachers:[],subjects:[],rooms:[],lessons:[],courses:[],groups:[],periods:[],calendar:[],calls:[],teacherSubjects:[],overrides:{},extraLessons:[],absences:[],history:[],preferences:{studioSuspensions:true},baseSchedule:{week,lessons:[]}};
  out.meta.daysPerWeek=SM.weekLength(source||{});
  out.meta.lessonsPerDay=SM.dayLength(source||{});
  if(source?.meta?.bellTimes)out.meta.bellTimes=clone(source.meta.bellTimes);
  if(copyDirectories&&source){for(const k of ['classes','teachers','subjects','rooms','groups','calls','teacherSubjects'])out[k]=clone(source[k]||[]);out.preferences=clone(source.preferences||{});for(const c of source.courses||[])if(c.teacherId&&c.weeklyHours>0)upsertCourse(out,{...clone(c),id:uid('course'),weeklyCount:courseCount(c),startDate:shift(c.startDate),endDate:shift(c.endDate),term:academicYear})}
  return out;
 }
 function rowChanges(key,before,after){
  const index=rows=>new Map(rows.map((row,i)=>[row.id,{row,i}]));
  const a=index(before),b=index(after);
  return [...new Set([...a.keys(),...b.keys()])].flatMap(id=>{
   const left=a.get(id),right=b.get(id);
   return equal(left?.row,right?.row)?[]:[{key,id,before:left?.row??null,after:right?.row??null,beforeIndex:left?.i,afterIndex:right?.i}];
  });
 }
 function historyEntry(label,before,after){
  const values={},changes=[];
  for(const key of Object.keys(before)){
   const a=before[key],b=after[key];if(equal(a,b))continue;
   if(key==='baseSchedule'&&a&&b){if(a.week!==b.week)values.baseWeek={before:a.week,after:b.week};changes.push(...rowChanges('baseSchedule.lessons',a.lessons,b.lessons));continue}
   if(Array.isArray(a)&&Array.isArray(b)&&[...a,...b].every(x=>x?.id)){changes.push(...rowChanges(key,a,b));continue}
   if(key==='overrides'){for(const id of new Set([...Object.keys(a||{}),...Object.keys(b||{})]))if(!equal(a?.[id],b?.[id]))changes.push({key,id,before:a?.[id]??null,after:b?.[id]??null});continue}
   values[key]={before:a,after:b};
  }
  if(!changes.length&&!Object.keys(values).length)return null;
  return {id:uid('history'),at:new Date().toISOString(),label,format:2,changes,values};
 }
 function restoreHistory(db,entry,side='before'){
  const next=historyState(db,entry,side);
  if(!next)return false;
  Object.assign(db,next);
  return true;
 }
 // Compare the fields this action changed with the current values before
 // committing the entire action. Edits to other fields remain in place.
 function historyState(db,entry,side='before'){
  const opposite=side==='before'?'after':'before',conflict=Symbol('history conflict');
  const object=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
  function merge(current,from,to){
   if(equal(from,to))return current;
   if(equal(current,from)||equal(current,to))return clone(to);
   if(object(current)&&[from,to].every(x=>x===undefined||object(x))){
    const fields=new Map(Object.entries(current));
    for(const key of new Set([...Object.keys(from||{}),...Object.keys(to||{})])){
     const value=merge(fields.get(key),from?.[key],to?.[key]);
     if(value===undefined)fields.delete(key);else fields.set(key,value);
    }
    return fields.size||to!==undefined?Object.fromEntries(fields):undefined;
   }
   throw conflict;
  }
  function mergeRows(rows,changes){
   if(!Array.isArray(rows))throw conflict;
   const byId=new Map(rows.map(row=>[row.id,row])),insert=[];
   for(const change of changes){
    const row=merge(byId.get(change.id)??null,change[opposite],change[side]);
    if(row===null)byId.delete(change.id);
    else if(byId.has(change.id))byId.set(change.id,row);
    else insert.push({row,index:change[side+'Index']});
   }
   const next=[...byId.values()];
   for(const {row,index} of insert.sort((a,b)=>(a.index??Infinity)-(b.index??Infinity)))next.splice(Math.min(index??next.length,next.length),0,row);
   return next;
  }
  const state={...db},patch=entry.format===2?entry:entry.before&&entry.after?historyEntry(entry.label,entry.before,entry.after):null;
  if(!patch)return entry.before&&entry.after?state:null;
  try{
   for(const [key,pair] of Object.entries(patch.values||{})){
    if(key==='baseWeek'){
     if(!state.baseSchedule)throw conflict;
     state.baseSchedule={...state.baseSchedule,week:merge(state.baseSchedule.week,pair[opposite],pair[side])};
    }else if(key==='baseSchedule'&&(pair.before==null||pair.after==null)&&!equal(state.baseSchedule,pair[opposite])){
     const source={...db,baseSchedule:null},implicit={week:SM.anchor(source),lessons:SM.template(source)};
     const from=pair[opposite]||implicit,to=pair[side]||implicit,current=state.baseSchedule||implicit;
     const week=merge(current.week,from.week,to.week);
     const lessons=mergeRows(current.lessons,rowChanges('baseSchedule.lessons',from.lessons,to.lessons));
     state.baseSchedule=pair[side]===null&&equal({week,lessons},implicit)?null:{...current,week,lessons};
    }else state[key]=merge(state[key],pair[opposite],pair[side]);
   }
   const groups=new Map();
   for(const change of patch.changes||[]){
    if(!groups.has(change.key))groups.set(change.key,[]);
    groups.get(change.key).push(change);
   }
   for(const [key,changes] of groups){
    if(key==='overrides'){
     const overrides=new Map(Object.entries(state.overrides||{}));
     for(const change of changes){
      const value=merge(overrides.get(change.id),change[opposite]??undefined,change[side]??undefined);
      if(value===undefined)overrides.delete(change.id);else overrides.set(change.id,value);
     }
     state.overrides=Object.fromEntries(overrides);
    }else if(key==='baseSchedule.lessons'){
     if(!state.baseSchedule)throw conflict;
     state.baseSchedule={...state.baseSchedule,lessons:mergeRows(state.baseSchedule.lessons,changes)};
    }else state[key]=mergeRows(state[key],changes);
   }
   // A scoped Undo must not remove a column/day used by a subsequent edit
   // in a different view, or put a card outside a grid reduced later.
   if(state.meta!==db.meta||state.baseSchedule!==db.baseSchedule||state.overrides!==db.overrides||state.extraLessons!==db.extraLessons){
    const bound=SM.gridBounds(state);
    if(bound.slots>SM.dayLength(state)||bound.days>SM.weekLength(state)){
     const prev=SM.gridBounds(db);
     const hides=(count,limit,oldCount,oldLimit)=>count>limit&&(count>oldCount||limit<oldLimit);
     if(hides(bound.slots,SM.dayLength(state),prev.slots,SM.dayLength(db))||
        hides(bound.days,SM.weekLength(state),prev.days,SM.weekLength(db)))throw conflict;
    }
   }
   // A later dated assignment can depend on a card created by this action.
   // Do not remove the source card while its dated exceptions still refer to it.
   const removedIds=(before=[],after=[])=>{
    const ids=new Set(after.map(row=>row.id));
    return before.filter(row=>!ids.has(row.id)).map(row=>row.id);
   };
   const removed=new Set([
    ...(state.extraLessons!==db.extraLessons?removedIds(db.extraLessons,state.extraLessons):[]),
    ...(state.baseSchedule!==db.baseSchedule?removedIds(db.baseSchedule?.lessons,state.baseSchedule?.lessons):[])
   ]);
   if(removed.size){
    const originals=new Set((db.lessons||[]).map(row=>row.id));
    for(const id of Object.keys(state.overrides||{})){
     if(removed.has(id)&&!originals.has(id)||removed.has(id.replace(/@\d{4}-\d{2}-\d{2}$/,''))&&!originals.has(id))throw conflict;
    }
   }
  }catch(error){if(error===conflict)return null;throw error}
  return state;
 }
 const columns={
  classes:['ID','Класс','Количество','Классный руководитель','Кабинет'],teachers:['ID','ФИО','Сокращение','Цвет','Рабочие дни','Разрешённые уроки','Доступность по дням','Правило кабинета','Кабинеты по приоритету','Запрещённые кабинеты','Максимум уроков в день'],subjects:['ID','Предмет','Сокращение'],rooms:['ID','Номер кабинета','Название','Вместимость','Учитель'],groups:['ID','Класс','Подгруппа','Предмет','Уровень','Сокращение'],courses:['ID','Учитель','Класс','Предмет','Подгруппа','Занятий в неделю','Длительность','Кабинет','Неделя чередования'],base:['ID','Класс','День','Урок','Предмет','Учитель','Кабинет','Подгруппа','В резерве','Чередование','Выбор кабинета'],dated:['ID','Класс','Дата','Урок','Предмет','Учитель','Кабинет','Подгруппа','В резерве','Чередование','Выбор кабинета']
 };
 function exportBook(db,kinds,options={}){
  const label=(key,id)=>db[key].find(x=>x.id===id)?.name||'',room=id=>label('rooms',id),policy=db.preferences?.roomPolicy||{};
  const sheets=kinds.map(kind=>{
   let rows=[];
   if(kind==='classes')rows=db.classes.map(c=>[c.id,c.name,c.pupilCount??c.sourcePupilCount??0,label('teachers',c.classHeadId)||c.classHeadName||'',room(c.homeRoomId||policy.classRooms?.[c.id]?.[0])]);
   if(kind==='teachers')rows=db.teachers.map(t=>{const rule=policy.teacherRules?.[t.id]||{mode:'preferred',rooms:policy.teacherRooms?.[t.id]?[policy.teacherRooms[t.id]]:[],forbidden:[]},rooms=ids=>(ids||[]).map(room).filter(Boolean).join(', ');return [t.id,t.name,t.shortName||short(t.name),t.color||'',(t.workDays||SM.workDays(db)).map(d=>dayNames[d]).join(', '),(t.allowedSlots||[]).join(', '),t.availability?Object.entries(t.availability).map(([d,s])=>dayNames[+d]+':'+s.join(',')).join(';'):'',rule.mode==='fixed'?'Строго':'Приоритет',rooms(rule.rooms),rooms(rule.forbidden),t.maxDailyLessons??'']});
   if(kind==='subjects')rows=db.subjects.map(s=>[s.id,s.name,db.preferences?.labels?.[s.id]||s.abbreviation||'']);
   if(kind==='rooms')rows=db.rooms.map(r=>{
    const {number,title}=roomDetails(r);
    const assigned=db.teachers.find(t=>{
     const rule=policy.teacherRules?.[t.id];
     return rule?rule.mode==='fixed'&&rule.rooms?.[0]===r.id:policy.teacherRooms?.[t.id]===r.id;
    });
    return [r.id,number,title,r.capacity??'',assigned?.name||''];
   });
   if(kind==='groups')rows=db.groups.map(g=>[g.id,label('classes',g.classId),g.name,label('subjects',g.subjectId),g.level||'',g.shortName||'']);
   if(kind==='courses')rows=db.courses.map(c=>[c.id,label('teachers',c.teacherId),label('classes',c.classId),label('subjects',c.subjectId),c.groupName||label('groups',c.groupId),courseCount(c),c.length||1,room(c.roomId),Number.isInteger(courseCount(c))?'':c.cyclePhase?'II':'I']);
   if(kind==='base'||kind==='dated'){const E=root.ScheduleEngine||(typeof require!=='undefined'?require('./engine.js'):null),from=options.from||SM.anchor(db),to=options.to||SM.add(from,6);let ls=kind==='dated'?E.effectiveBetween(db,from,to):E.effective({...db,basePreview:true,baseSchedule:null,lessons:SM.template(db),extraLessons:[],overrides:{},calendar:[],absences:[]});rows=ls.filter(l=>!l.cancelled).map(l=>[l.id,label('classes',l.classId),kind==='base'?dayNames[SM.day(l.date)]:l.date,l.slot,label('subjects',l.subjectId),label('teachers',l.teacherId),room(l.roomId),l.groupName||label('groups',l.groupId),l.parked?'да':'нет',l.cycleWeeks===2?(l.cyclePhase?'II':'I'):'',l.roomMode||'auto'])}
   return {name:names[kind],rows:[columns[kind],...rows.map(r=>r.map(x=>String(x??'')))]};
  });return {sheets};
 }
 const aliases={maxDailyLessons:['максимумуроковвдень','maxdailylessons'],roomNumber:['номеркабинета','номераудитории','roomnumber'],id:['id','код','идентификатор'],name:['фио','название','наименование','name'],short:['сокращение','краткоеназвание','shortname','abbreviation'],count:['количество','количествоучеников','учеников','pupilcount'],teacher:['учитель','преподаватель','teacher','teacherid','фиоучителя'],class:['класс','class','classid'],subject:['предмет','subject','subjectid'],group:['подгруппа','профиль','group','groupname'],room:['кабинет','room','roomid'],color:['цвет','color'],days:['рабочиедни','дни','днинедели','workdays'],slots:['разрешенныеуроки','уроки','allowedslots'],availability:['доступностьподням','availability'],roomRule:['правилокабинета','roomrule'],roomPriority:['кабинетыпоприоритету','приоритетныекабинеты','roompriority'],roomForbidden:['запрещенныекабинеты','roomforbidden'],capacity:['вместимость','capacity'],level:['уровень','level'],head:['классныйруководитель','classhead'],weeklyCount:['занятийвнеделю','количествозанятий','количествовнеделю','weeklycount'],hours:['часоввнеделю','часов','внеделю','weeklyhours'],length:['длительность','длина','длинаблока','length'],day:['день','деньнедели','weekday'],date:['дата','date'],slot:['урок','номерурока','slot'],parked:['врезерве','parked'],phase:['чередование','неделячередования','cyclephase'],roomMode:['выборкабинета','roommode']};
 const normalizeClassName=name=>String(name||'').replace(/[А-ЯЁA-Z](?=\s*$)/u,letter=>letter.toLocaleLowerCase('ru-RU'));
 function importPlan(db,selections){
  const next=workingCopy(db),issues=[],counts={added:0,updated:0,unchanged:0},preview=[],deferredTeacherRooms=[];
  const order=['teachers','rooms','classes','subjects','groups','courses','base','dated'];selections=[...selections].sort((a,b)=>order.indexOf(a.kind)-order.indexOf(b.kind));
  const ref=(key,value,required=false)=>{if(!value){if(required)throw Error('Не указано: '+(names[key]||key));return null}let found=by(next[key],value);if(!found){const original=by(db[key],value);if(original)found=next[key].find(x=>x.id===original.id)}if(!found&&key==='rooms'){const matches=next.rooms.filter(r=>norm(roomDetails(r).number)===norm(value));if(matches.length===1)found=matches[0]}if(!found&&key==='teachers'){const matches=next.teachers.filter(t=>norm(short(t.name))===norm(value));if(matches.length===1)found=matches[0]}if(!found)throw Error('Не найдено в справочнике «'+names[key]+'»: '+value);return found};
  for(const {kind,sheet}of selections){
   if(!columns[kind]){issues.push('Не выбран раздел для листа '+sheet.name);continue}
   const rows=sheet.rows||[],header=rows[0]||[],map={};header.forEach((name,i)=>{for(const [key,variants]of Object.entries(aliases))if(variants.some(v=>norm(v)===norm(name)))map[key]=i});
   if(kind==='classes')map.name=map.class??map.name;if(kind==='teachers')map.name=map.name??map.teacher;if(kind==='subjects')map.name=map.subject??map.name;if(kind==='rooms')map.name=map.room??map.name;if(kind==='groups')map.name=map.group??map.name;
   if(!Object.keys(map).length){issues.push(sheet.name+': не распознаны заголовки первой строки');continue}
   const template=kind==='base'?SM.template(next):null,lessonIndex=new Map((template||(kind==='dated'?[...next.lessons,...next.extraLessons]:[])).map(l=>[l.id,l])),originalIds=kind==='dated'?new Set(next.lessons.map(l=>l.id)):null,baseIds=kind==='dated'?new Set(SM.template(next).map(l=>l.id)):null;
   for(let n=1;n<rows.length;n++){
    const row=rows[n];if(!row.some(x=>String(x).trim()))continue;
    const get=k=>map[k]===undefined?'':String(row[map[k]]??'').trim(),num=(key,fallback,min,max,step=1)=>{const value=get(key)===''?fallback:Number(get(key).replace(',','.'));if(!Number.isFinite(value)||!Number.isInteger(value/step)||value<min||value>max)throw Error('Неверное число: '+(header[map[key]]||key));return value};
    try{
     let old,record,result='';
     if(['classes','teachers','subjects','rooms','groups'].includes(kind)){
      const room=kind==='rooms'?(map.roomNumber!==undefined?
       roomRecord(get('roomNumber'),get('name')):roomRecord(...Object.values(roomDetails({name:get('name')})))):null;
      const name=room?.name||(kind==='classes'?normalizeClassName(get('name')):get('name'));
      if(!name)throw Error('Нет названия / ФИО');
      const cl=kind==='groups'?ref('classes',get('class'),true):null;
      old=next[kind].find(x=>x.id===get('id'))||next[kind].find(x=>norm(x.name)===norm(name)&&(kind!=='groups'||x.classId===cl.id));
      record={...old,id:old?.id||get('id')||uid(kind),name,studioEdited:true};
      if(room){
       const match=room.number&&next.rooms.some(r=>r.id!==record.id&&norm(roomDetails(r).number)===norm(room.number));
       if(match&&roomDetails(old).number!==room.number)throw Error('Кабинет с таким номером уже существует');
       Object.assign(record,room);
      }
      if(kind==='teachers'){Object.assign(record,{shortName:get('short')||old?.shortName||short(name),color:get('color')||old?.color,workDays:get('days')?workDays(get('days')):old?.workDays||SM.workDays(next),allowedSlots:get('slots')?slots(get('slots')):old?.allowedSlots||SM.slotNumbers(next)});if(record.color&&!/^#[0-9a-f]{6}$/i.test(record.color))throw Error('Цвет должен иметь вид #91b4dd');if(get('availability'))record.availability=availability(get('availability'));if(map.roomRule!==undefined||map.roomPriority!==undefined||map.roomForbidden!==undefined){const list=k=>get(k).split(/[,;]/).map(x=>x.trim()).filter(Boolean),roomNames=list('roomPriority'),forbiddenNames=list('roomForbidden'),mode=/^(строго|fixed)$/i.test(get('roomRule'))?'fixed':'preferred';if(mode==='fixed'&&roomNames.length!==1)throw Error('Для строгого кабинета укажите ровно один кабинет');if(roomNames.some(r=>forbiddenNames.includes(r)))throw Error('Кабинет одновременно приоритетный и запрещённый');deferredTeacherRooms.push({teacherId:record.id,mode,roomNames,forbiddenNames,sheet:sheet.name,row:n+1})}}
      if(kind==='teachers'&&map.maxDailyLessons!==undefined){
       if(get('maxDailyLessons'))record.maxDailyLessons=num('maxDailyLessons',null,1,20);
       else delete record.maxDailyLessons;
      }
      if(kind==='classes')Object.assign(record,{pupilCount:num('count',old?.pupilCount??old?.sourcePupilCount??0,0,100),grade:parseInt(name)||1,classHeadId:ref('teachers',get('head'))?.id||old?.classHeadId||null,homeRoomId:ref('rooms',get('room'))?.id||old?.homeRoomId||null});
      if(kind==='subjects'){record.abbreviation=get('short')||old?.abbreviation||name;next.preferences.labels??={};next.preferences.labels[record.id]=record.abbreviation}
      if(kind==='groups')Object.assign(record,{classId:cl.id,subjectId:ref('subjects',get('subject'),true).id,shortName:get('short')||old?.shortName||name,level:get('level')||old?.level||'Базовый'});
      if(kind==='rooms'){
       record.capacity=num('capacity',old?.capacity||0,0,1000);
       if(map.teacher!==undefined){
        const teacher=ref('teachers',get('teacher'));
        next.preferences.roomPolicy??={schema:1,enabled:false};
        setRoomTeacher(next.preferences.roomPolicy,record.id,teacher?.id);
       }
       if(!old&&next.preferences.roomPolicy?.pool)next.preferences.roomPolicy.pool.push(record.id);
      }
      const index=next[kind].findIndex(x=>x.id===record.id);if(index<0)next[kind].push(record);else next[kind][index]=record;
      if(kind==='teachers'&&old)next.classes.forEach(c=>{if(c.classHeadId===record.id||c.classHeadName===old.name){c.classHeadId=record.id;c.classHeadName=record.name}});
      if(kind==='groups'&&old)syncGroup(next,old,record);
      if(kind==='classes'&&record.homeRoomId){next.preferences.roomPolicy??={schema:1,enabled:false};next.preferences.roomPolicy.classRooms??={};next.preferences.roomPolicy.classRooms[record.id]=[record.homeRoomId]}
      result=old?(equal({...old,studioEdited:true},record)?'unchanged':'updated'):'added';
     }else if(kind==='courses'){
      const teacher=ref('teachers',get('teacher')),cl=ref('classes',get('class'),true),subject=ref('subjects',get('subject'),true),group=get('group')?next.groups.find(g=>g.classId===cl.id&&(g.id===get('group')||norm(g.name)===norm(get('group')))):null;
      if(get('group')&&!group)throw Error('Не найдена подгруппа класса '+cl.name+': '+get('group'));
      old=next.courses.find(c=>c.id===get('id'))||next.courses.find(c=>c.teacherId===(teacher?.id||null)&&c.classId===cl.id&&c.subjectId===subject.id&&(c.groupId||null)===(group?.id||null));
      const length=num('length',old?.length||1,1,8),count=map.weeklyCount!==undefined?num('weeklyCount',old?courseCount(old):1,0.5,40,0.5):num('hours',old?.weeklyHours||1,0.5,40,0.5)/length;
      record={...old,id:old?.id||get('id')||uid('course'),teacherId:teacher?.id||null,classId:cl.id,subjectId:subject.id,groupId:group?.id||null,groupName:group?.name||null,weeklyCount:count,length,weeklyHours:count*length,roomId:ref('rooms',get('room'))?.id||old?.roomId||null,cyclePhase:/^(II|2|вторая)$/i.test(get('phase'))?1:get('phase')?0:old?.cyclePhase||0};
      const unchanged=old&&old.teacherId===record.teacherId&&old.classId===record.classId&&old.subjectId===record.subjectId&&(old.groupId||null)===record.groupId&&+old.weeklyHours===record.weeklyHours&&(old.length||1)===length&&(old.roomId||null)===record.roomId&&(old.cyclePhase||0)===(record.cyclePhase||0);
      if(!unchanged)upsertCourse(next,record);result=old?(unchanged?'unchanged':'updated'):'added';
     }else {
      const cl=ref('classes',get('class'),true),subject=ref('subjects',get('subject'),true),teacher=ref('teachers',get('teacher')),room=ref('rooms',get('room')),group=get('group')?next.groups.find(g=>g.classId===cl.id&&(g.id===get('group')||norm(g.name)===norm(get('group')))):null;
      if(get('group')&&!group)throw Error('Не найдена подгруппа: '+get('group'));
      let date;if(kind==='base'){const d=weekday(get('day'))||7;if(d>SM.weekLength(next))throw Error('Этот день не входит в учебную неделю школы');date=SM.add(SM.anchor(next),d-1)}else{date=get('date');if(/^\d{5}(?:\.\d+)?$/.test(date))date=new Date(Date.UTC(1899,11,30)+Math.round(+date)*86400000).toISOString().slice(0,10);if(/^\d{2}\.\d{2}\.\d{4}$/.test(date))date=date.split('.').reverse().join('-');if(!/^\d{4}-\d{2}-\d{2}$/.test(date)||!Number.isFinite(Date.parse(date)))throw Error('Дата: ГГГГ-ММ-ДД или ДД.ММ.ГГГГ')}
      old=lessonIndex.get(get('id'));
      record={...old,id:old?.id||get('id')||uid('lesson'),classId:cl.id,subjectId:subject.id,teacherId:teacher?.id||null,roomId:room?.id||null,roomMode:room?'manual':'auto',groupId:group?.id||null,groupName:group?.name||null,date,slot:num('slot',old?.slot||1,1,SM.dayLength(next)),parked:/^(да|yes|true|1)$/i.test(get('parked')),parkingArea:'bottom',time:old?.time||''};
      record.cycleWeeks=map.phase!==undefined?(get('phase')?2:1):old?.cycleWeeks||1;record.cyclePhase=/^(II|2|вторая)$/i.test(get('phase'))?1:get('phase')?0:old?.cyclePhase||0;if(map.roomMode!==undefined)record.roomMode=/^(auto|авто|автоматически)$/i.test(get('roomMode'))?'auto':'manual';
      if(kind==='base'){const i=old?template.indexOf(old):-1;if(i<0)template.push(record);else template[i]=record;lessonIndex.set(record.id,record)}
      else if(originalIds.has(record.id)||(record.id.endsWith('@'+date)&&baseIds.has(record.id.slice(0,-11))))next.overrides[record.id]={...next.overrides[record.id],...record};else{const i=next.extraLessons.findIndex(l=>l.id===record.id);if(i<0)next.extraLessons.push(record);else next.extraLessons[i]=record}
      result=old?(equal(old,record)?'unchanged':'updated'):'added';
     }
     counts[result]++;preview.push({sheet:sheet.name,row:n+1,name:record.name||[get('class'),get('subject')].join(' · '),result});
    }catch(e){issues.push(sheet.name+', строка '+(n+1)+': '+e.message)}
   }
   if(kind==='base')next.baseSchedule={...next.baseSchedule,week:SM.anchor(next),lessons:template};
  }
  for(const pending of deferredTeacherRooms)try{
   const rooms=pending.roomNames.map(x=>ref('rooms',x,true).id),forbidden=pending.forbiddenNames.map(x=>ref('rooms',x,true).id);
   next.preferences.roomPolicy??={schema:1,enabled:true,pool:next.rooms.map(r=>r.id)};next.preferences.roomPolicy.enabled=true;next.preferences.roomPolicy.teacherRules??={};next.preferences.roomPolicy.teacherRooms??={};next.preferences.roomPolicy.teacherRules[pending.teacherId]={mode:pending.mode,rooms,forbidden};if(rooms[0])next.preferences.roomPolicy.teacherRooms[pending.teacherId]=rooms[0];else delete next.preferences.roomPolicy.teacherRooms[pending.teacherId];
  }catch(e){issues.push(pending.sheet+', строка '+pending.row+': '+e.message)}
  return {next,issues,counts,preview};
 }
 const api={names,columns,slots,weekday,availability,courseCount,courseGroups,combinedGroup,workingCopy,upsertCourse,removeCourse,removeDirectory,syncGroup,roomDetails,roomRecord,setRoomTeacher,schoolMeta,hasDatedData,newProject,historyEntry,restoreHistory,historyState,exportBook,importPlan,short,fields};
 root.ProjectModel=api;if(typeof module!=='undefined')module.exports=api;
})(globalThis);
