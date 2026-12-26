const assert=require('node:assert/strict'),fs=require('fs'),E=require('./ui/engine.js');
const real=JSON.parse(fs.readFileSync('seed.json'));
const c10=real.classes.find(c=>c.name==='10а').id,c11=real.classes.find(c=>c.name==='11').id,c10b=real.classes.find(c=>c.name==='10б').id;
const get=(classId,slot)=>real.baseSchedule.lessons.filter(l=>l.classId===classId&&l.date==='2026-09-07'&&l.slot===slot);
assert.deepEqual(E.classProfiles({classId:c10},real),['social','chemical']);
assert.deepEqual(E.classProfiles({classId:c11},real),['social','chemical','physical']);
assert.deepEqual(E.classProfiles({classId:c10b},real),[]);
const a=E.profileLines(get(c10,2),real,c10);
assert.deepEqual(a.map(x=>x.profile),['social','chemical']);
assert.equal(a[0].lesson.groupName,'Соцгум');
const b=E.profileLines(get(c11,3),real,c11);
assert.deepEqual(b.map(x=>x.profile),['social','chemical','physical']);
assert.equal(b[0].lesson.id,b[1].lesson.id); // visual repetition only, one shared lesson
assert.equal(new Set(b.map(x=>x.lesson.id)).size,2);
assert.deepEqual(E.profileLines([],real,c11),[]);
const old=get(c10,2).find(l=>l.profileAudience?.includes('chemical')),changed={...old,profileAudience:['social'],profileManual:true};
assert.deepEqual(E.profileAudience(changed,real),['social']);
assert.deepEqual(E.profileAudience({...old,profileAudience:null,groupName:'Соцгум'},real),['social']);
assert.deepEqual(E.profileAudience({...old,classId:c11,profileAudience:null,groupName:'Химбио + Физмат'},real),['chemical','physical']);
assert.deepEqual(E.profileAudience({...old,classId:c11,profileAudience:null,groupName:'СГ + ХБ + ФМ'},real),['social','chemical','physical']);
assert.deepEqual(E.profileAudience({...old,profileAudience:['social'],groupName:'Химбио'},real),['chemical']);
assert.deepEqual(E.profileAudience({...old,profileAudience:['social'],profileManual:true,groupName:'Химбио'},real),['social']);
assert.equal(E.roomOnlyChange(old,{...changed,roomId:'other'}),false);
const l={id:'a',classId:'c',subjectId:'alg',teacherId:'absent',date:'2026-09-21',slot:1,time:'08:00 - 08:45'};
const db={classes:[{id:'c',name:'5а'}],subjects:[{id:'alg',name:'Алгебра'},{id:'geom',name:'Геометрия'},{id:'bio',name:'Биология'},{id:'hist',name:'История России. Всеобщая история'},{id:'soc',name:'Обществознание'},{id:'prob',name:'Вероятность и статистика'},{id:'stat',name:'Медицинская статистика'}],
 teachers:['absent','same','related','unrelated','history','social','probability','medical'].map(id=>({id,name:id})),
 teacherSubjects:[['absent','alg'],['same','alg'],['related','geom'],['unrelated','bio'],['history','hist'],['social','soc'],['probability','prob'],['medical','stat']].map(([teacherId,subjectId])=>({teacherId,subjectId})),
 lessons:[l],absences:[{teacherId:'absent',startDate:l.date,endDate:l.date}],overrides:{},calendar:[]};
