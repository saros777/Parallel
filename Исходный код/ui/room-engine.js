/* Room allocation is derived from the original schedule; original records stay intact. */
(function(root){
 const assignments={
  '2310958':41,'554213':3,'1656121':26,'4613673':25,'2310913':10,
  '554143':15,'1652365':9,'6981940':11,'554146':18,'554208':38,
  '554214':23,'8760979':17,'2310937':2,'2310949':1,'554206':16,
  '8413291':14,'6950934':29,'7145234':27,'2934657':44,'554145':39,
  '6371537':6,'1652368':13,'7916917':42,'5049788':37,'5816909':28,
  '2310995':36,'2311026':45,'553805':5,'1128046':7
 };
 const number=name=>String(name||'').match(/^\s*(?:каб(?:инет)?\.?\s*)?(\d+[а-яa-z]?)(?=\s|[.(]|$)/i)?.[1]||'';
 function install(db,preferences){
  // Do not apply this school's names to an unrelated imported database.
  if(!db.teachers.some(t=>t.id==='554143'&&t.name.startsWith('Дутова')))return false;
  if(preferences.roomPolicy?.schema===1){
   const p=preferences.roomPolicy;
   if(p.assignmentRevision>=3)return false;
   p.teacherRooms??={};
   p.teacherRules??={};p.classRooms??={};p.pool??=[];
   for(const [teacher,n] of Object.entries(assignments)){
    if(!db.teachers.some(t=>t.id===teacher))continue;
    let room=db.rooms.find(r=>number(r.name)===String(n));
    if(!room){room={id:'local-room-'+n,name:String(n),source:'Список строго закреплённых кабинетов'};db.rooms.push(room)}
    p.teacherRooms[teacher]=room.id;
    if(!p.teacherRules[teacher])p.teacherRules[teacher]={mode:'fixed',rooms:[room.id],forbidden:[]};
    if(!p.pool.includes(room.id))p.pool.push(room.id);
   }
   for(const [teacher,n,previous] of [['2310913',10,'5954547'],['2310937',2,'554210']]){
    const room=db.rooms.find(r=>number(r.name)===String(n));
    if(room&&db.teachers.some(t=>t.id===teacher)){p.teacherRooms[teacher]=room.id;delete p.teacherRooms[previous]}
   }
   for(const c of db.classes){
    const head=c.classHeadId||db.teachers.find(t=>t.name===c.classHeadName)?.id,room=head&&p.teacherRooms[head];
    if(room&&!p.classRooms[c.id]?.length)p.classRooms[c.id]=[room];
   }
   p.assignmentRevision=3;p.enabled=true;
   return true;
  }
  const teacherRooms={},pool=[];
  for(const [teacher,n] of Object.entries(assignments)){
   if(!db.teachers.some(t=>t.id===teacher))continue;
   let room=db.rooms.find(r=>number(r.name)===String(n));
   if(!room){room={id:'local-room-'+n,name:String(n),source:'Список кабинетов учителей'};db.rooms.push(room)}
   teacherRooms[teacher]=room.id;if(!pool.includes(room.id))pool.push(room.id);
  }
  pool.sort((a,b)=>number(db.rooms.find(r=>r.id===a)?.name).localeCompare(number(db.rooms.find(r=>r.id===b)?.name),'ru',{numeric:true}));
  const teacherRules=Object.fromEntries(Object.entries(teacherRooms).map(([teacher,room])=>[teacher,{mode:'fixed',rooms:[room],forbidden:[]}])),classRooms={};
  for(const c of db.classes){const head=c.classHeadId||db.teachers.find(t=>t.name===c.classHeadName)?.id,room=head&&teacherRooms[head];if(room)classRooms[c.id]=[room]}
  preferences.roomPolicy={schema:1,assignmentRevision:3,enabled:true,teacherRooms,teacherRules,classRooms,pool,source:'Список строго закреплённых кабинетов; уточнения: Барышникова 10, Голованев 2'};
  return true;
 }
 const cache=new WeakMap();
 const roomRule=(policy,l)=>policy.teacherRules?.[l.teacherId]||{
  mode:'preferred',rooms:policy.teacherRooms?.[l.teacherId]?[policy.teacherRooms[l.teacherId]]:[],forbidden:[]
 };
 const subjectRule=(policy,l)=>policy?.subjectRules?.[l.subjectId];
 function isStrictTeacher(policy,teacherId){
  const rule=policy?.teacherRules?.[teacherId];
  return rule?rule.mode==='fixed'&&!!rule.rooms?.[0]:!!policy?.teacherRooms?.[teacherId];
 }
 function hasRules(policy){
  return !!(policy?.enabled||Object.keys(policy?.classLocks||{}).length||Object.keys(policy?.subjectRules||{}).length||
   Object.values(policy?.teacherRules||{}).some(rule=>rule?.forbidden?.length));
 }
 function needsRoom(db,l){
  const policy=db.preferences?.roomPolicy,mode=subjectRule(policy,l)?.mode;
  return mode!=='none'&&(!!policy?.enabled||mode==='fixed');
 }
 function roomRestriction(db,l,roomId,knownRooms){
  if(!roomId)return '';
  if(!(knownRooms?knownRooms.has(roomId):db.rooms.some(r=>r.id===roomId)))return 'Кабинет отсутствует в справочнике';
  const policy=db.preferences?.roomPolicy,subject=subjectRule(policy,l);
  if(subject?.mode==='none')return 'Для этого предмета кабинет не назначается';
  if(subject?.mode==='fixed'&&subject.roomId!==roomId)return 'Для предмета закреплён другой кабинет';
  const owner=policy?.classLocks?.[roomId];
  if(owner&&owner!==l.classId){
   const name=db.classes.find(c=>c.id===owner)?.name;
   return name?'Кабинет доступен только классу '+name:'Кабинет закреплён за другим классом';
  }
  if(policy?.teacherRules?.[l.teacherId]?.forbidden?.includes(roomId))return 'Кабинет запрещён для этого учителя';
  return '';
 }
 const active=l=>!l.cancelled&&!l.parked&&!l.suspended;
 function roomConflict(a,b,db){
  const E=root.ScheduleEngine;
  return a.id!==b.id&&!!a.roomId&&a.roomId===b.roomId&&E.overlap(a,b)&&!E.sameTeachingBlock(a,b,db);
 }
 function sharingToken(a,b,recurring){
  return {pair:JSON.stringify([a.date,a.slot,a.roomId,...[a.id,b.id].sort()]),roomId:a.roomId,date:a.date,slot:a.slot,recurring};
 }
 function explicitlyShared(a,b){
  if(a.date!==b.date||a.slot!==b.slot||!a.roomId||a.roomId!==b.roomId||
   !Array.isArray(a.roomShares)||!Array.isArray(b.roomShares))return false;
  const matches=(entry,l)=>entry?.roomId===l.roomId&&entry.slot===l.slot&&
   (entry.recurring?(Date.parse(l.date)-Date.parse(entry.date))%604800000===0:entry.date===l.date);
  return a.roomShares.some(x=>matches(x,a)&&b.roomShares.some(y=>y?.pair===x.pair&&matches(y,b)));
 }
 function roomSignature(policy,l){
  const {mode,rooms,forbidden}=roomRule(policy,l);
  const subject=subjectRule(policy,l);
  const signature=[l.teacherId,l.classId,mode,rooms||[],forbidden||[],policy.classRooms?.[l.classId]||[]];
  if(subject)signature.push(subject.mode,subject.roomId||null);
  return JSON.stringify(signature);
 }
 function roomHint(policy,l){
  return policy?.enabled&&l.roomMode==='auto'&&l.roomId?[l.roomId,roomSignature(policy,l)]:null;
 }
 function resolve(db,raw){
  const policy=db.preferences?.roomPolicy;
  if(!hasRules(policy))return raw;
  const key=JSON.stringify([db.meta,db.overrides,db.extraLessons,db.absences,db.discardedReserveIds,db.preferences?.studioSuspensions,db.baseSchedule,(db.courses||[]).filter(c=>c.studioEdited),policy]);
  const cached=cache.get(db);
  if(cached?.key===key&&cached.lessons===db.lessons&&cached.rooms===db.rooms)return cached.rows.map(l=>({...l}));
  const roomIds=new Set(db.rooms.map(r=>r.id)),pool=(policy.pool||[]).filter(r=>roomIds.has(r)),poolIds=new Set(pool);
  const rule=l=>roomRule(policy,l);
  const classroom=l=>policy.classRooms?.[l.classId]||[];
  const preferred=l=>[...new Set([...(rule(l).rooms||[]),...classroom(l)])].filter(r=>roomIds.has(r));
  const allowed=(r,l)=>!roomRestriction(db,l,r,roomIds);
  const required=l=>{
   const subject=subjectRule(policy,l);
   if(subject?.mode==='fixed')return {roomId:subject.roomId,reason:'Кабинет предмета'};
   if(policy.enabled&&rule(l).mode==='fixed')return {roomId:rule(l).rooms?.[0],reason:'Жёсткое закрепление за учителем'};
   return null;
  };
  const manual=l=>{
   const override=db.overrides?.[l.id];
   return l.roomMode==='manual'||(override?.roomMode!=='auto'&&Object.hasOwn(override||{},'roomId'));
  };
  const rows=raw.map(l=>{
   const subject=subjectRule(policy,l);
   if(subject?.mode==='none')return {...l,roomId:null,roomReason:'Для предмета кабинет не нужен',roomDisplaced:false};
   if(manual(l)&&(!l.roomId||allowed(l.roomId,l)))return {...l,roomMode:'manual'};
   if(policy.enabled||subject?.mode==='fixed')return {...l,roomMode:'auto',roomDisplaced:false};
   if(l.roomId&&!allowed(l.roomId,l))return {...l,roomId:null,roomReason:roomRestriction(db,l,l.roomId,roomIds)};
   return {...l};
  });
  const byDay=new Map();
  for(const l of rows){if(!byDay.has(l.date))byDay.set(l.date,[]);byDay.get(l.date).push(l)}
  for(const lessons of byDay.values()){
   const occupied=new Map();
   const teacherDayRooms=new Map();
   const reserve=l=>{if(active(l)&&l.roomId){if(!occupied.has(l.roomId))occupied.set(l.roomId,[]);occupied.get(l.roomId).push(l);if(l.teacherId){if(!teacherDayRooms.has(l.teacherId))teacherDayRooms.set(l.teacherId,[]);teacherDayRooms.get(l.teacherId).push({slot:l.slot,roomId:l.roomId})}}};
   const free=(r,l)=>!(occupied.get(r)||[]).some(x=>root.ScheduleEngine.overlap(x,l));
   const allocates=l=>l.roomMode==='auto'&&needsRoom(db,l);
   for(const l of lessons.filter(x=>!allocates(x)))reserve(l);
   const hardRequirements=new Map(lessons.flatMap(l=>{const fixed=required(l);return fixed?[[l.id,fixed]]:[]}));
   const retained=new Map(lessons.flatMap(l=>{
    const [r,signature]=Array.isArray(l.roomHint)?l.roomHint:[];
    return r&&allowed(r,l)&&(poolIds.has(r)||preferred(l).includes(r))&&signature===roomSignature(policy,l)?[[l.id,r]]:[];
   }));
   // Give an existing strict booking priority over a newly moved strict booking.
   const fixedPriority=l=>hardRequirements.has(l.id)?(retained.has(l.id)?2:1):0;
   const automatic=lessons.filter(allocates).sort((a,b)=>fixedPriority(b)-fixedPriority(a)||
    Number(!preferred(a).length)-Number(!preferred(b).length)||a.slot-b.slot||String(a.id).localeCompare(String(b.id),'en',{numeric:true}));
   const fallback=[];
   for(const l of automatic){
    const hard=hardRequirements.get(l.id),first=(hard?[hard.roomId]:preferred(l)).find(r=>r&&allowed(r,l));
    l.roomId=null;l.roomReason='Нет свободного кабинета';
    if(!active(l)){l.roomId=first||null;l.roomReason='Урок вне сетки не занимает кабинет';continue}
    if(hard){
     l.roomId=first&&free(first,l)?first:null;
     l.roomReason=l.roomId?hard.reason:first?'Закреплённый кабинет занят':hard.roomId?roomRestriction(db,l,hard.roomId,roomIds):'Закреплённый кабинет не задан';
     if(l.roomId)reserve(l);
    }else fallback.push(l);
   }
   const assign=(l,r)=>{
    l.roomId=r;
    const tr=rule(l).rooms||[],cr=classroom(l);
    l.roomReason=tr.includes(r)?'Предпочтение учителя №'+(tr.indexOf(r)+1):cr.includes(r)?'Предпочтение класса №'+(cr.indexOf(r)+1):'Выбран свободный кабинет';
    reserve(l);
   };
   for(const l of fallback){
    const r=retained.get(l.id);
    if(r&&free(r,l))assign(l,r);
   }
   for(const l of fallback.filter(l=>!l.roomId)){
    const teacherPreferred=rule(l).rooms||[],classPreferred=classroom(l),near=(teacherDayRooms.get(l.teacherId)||[]).sort((a,b)=>Math.abs(a.slot-l.slot)-Math.abs(b.slot-l.slot))[0]?.roomId;
    const choices=[...new Set([...teacherPreferred,...classPreferred,...pool])].filter(r=>allowed(r,l)&&free(r,l));
    const score=r=>(r===near?-10000:0)+(teacherPreferred.includes(r)?teacherPreferred.indexOf(r)*10:classPreferred.includes(r)?200+classPreferred.indexOf(r)*10:1000);
    const room=choices.sort((a,b)=>score(a)-score(b))[0];
    if(room)assign(l,room);
   }
  }
  cache.set(db,{key,lessons:db.lessons,rooms:db.rooms,rows});
  return rows.map(l=>({...l}));
 }
 const api={assignments,number,install,resolve,roomHint,isStrictTeacher,hasRules,needsRoom,roomRestriction,roomConflict,sharingToken,explicitlyShared};root.RoomAllocator=api;
 if(typeof module!=='undefined')module.exports=api;
})(globalThis);
