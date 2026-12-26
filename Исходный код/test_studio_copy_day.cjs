const assert=require('node:assert/strict');
require('./ui/studio-model.js');
const Engine=require('./ui/engine.js');
const Rooms=require('./ui/room-engine.js');
const ProjectModel=require('./ui/project-model.js');
const DayCopy=require('./ui/studio-copy-day.js');

const from='2026-11-16',to='2026-11-23',unchanged='2026-11-25';
const lesson=(id,date,slot,teacherId,options={})=>({id,date,slot,teacherId,classId:'a',subjectId:'s',roomId:'r',roomMode:'manual',...options});
const first=lesson('pair-a',from,2,'a',{blockId:'block-source',blockOffset:0,blockLength:2,cycleWeeks:2,cyclePhase:0});
const second=lesson('pair-b',from,3,'a',{blockId:'block-source',blockOffset:1,blockLength:2,cycleWeeks:2,cyclePhase:0});
const share=lesson('share',from,3,'b',{classId:'b'});
const token=Rooms.sharingToken(second,share,false);
second.roomShares=[token];share.roomShares=[token];
const sourceAbsence=lesson('source-absent',from,5,'c');
const targetAbsence=lesson('target-absent',to,5,'c');
const reserve=lesson('reserve',to,4,'a',{parked:true,parkingArea:'side'});
const current=lesson('current',to,2,'a',{time:'09:30'});
const other=lesson('other',unchanged,1,'b');
const subjectWithoutRoom=lesson('without-room',from,4,'b',{subjectId:'online'});
const db={
 meta:{schemaVersion:'1.0',academicYear:'2026-2027'},
 classes:[{id:'a',name:'5а'},{id:'b',name:'5б'}],subjects:[{id:'s',name:'Математика'},{id:'online',name:'Онлайн'}],
 teachers:['a','b','c'].map(id=>({id,name:id})),rooms:[{id:'r',name:'101'}],groups:[],courses:[],
 lessons:[first,second,share,sourceAbsence,targetAbsence,reserve,current,other,subjectWithoutRoom],
 baseSchedule:{week:from,lessons:[first,second,share].map(l=>({...l}))},
 absences:[{id:'absence-from',teacherId:'c',startDate:from,endDate:from},{id:'absence-to',teacherId:'c',startDate:to,endDate:to}],
 calendar:[],overrides:{current:{cycleWeeks:1,cyclePhase:0,time:'09:30'}},extraLessons:[],
 preferences:{studioSuspensions:true,roomPolicy:{enabled:true,pool:['r'],subjectRules:{online:{mode:'none'}}}}
};
const original=structuredClone(db);
const change=DayCopy.plan(db,from,to);
assert.deepEqual(db,original,'Preview has no side effects');
assert.equal(change.copied,4,'Suspended source lesson is excluded');
assert.equal(change.replaced,2,'Previous active and suspended rows are replaced together');
assert.equal(change.overrides.current.cancelled,true);
assert.equal(change.overrides['target-absent'].cancelled,true);
assert.equal(change.overrides.reserve,undefined,'Destination reserve is untouched');
assert.equal(new Set(change.extraLessons.map(l=>l.id)).size,change.copied);
assert(change.extraLessons.every(l=>l.date===to&&l.cycleWeeks===1));
const next={...db,overrides:change.overrides,extraLessons:change.extraLessons};
Engine.validate({...next,lessons:[...next.lessons,...next.extraLessons]});
const target=Engine.effectiveBetween(next,to,to).filter(l=>!l.parked&&!l.cancelled&&!l.suspended);
assert.equal(target.length,4,'Date copy remains visible in the opposite alternating week');
const pair=target.filter(l=>l.teacherId==='a');
assert.equal(pair[0].time,'09:30','Destination slot uses its existing bell time');
assert(pair[0].blockId&&pair[0].blockId!==first.blockId);
assert.equal(pair[0].blockId,pair[1].blockId);
assert.deepEqual(pair.map(l=>l.blockOffset),[0,1]);
const roommate=target.find(l=>l.slot===3&&l.teacherId==='b');
assert(Rooms.explicitlyShared(pair[1],roommate));
assert.notEqual(roommate.roomShares[0].pair,token.pair);
assert.equal(target.find(l=>l.subjectId==='online').roomId,null);
assert.equal(Engine.conflicts(next,target).length,0);
for(const d of [from,unchanged])assert.deepEqual(Engine.effectiveBetween(next,d,d),Engine.effectiveBetween(db,d,d));
assert.deepEqual(next.baseSchedule,original.baseSchedule);

const entry=ProjectModel.historyEntry('Копировать день',db,next);
ProjectModel.restoreHistory(next,entry);
assert.deepEqual(next.overrides,db.overrides);
assert.deepEqual(next.extraLessons,db.extraLessons);
ProjectModel.restoreHistory(next,entry,'after');
assert.deepEqual(next.overrides,change.overrides);
assert.deepEqual(next.extraLessons,change.extraLessons);
assert.throws(()=>DayCopy.plan(db,from,from),/разные даты/);
assert.throws(()=>DayCopy.plan(db,'2026-02-30',to),/обе даты/);
assert.throws(()=>DayCopy.plan(db,'2026-11-18',to),/нет размещённых уроков/);

const recurringShift={...db,lessons:[current],baseSchedule:{week:to,lessons:[{...current,date:'2026-11-24'}]},extraLessons:[lesson('dated-only',to,2,'b')],overrides:{}};
assert.deepEqual(Engine.effectiveBetween(recurringShift,to,to).map(l=>l.id),['dated-only'],
 'A manual dated addition must not be moved by a recurring template');
const substituted={...db,overrides:{...db.overrides,share:{substitutedTeacherId:'c',substitutionReason:'Больничный'}}};
const copied=DayCopy.plan(substituted,from,to);
const copiedState={...substituted,...copied};
assert.equal(Engine.replacementRows(copiedState,to,to).length,0);
const legacyCopies=copied.extraLessons.map(row=>row.classId==='b'?{...row,substitutedTeacherId:'c',substitutionReason:'Больничный'}:row);
const legacyState={...copiedState,extraLessons:legacyCopies};
legacyState.history=[ProjectModel.historyEntry('Скопировано расписание 16 ноября на 23 ноября',substituted,legacyState)];
assert.equal(Engine.replacementRows(legacyState,to,to).length,0,'Old copied dates are identified by their saved history');
assert.equal(Engine.replacementRows(legacyState,from,from).length,1,'The original substitute still counts on its own date');
console.log('Date copy preserves both source and base, replaces only destination, retains pairs and approved shares, and supports undo/redo');