let cand=E.candidates(l,db);
assert.deepEqual(cand.map(x=>x.teacher.id),['same','probability','related']);
assert.equal(cand[0].subject,true);assert.equal(cand[1].related,true);
assert(cand[2].qualification.includes('Геометрия'));
assert.deepEqual(E.candidates({...l,subjectId:'hist'},db).map(x=>x.teacher.id),['history','social']);
assert.equal(E.optimize(db,l.date,{compact:false}).patches[0].after.teacherId,'same');
db.absences.push({teacherId:'same',startDate:l.date,endDate:l.date});
assert.equal(E.optimize(db,l.date,{compact:false}).patches[0].after.teacherId,'probability');
assert.equal(E.optimize(db,l.date,{compact:false,allowRelated:false}).unresolved.length,1);
db.absences.push(...['related','probability'].map(teacherId=>({teacherId,startDate:l.date,endDate:l.date})));
assert.equal(E.optimize(db,l.date,{compact:false,allowOther:true}).patches.length,0);
assert.equal(E.optimize(db,l.date,{compact:false,cancelUnresolved:true}).patches[0].after.cancelled,true);
db.absences=[];db.lessons.push({...l,id:'busy',teacherId:'same',classId:'other'});
assert.equal(E.candidates(l,db).find(x=>x.teacher.id==='same').busy,true);
assert.equal(E.subjectFamily('Медицинская статистика'),null);
const M=require('./ui/project-model.js');
const subjectDb={...structuredClone(db),
 courses:[{id:'new',teacherId:'history',classId:'c',subjectId:'bio',weeklyHours:1}],
 baseSchedule:{week:'2026-09-21',lessons:[]},
 teacherSubjects:[{teacherId:'history',subjectId:'hist'}]};
assert.deepEqual(E.candidates({...l,subjectId:'hist'},subjectDb),[],'old qualifications leaked into current workload');
assert.deepEqual(E.candidates({...l,subjectId:'bio'},subjectDb).map(c=>c.teacher.id),['history']);
M.removeCourse(subjectDb,'new');
assert.deepEqual(E.candidates({...l,subjectId:'bio'},subjectDb),[],'deleting the last course left a candidate');
const cancelled={...l,cancelled:true,suspended:true,parked:true};
assert.equal(E.candidates(cancelled,db).find(c=>c.teacher.id==='same').busy,true,'a cancelled lesson still needs a free substitute');
const dated={...l,id:'base@2026-09-21'};
const recurring={...db,lessons:[],overrides:{},baseSchedule:{week:l.date,lessons:[{...l,id:'base'}]}};
const replacement=E.replacementLesson({...dated,cancelled:true},'related',recurring);
const result=E.patchedDB(recurring,[{id:dated.id,before:dated,after:replacement}]);
assert.equal(result.extraLessons.length,0);
assert.equal(E.effectiveRows(result,l.date,l.date).filter(x=>x.id===dated.id).length,1);
require('./ui/room-engine.js');
const simultaneous={...l,id:'already-teaching',classId:'c2',teacherId:'same',roomId:'r1'};
const removed={...l,roomId:'r1',blockId:'paired',blockOffset:0,blockLength:2};
const sameTime={...db,classes:[...db.classes,{id:'c2',name:'5б'}],rooms:[{id:'r1',name:'12'}],
 lessons:[removed,simultaneous],overrides:{},absences:[{id:'out',teacherId:'absent',date:l.date}],
 preferences:{studioSuspensions:true,roomPolicy:{enabled:true,pool:['r1'],teacherRules:{same:{mode:'fixed',rooms:['r1']}}}}};
