/* Copy the effective schedule as a new dated exception. */
(function(root){
 const engine=root.ScheduleEngine||require('./engine.js');
 const model=root.StudioModel||require('./studio-model.js');
 const rooms=root.RoomAllocator||require('./room-engine.js');
 const available=l=>!l.cancelled&&!l.parked;
 const validDate=value=>{
  if(!/^\d{4}-\d{2}-\d{2}$/.test(value))return false;
  const parsed=new Date(value+'T12:00:00Z');
  return !Number.isNaN(+parsed)&&parsed.toISOString().slice(0,10)===value;
 };
 const unique=prefix=>prefix+'-'+crypto.randomUUID();
 function plan(db,from,to){
  if(!validDate(from)||!validDate(to))throw Error('Укажите обе даты.');
  if(from===to)throw Error('Выберите разные даты.');
  const source=engine.effectiveBetween(db,from,from).filter(l=>available(l)&&!l.suspended);
  if(!source.length)throw Error('На исходную дату нет размещённых уроков.');
  const existing=engine.effectiveBetween(db,to,to).filter(available);
  const blocks=new Map();
  for(const l of source)if(l.blockId){
   if(!blocks.has(l.blockId))blocks.set(l.blockId,[]);
   blocks.get(l.blockId).push(l);
  }
  const blockCopies=new Map();
  for(const [id,lessons] of blocks)if(lessons.length>1){
   blockCopies.set(id,{id:unique('block'),first:Math.min(...lessons.map(l=>l.slot)),length:lessons.length});
  }
  const times=new Map(existing.map(l=>[l.classId+'|'+l.slot,l]));
  const copies=source.map(lesson=>{
   const block=blockCopies.get(lesson.blockId),timing=times.get(lesson.classId+'|'+lesson.slot)||lesson;
   return {...lesson,id:unique('lesson'),date:to,courseId:null,callId:timing.callId||null,time:timing.time||'',
    substitutedTeacherId:null,substitutionReason:null,replacementTeacherId:null,replacementMethod:null,
    cancelled:false,parked:false,suspended:false,parkingArea:null,absenceReturnFor:null,absenceReturnIds:null,baseHoliday:false,
    cycleWeeks:1,cyclePhase:0,blockId:block?.id||null,blockOffset:block?lesson.slot-block.first:0,blockLength:block?.length||1,
    roomHint:rooms.roomHint(db.preferences?.roomPolicy,lesson),roomShares:[]};
  });
  for(let i=0;i<source.length;i++)for(let j=i+1;j<source.length;j++){
   if(!rooms.explicitlyShared(source[i],source[j]))continue;
   const token=rooms.sharingToken(copies[i],copies[j],false);
   copies[i].roomShares.push(token);
   copies[j].roomShares.push(token);
  }
  const booked=[],displaced=[];
  for(const l of copies){
   if(!l.roomId||(l.roomMode==='auto'&&rooms.needsRoom(db,l))||model.suspended(l,db))continue;
   if(rooms.roomRestriction(db,l,l.roomId)||booked.some(other=>rooms.roomConflict(l,other,db)&&!rooms.explicitlyShared(l,other))){
    Object.assign(l,{roomId:null,roomMode:'manual',roomHint:null,roomShares:[],roomDisplaced:true});
    displaced.push(l);
   }else booked.push(l);
  }
  const overrides={...db.overrides};
  for(const l of existing)overrides[l.id]={...overrides[l.id],cancelled:true,cancelReason:'Замена расписания копией дня'};
  const extraLessons=[...(db.extraLessons||[]),...copies];
  const next={...db,overrides,extraLessons};
  const day=engine.effectiveBetween(next,to,to).filter(available);
  const warnings=new Set(engine.conflicts(next,day).map(x=>x.kind));
  const suspended=day.filter(x=>x.suspended).length;
  if(suspended)warnings.add('Уроков в резерве из-за отсутствий учителей — '+suspended);
  if(displaced.length)warnings.add('Уроков со снятым из-за пересечения или ограничения кабинетом — '+displaced.length);
  if((db.calendar||[]).some(c=>c.date===to&&c.isHoliday&&copies.some(l=>l.classId===c.classId))){
   warnings.add('Для части классов эта дата отмечена как неучебная.');
  }
  return {overrides,extraLessons,copied:copies.length,replaced:existing.length,warnings:[...warnings]};
 }
 root.StudioDayCopy={plan};
 if(typeof module!=='undefined')module.exports=root.StudioDayCopy;
})(globalThis);

function studioCopyDay(){
 if(studioPeriod!=='weeks')return;
 const target=studioDates.includes(date)?date:studioDates[0],source=SM.add(target,-7);
 function preview(){
  return StudioDayCopy.plan({...db,preferences:settings},$('#copy-day-source').value,$('#copy-day-target').value);
 }
 function updateSummary(){
  const output=$('#copy-day-summary'),confirm=$('#dialog-action-1');
  try{
   const result=preview();
   output.replaceChildren(document.createTextNode(`Уроков для копирования — ${result.copied}. Уроков на замену — ${result.replaced}.`));
   if(result.warnings.length){
    const ul=document.createElement('ul');
    result.warnings.forEach(warning=>{const li=document.createElement('li');li.textContent=warning;ul.append(li)});
    output.append(ul);
   }
   confirm.disabled=false;
  }catch(e){output.textContent=e.message;confirm.disabled=true}
 }
 dialog('Копировать день',`<div class="form-grid"><label>Исходная дата<input id="copy-day-source" type="date" value="${h(source)}"></label><label>Дата назначения<input id="copy-day-target" type="date" value="${h(target)}"></label></div><p class="hint">Копируются размещённые уроки всей школы. Изменение можно отменить.</p><div id="copy-day-summary" role="status"></div>`,[
  {text:'Отмена',action:()=>$('#dialog').close()},
  {text:'Заменить расписание на дату',class:'primary',action:()=>{
   let result;
   try{result=preview()}catch(e){updateSummary();return}
   const from=$('#copy-day-source').value,to=$('#copy-day-target').value;
   studioCancel();$('#dialog').close();
   date=to;studioLastEditDate=to;studioLastEditPeriod=studioPeriod;
   if(SM.weekdayNumber(to)>SM.weekLength(db)){studioAxis='teachers';studioTeacherSpan='day'}
   transact('Скопировано расписание '+fmt(from)+' на '+fmt(to),()=>{
    db.overrides=result.overrides;
    db.extraLessons=result.extraLessons;
   });
  }}
 ]);
 $('#copy-day-source').onchange=updateSummary;
 $('#copy-day-target').onchange=updateSummary;
 updateSummary();
}
