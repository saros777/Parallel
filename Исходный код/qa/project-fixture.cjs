// Full-size fictional timetable for Windows startup, update and save tests.
const fs=require('fs');
const classes=Array.from({length:25},(_,i)=>({id:'class-'+i,name:'Класс '+(i+1),grade:1+i%11}));
const teachers=Array.from({length:42},(_,i)=>({id:'teacher-'+i,name:'Учитель '+(i+1)}));
const rooms=Array.from({length:29},(_,i)=>({id:'room-'+i,name:String(i+1)}));
const subjects=['Математика','Русский язык','История','Информатика'].map((name,i)=>({id:'subject-'+i,name,abbreviation:name.slice(0,4)}));
const days=['2026-09-21','2026-09-22','2026-09-23','2026-09-24','2026-09-25'];
const lessons=[];
for(const [day,date] of days.entries()){
 for(const [index,group] of classes.entries()){
  for(let slot=1;slot<=7;slot++){
   const teacher=teachers[(index+day+slot)%teachers.length];
   const subject=subjects[(index+day+slot)%subjects.length];
   lessons.push({id:'test-'+day+'-'+index+'-'+slot,classId:group.id,teacherId:teacher.id,subjectId:subject.id,roomId:rooms[index].id,date,slot});
  }
 }
}
const db={meta:{schemaVersion:'1.0',school:'Демонстрационная школа',projectName:'Учебный пример',academicYear:'2026-2027',subjectCatalogRevision:2,demo:true},
 classes,teachers,rooms,subjects,lessons:[],courses:[],groups:[],periods:[],calendar:[],calls:[],teacherSubjects:[],extraLessons:[],absences:[],history:[],
 overrides:{},baseSchedule:{week:days[0],lessons},preferences:{studioSuspensions:true}};
fs.writeFileSync(process.argv[2],JSON.stringify(db));
