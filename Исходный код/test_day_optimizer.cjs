const assert=require('node:assert/strict');
require('./ui/studio-model.js');
require('./ui/room-engine.js');
const E=require('./ui/engine.js');
const date='2026-12-24';
const teacher=(id,extra={})=>({id,name:id,...extra});
const row=(id,slot,teacherId,extra={})=>({id,slot,teacherId,classId:'1',subjectId:'s',date,...extra});
const absent=teacherId=>({id:'abs-'+teacherId,teacherId,date});
const fixture=(lessons,teachers)=>({
 classes:[{id:'1',name:'10а'},{id:'2',name:'9б'},{id:'3',name:'8а'}],
 subjects:['s','x','y'].map(id=>({id,name:id})),teachers,lessons,
 preferences:{studioSuspensions:true},rooms:[],absences:[],overrides:{},extraLessons:[]
});
{
 // Filling 2 with the final lesson is illegal. 1 → 2 and 4 → 1 together work.
 const db=fixture([row('a',1,'a'),row('b',3,'b',{locked:true}),row('c',4,'c')],
  [teacher('a',{allowedSlots:[1,2]}),teacher('b'),teacher('c',{allowedSlots:[1,4]})]);
 const before=JSON.stringify(db);
 const result=E.optimize(db,date);
 assert.equal(JSON.stringify(db),before);
 assert.deepEqual(result.gaps,[]);
 assert.deepEqual(Object.fromEntries(result.patches.map(p=>[p.id,p.after.slot])),{a:2,c:1});
 const next=E.patchedDB(db,result.patches);
 assert.deepEqual(E.optimize(next,date).patches,[]);
 assert.deepEqual(E.conflicts(next),[]);
 db.absences=[{...absent('a'),startSlot:2,endSlot:2}];
 assert.deepEqual(E.optimize(db,date).patches,[]);
}
{
 const db=fixture([row('a',1,'out',{groupName:'1 группа'}),row('b',1,'other',{groupName:'2 группа'})],
  [teacher('out'),teacher('other')]);
 db.absences=[absent('out')];
 const plan=E.optimize(db,date);
 assert.deepEqual(plan.patches,[],'never assign another card to an occupied teacher');
 assert.equal(plan.unresolved.length,1);
 db.groups=['g1','g2'].map(id=>({id,classId:'1',subjectId:'s'}));
 db.lessons.forEach((l,i)=>Object.assign(l,{groupId:'g'+(i+1),profileManual:true,profileAudience:['social']}));
 assert.equal(E.disjoint(...db.lessons,db),false);
 db.lessons[1].profileAudience=['chemical'];
 assert.equal(E.disjoint(...db.lessons,db),true);
}
{
 const db=fixture([row('manual',2,'absent'),row('first',1,'other')],[teacher('absent'),teacher('other')]);
 db.overrides.manual={slot:5};
 db.absences=[absent('absent')];
 const result=E.optimize(db,date,{compact:true,cancelUnresolved:true});
 assert.deepEqual(result.patches,[]);
 assert.equal(result.unresolved[0].id,'manual');
 assert.match(result.unresolved[0].reason,/вручную/);
}
{
 // Two teachers for each vacancy. A first-available solution misses one.
 const db=fixture([row('s',2,'out'),row('x',2,'out',{subjectId:'x',classId:'2'}),
  row('y',2,'out',{subjectId:'y',classId:'3'})],['out','a','b','c'].map(id=>teacher(id)));
 db.absences=[absent('out')];
 db.teacherSubjects=[['s','a'],['s','c'],['x','a'],['x','b'],['y','a'],['y','b']].map(([subjectId,teacherId])=>({subjectId,teacherId}));
 const options={compact:false,cancelUnresolved:true};
 const plan=E.optimize(db,date,options);
 assert.equal(plan.patches.length,3);
 assert(plan.patches.every(p=>!p.after.cancelled));
 assert.equal(plan.patches.find(p=>p.id==='s').after.teacherId,'c');
 const next=E.patchedDB(db,plan.patches);
 assert.deepEqual(E.conflicts(next),[]);
 assert.deepEqual(E.optimize(next,date,options).patches,[]);
}
{
 const db=fixture([row('first',4,'a',{locked:true}),row('next',2,'b',{date:'2026-12-25'})],
  [teacher('a'),teacher('b',{availability:{4:[1],5:[2]}})]);
 const options={pullForward:true,compact:false};
 assert.deepEqual(E.optimize(db,date,options).patches,[],'an early pull must not introduce a new gap');
 db.teachers[1].availability[4]=[1,3];
 assert.equal(E.optimize(db,date,options).patches[0].after.slot,3);
 db.teachers[1].maxDailyLessons=1;
 db.lessons.push(row('unselected',5,'b',{classId:'2'}));
 assert.deepEqual(E.optimize(db,date,{...options,classIds:['1']}).patches,[]);
}
console.log('Day optimizer: linked moves, capacity, occupied groups, profiles, manual work and repeat calculation passed.');
