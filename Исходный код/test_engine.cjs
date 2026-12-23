require('./ui/studio-model.js');const E=require('./ui/engine.js'),assert=require('node:assert/strict'),fs=require('node:fs');
let db={meta:{schemaVersion:'1.0'},classes:[{id:'c1',name:'5а'}],subjects:[{id:'s1',name:'Русский язык'}],teachers:[{id:'t1',name:'Первый'},{id:'t2',name:'Второй'}],rooms:[{id:'r1',name:'1'},{id:'r2',name:'2'}],lessons:[],calendar:[],teacherSubjects:[{teacherId:'t2',subjectId:'s1'}],absences:[],overrides:{}};
const base={id:'l1',classId:'c1',date:'2026-09-21',slot:1,time:'08:30 - 09:15',subjectId:'s1',teacherId:'t1',roomId:'r1'};
db.lessons=[base,{...base,id:'l2',slot:3,time:'10:30 - 11:15',teacherId:'t2'},{...base,id:'prev',date:'2026-09-18',slot:2,time:'09:30 - 10:15'}];
assert.equal(E.validate(db),true);
assert.equal(E.pairIssues(base,{...base,id:'other'},db).length,3);
assert.equal(E.disjoint({...base,groupName:'1 подгруппа'},{...base,groupName:'2 подгруппа'},db),true);
assert.equal(E.disjoint({...base,groupName:null},{...base,groupName:'2'},db),false);
assert.equal(E.candidates(base,db)[0].teacher.id,'t2');
db.absences=[{teacherId:'t2',startDate:'2026-09-21',endDate:'2026-09-21'}];
assert.equal(E.candidates(base,db).find(c=>c.teacher.id==='t2').busy,true);
assert.equal(E.rebuild(db,'2026-09-21',['c1']).length,0);
db.absences=[];
assert.equal(E.rebuild(db,'2026-09-21',['c1'])[0].after.slot,2);
db.overrides.l1={cancelled:true};
assert.equal(E.effective(db)[0].cancelled,true);assert.equal(base.cancelled,undefined);
assert.equal(E.rebuild(db,'2026-09-21',['c1'])[0].after.slot,1);
db.overrides.l2={locked:true};assert.equal(E.rebuild(db,'2026-09-21',['c1']).length,0);
{
 const d={meta:{schemaVersion:'1.0'},classes:[{id:'c',name:'5а'}],subjects:[{id:'s',name:'Математика'}],teachers:[{id:'t',name:'Учитель',workDays:[1,2,3,4,5],allowedSlots:[1,2,3,4]}],rooms:[],calendar:[],teacherSubjects:[],absences:[],overrides:{},extraLessons:[],lessons:[]};
 const template=[1,2,3].map(i=>({id:'p'+i,classId:'c',subjectId:'s',teacherId:'t',date:'2026-09-07',slot:1,parked:true,parkingArea:'bottom'}));
 const generated=E.generateBase(d,template,{maxSlot:4,strategy:'balanced'});assert.equal(generated.patches.length,3);assert.equal(generated.unresolved.length,0);assert(generated.patches.every(p=>!p.after.parked));assert.equal(E.conflicts({...d,lessons:generated.patches.map(p=>p.after)}).length,0);
 const tight={...d,classes:[...d.classes,{id:'c2',name:'5б'}],teachers:[{...d.teachers[0],workDays:[1],allowedSlots:[1]}]},blocked=[{...template[0],id:'x1',parked:true},{...template[0],id:'x2',classId:'c2',parked:true}];assert.equal(E.generateBase(tight,blocked,{maxSlot:1,strategy:'balanced'}).unresolved.length,1);const emergency=E.generateBase(tight,blocked,{maxSlot:1,strategy:'emergency'});assert.equal(emergency.patches.length,2);assert(E.conflicts({...tight,lessons:emergency.patches.map(p=>p.after)}).some(x=>x.kind==='Учитель занят одновременно'));
 d.lessons=[{...template[0],id:'locked',date:'2026-09-21',slot:3,parked:false,locked:true},{...template[1],id:'future',date:'2026-09-22',slot:4,parked:false}];
 const model=globalThis.StudioModel,expand=model.expand;
 model.expand=(state,from,to)=>{
  assert(from&&to,'day optimization must not expand the entire school year');
  return expand(state,from,to);
 };
 try{
  const pulled=E.optimize(d,'2026-09-21',{compact:false,pullForward:true});
  assert(pulled.patches.some(p=>p.id==='future'&&p.after.date==='2026-09-21'&&p.after.slot<3));
  d.lessons.push({...d.lessons[1],id:'later-locked',slot:5,locked:true});
  assert.equal(E.optimize(d,'2026-09-21',{compact:false,pullForward:true}).patches.length,0);
  d.lessons[0].date='2026-09-20';
  d.lessons.pop();
  assert.equal(E.optimize(d,'2026-09-20',{compact:false,pullForward:true}).patches.length,0);
 }finally{model.expand=expand}
}
{
 const removed={...db,calendar:[],overrides:{},absences:[{teacherId:'t1',startDate:base.date,endDate:base.date}],
  teacherSubjects:[],preferences:{studioSuspensions:true},discardedReserveIds:['deleted'],
  lessons:[
   {...base,id:'automatic'},
   {...base,id:'manual',slot:2,parked:true,parkingArea:'side'},
   {...base,id:'deleted',slot:3},
   {...base,id:'already-cancelled',slot:4,cancelled:true}
  ]};
 const result=E.optimize(removed,base.date,{cancelUnresolved:true});
 assert.deepEqual(result.patches.map(p=>p.id),['automatic']);
 assert.equal(result.patches[0].before.suspended,true);
 assert.equal(result.patches[0].after.cancelled,true);
}
{
 const day=base.date,next=E.addDays(day,1),row=(id,slot,teacherId,options={})=>({...base,id,slot,teacherId,roomId:null,...options});
 const teacher=(id,options={})=>({id,name:id,...options});
 const absent=id=>({id:'absence-'+id,teacherId:id,startDate:day,endDate:day});
 const d={...db,calendar:[],preferences:{studioSuspensions:true},overrides:{},
  teachers:[teacher('absent'),teacher('day',{workDays:[2]}),teacher('slot',{allowedSlots:[2]}),
   teacher('limited',{maxDailyLessons:1}),teacher('free')],
  teacherSubjects:['day','slot','limited','free'].map(teacherId=>({teacherId,subjectId:base.subjectId})),
  lessons:[row('replace',1,'absent'),row('limited-load',2,'limited')],absences:[absent('absent')]};
 assert.equal(E.optimize(d,day,{compact:false}).patches[0].after.teacherId,'free');
 d.lessons.push(row('same-class-and-period',1,'day'));
 let plan=E.optimize(d,day,{compact:false});
 assert.equal(plan.patches.length,0);
 assert.deepEqual(plan.unresolved.map(x=>x.id),['replace']);
 d.lessons=[row('first',1,'day',{locked:true}),row('third',3,'day',{locked:true}),
  row('future',4,'free',{date:next})];
 d.absences=[absent('free')];
 plan=E.optimize(d,day,{compact:false,pullForward:true});
 assert.equal(plan.patches.length,0);
 assert.deepEqual(plan.gaps,[{classId:base.classId,slots:[2]}]);
 d.absences=[];
 plan=E.optimize(d,day,{compact:false,pullForward:true});
 assert.deepEqual(plan.patches.map(p=>[p.id,p.after.slot]),[['future',2]]);
 assert.deepEqual(plan.gaps,[]);
 d.lessons=[row('manual-source',5,'day'),row('pair-a',3,'free',{blockId:'pair'}),
  row('pair-b',4,'free',{blockId:'pair',blockOffset:1})];
 d.overrides={'manual-source':{teacherId:'limited',slot:6}};
 plan=E.optimize(d,day,{compact:true});
 assert.deepEqual(plan.patches,[]);
 assert.deepEqual(plan.gaps,[{classId:base.classId,slots:[5]}]);
 d.overrides['manual-source'].slot=1;
 plan=E.optimize(d,day,{compact:true});
 assert.deepEqual(plan.patches.map(p=>[p.id,p.after.slot]),[['pair-a',2],['pair-b',3]]);
 assert.deepEqual(plan.gaps,[]);
 const pending=[1,2,3].map(slot=>row('basic-'+slot,slot,'limited',{parked:true}));
 const limited=E.generateBase(d,pending,{maxSlot:4});
 const counts=new Map();
 for(const p of limited.patches)counts.set(p.after.date,(counts.get(p.after.date)||0)+1);
 assert.equal(limited.patches.length,3);
 assert([...counts.values()].every(n=>n===1));
}
let actual=JSON.parse(fs.readFileSync('seed.json','utf8'));
assert.equal(E.validate(actual),true);
assert.equal(actual.students,undefined);assert.equal(actual.documents,undefined);
const dates=['2026-09-21','2026-11-09','2027-05-17'];
const stats=dates.map(d=>{const lessons=E.effectiveBetween(actual,d,d);return {date:d,lessons:lessons.length,issues:E.conflicts(actual,lessons).length}});
const links=['classId','subjectId','teacherId','roomId'];
const sets={classId:new Set(actual.classes.map(x=>x.id)),subjectId:new Set(actual.subjects.map(x=>x.id)),teacherId:new Set(actual.teachers.map(x=>x.id)),roomId:new Set(actual.rooms.map(x=>x.id))};
for(const l of actual.baseSchedule.lessons)for(const k of links)assert(!l[k]||sets[k].has(l[k]),'Broken '+k);
console.log(JSON.stringify({engineTests:'passed',baseLessons:actual.baseSchedule.lessons.length,foreignReferences:'valid',stats},null,2));