const busyCandidate=E.candidates(removed,sameTime).find(x=>x.teacher.id==='same');
assert.deepEqual(busyCandidate.availability.occupied.map(x=>x.id),['already-teaching']);
const direct=E.directReplacementPatches(sameTime,[{id:l.id,before:removed,after:E.replacementLesson(removed,'same',sameTime)}]);
assert.equal(direct[0].after.roomId,null);
assert.equal(direct[0].after.roomDisplaced,true);
assert.equal(direct[0].after.blockId,null);
const combined=E.effectiveBetween(E.patchedDB(sameTime,direct),l.date,l.date);
assert.deepEqual(combined.map(row=>[row.teacherId,row.slot,row.roomId,row.suspended]),[['same',1,null,false],['same',1,'r1',false]]);
const overlap=E.newIssues(sameTime,direct);
assert.deepEqual(overlap.map(issue=>issue.kind),['Учитель занят одновременно']);
assert(E.directReplacementIssue(overlap[0],direct,sameTime));
assert(!E.directReplacementIssue({kind:'Кабинет занят одновременно',lessonIds:[l.id,simultaneous.id]},direct,sameTime));
const classLesson={...l,id:'same-class-group',teacherId:'related',groupName:'1-я подгруппа'};
const overlappingClass={...sameTime,lessons:[...sameTime.lessons,classLesson]};
const classPlan=E.directReplacementPatches(overlappingClass,[{id:l.id,before:removed,after:E.replacementLesson(removed,'same',overlappingClass)}]);
const classIssue=E.newIssues(overlappingClass,classPlan).find(i=>i.kind==='Пересечение класса / состава подгрупп');
assert(classIssue?.lessonIds.includes(classLesson.id));
assert(E.directReplacementIssue(classIssue,classPlan,overlappingClass));
assert(!E.directReplacementIssue({...classIssue,lessonIds:[classLesson.id,simultaneous.id]},classPlan,overlappingClass));
const freePlan=E.directReplacementPatches(overlappingClass,[{
 id:l.id,before:removed,after:E.replacementLesson(removed,'probability',overlappingClass)
}]);
assert(freePlan[0].after.placementForced);
const freeIssues=E.newIssues(overlappingClass,freePlan);
assert.deepEqual(freeIssues.map(issue=>issue.kind),['Пересечение класса / состава подгрупп']);
assert(E.directReplacementIssue(freeIssues[0],freePlan,overlappingClass));
sameTime.absences.push({id:'also-out',teacherId:'same',date:l.date});
const absentReplacement=E.directReplacementPatches(sameTime,direct);
assert.deepEqual(absentReplacement[0].after.absenceReturnIds,['also-out']);
assert(!E.effectiveRows(E.patchedDB(sameTime,absentReplacement),l.date,l.date).find(row=>row.id===l.id).suspended);
assert.deepEqual(E.replacementPeriod('2026-12-31','week'),{start:'2026-12-28',end:'2027-01-03'});
assert.deepEqual(E.replacementPeriod('2028-02-06','month'),{start:'2028-02-01',end:'2028-02-29'});
const journal={...recurring,meta:{academicYear:'2026-2027'},overrides:{
 'base@2026-09-21':{teacherId:'same',substitutedTeacherId:'absent'},
 'base@2026-09-28':{date:'2026-10-01',teacherId:'related',substitutionReason:'Замена вручную'},
 'base@2026-10-05':{teacherId:'same',substitutedTeacherId:'absent',cancelled:true},
 'base@2026-10-12':{teacherId:'same',substitutedTeacherId:'absent',parked:true},
 'base@2026-10-19':{teacherId:'absent',substitutedTeacherId:'absent'},
 'base@2026-10-26':{teacherId:'same'}
}};
assert.deepEqual(E.replacementRows(journal,'2026-10-01','2026-10-01').map(x=>[x.lesson.id,x.original]),[['base@2026-09-28','absent']]);
assert.deepEqual(E.replacementRows(journal,null,null).map(x=>x.lesson.id).sort(),['base@2026-09-21','base@2026-09-28']);
const legacyTemplate={...journal,overrides:{},baseSchedule:{
 ...journal.baseSchedule,
 lessons:journal.baseSchedule.lessons.map(row=>({...row,teacherId:'same',substitutedTeacherId:'absent',substitutionReason:'Больничный'}))
}};
assert.deepEqual(E.replacementRows(legacyTemplate,null,null),[],
 'A recurring timetable change must not print as a series of dated substitutions');
const datedReport={...journal,overrides:{
 'base@2026-09-21':{teacherId:'same',substitutedTeacherId:'absent',replacementTeacherId:'same',replacementMethod:'automatic'},
 'base@2026-09-28':{teacherId:'related',substitutedTeacherId:'absent',replacementTeacherId:'same',replacementMethod:'automatic'}
}};
assert.deepEqual(E.replacementRows(datedReport,null,null).map(x=>x.lesson.date),['2026-09-21'],
 'Replacing the active teacher by an unrelated edit supersedes an old substitution');
const classAbsent={...datedReport,absences:[{classId:l.classId,date:'2026-09-21'}]};
assert.equal(E.replacementRows(classAbsent,null,null).length,0,
 'A class that is absent cannot have a printed replacement');
console.log('Profile mapping, empty lanes, shared lessons, subject-only replacements, absences and optimizer: passed');
