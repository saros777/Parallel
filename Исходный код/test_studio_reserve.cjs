const assert=require('node:assert/strict');
const Reserve=require('./ui/studio-reserve.js');
const E=require('./ui/engine.js');
const PM=require('./ui/project-model.js');

const day='2026-09-07',next='2026-09-14';
const lesson=(id,slot,props={})=>({id,slot,date:day,classId:'class',subjectId:'subject',teacherId:'teacher',...props});
const park=(reserveCategory)=>({parked:true,parkingArea:'side',reserveCategory});
const db={
 meta:{academicYear:'2026-2027'},
 preferences:{studioSuspensions:true},classes:[{id:'class'}],teachers:[{id:'teacher'},{id:'leave-teacher'}],rooms:[],
 lessons:[
  lesson('removed',1,park()),lesson('moves',2,park('moves')),
  lesson('occupant',2),lesson('sick',3),lesson('leave',4,{teacherId:'leave-teacher'}),
  lesson('later',1,{...park('leave'),date:next}),lesson('bottom',5,{parked:true,parkingArea:'bottom'}),
  lesson('pair-a',6,{...park('removed'),blockId:'pair',blockLength:2,blockOffset:0}),
  lesson('pair-b',7,{...park('removed'),blockId:'pair',blockLength:2,blockOffset:1}),
  lesson('pair-occupant',7)
 ],
 overrides:{},extraLessons:[],absences:[
  {id:'a1',teacherId:'teacher',startDate:day,endDate:day,startSlot:3,endSlot:3,reason:'Больничный'},
  {id:'a2',teacherId:'leave-teacher',startDate:day,endDate:day,reason:'Отгул'}
 ]
};
const listed=scope=>Object.fromEntries(Reserve.rows(db,scope,day).map(l=>[l.id,Reserve.category(l,db)]));
assert.deepEqual(listed('week'),{'removed':'removed','moves':'moves','sick':'sick','leave':'moves','pair-a':'removed','pair-b':'removed'});
assert.deepEqual(listed('all'),{...listed('week'),later:'leave'});
for(const reason of ['Мероприятие','Поручение','Командировка']){
 const marked={...db,absences:[{...db.absences[1],reason}]};
 assert.equal(Reserve.category(E.effective(marked).find(l=>l.id==='leave'),marked),'removed');
}
const overlap={...db,overrides:{},absences:[...db.absences,
 {id:'a3',teacherId:'leave-teacher',startDate:day,endDate:next,reason:'Отгул'},
 {id:'a4',classId:'class',startDate:day,endDate:day,startSlot:4,endSlot:4,reason:'Экскурсия'}
]};
const overlapping=()=>E.effective(overlap).find(l=>l.id==='leave');
assert.equal(Reserve.rows(overlap,'week',day).filter(l=>l.id==='leave').length,1);
assert.equal(Reserve.category(overlapping(),overlap),'removed');
assert.equal(E.classAbsenceFor(overlapping(),overlap).id,'a4');
assert.equal(Reserve.category({...overlapping(),absenceReturnFor:'a4'},overlap),'moves');
overlap.overrides.leave={absenceReturnFor:'a2'};
assert(overlapping().suspended);
overlap.overrides.leave.absenceReturnIds=['a3','a4'];
assert(!overlapping().suspended);
delete overlap.overrides.leave;
overlap.absences=overlap.absences.filter(a=>a.id!=='a2');
assert(overlapping().suspended);
overlap.absences=overlap.absences.filter(a=>a.id!=='a4');
assert(overlapping().suspended);
assert.equal(Reserve.category(overlapping(),overlap),'moves');
const before=structuredClone(db);
const week=Reserve.rows(db,'week',day);
const afterWeek={...db,discardedReserveIds:Reserve.discardedIds(db,week)};
assert.deepEqual(Reserve.rows(afterWeek,'week',day),[]);
assert.deepEqual(Reserve.rows(afterWeek,'all',day).map(l=>l.id),['later']);
assert.deepEqual(E.effectiveRows(afterWeek,day,day).map(l=>l.id),['occupant','bottom','pair-occupant']);
const afterAll={...afterWeek,discardedReserveIds:Reserve.discardedIds(afterWeek,Reserve.rows(afterWeek,'all',day))};
assert.deepEqual(Reserve.rows(afterAll,'all',day),[]);
assert.deepEqual(E.effective(afterAll).map(l=>l.id),['occupant','bottom','pair-occupant']);
assert.deepEqual(afterAll.absences,before.absences);
assert.deepEqual(Reserve.discardedIds(afterAll,week),afterAll.discardedReserveIds);
assert.deepEqual(before,db);

// Removing a single occurrence survives undo of the operation that parked it.
const history=PM.historyEntry('Снятие',{overrides:{}},{overrides:{'pair-b':park('removed')}});
db.overrides={'pair-b':park('removed')};
db.discardedReserveIds=Reserve.discardedIds(db,[db.lessons.find(l=>l.id==='pair-b')]);
PM.restoreHistory(db,history);
assert(!E.effective(db).some(l=>l.id==='pair-b'));
assert.equal(E.effectiveBetween(db,day,day).find(l=>l.id==='pair-a').blockId,null);
assert(E.effective({...db,basePreview:true}).some(l=>l.id==='pair-b'));
assert(Reserve.rows(db,'week',day).some(l=>l.id==='pair-a'));

// Moving a generated reserve card from another week must survive a date-sliced
// query (the grid and print/export read date slices).
const recurring={...db,lessons:[],discardedReserveIds:[],absences:[],baseSchedule:{week:day,lessons:[lesson('generated',2)]},
 overrides:{['generated@'+day]:{date:next,slot:8}}};
const moved=E.effectiveBetween(recurring,next,next).filter(l=>l.id==='generated@'+day);
assert.equal(moved.length,1);
assert.equal(moved[0].slot,8);
assert(!E.effectiveBetween(recurring,day,day).length);
console.log('Dated reserve: sections, weekly and full bulk deletion, permanent single-slot deletion, block survivor and cross-week projection passed');
