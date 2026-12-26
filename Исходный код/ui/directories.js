/* Editable linked school directories; IDs remain stable across all views. */
const directoryNames={classes:'Классы',groups:'Подгруппы / профили',teachers:'Учителя',rooms:'Кабинеты',subjects:'Предметы'};
let studioDirectory='classes',studioSearch='';
function directoryHead(c){return db.teachers.find(t=>t.id===c.classHeadId)?.name||c.classHeadName||'—'}
function directoryHours(subjectId,teacherId){return db.courses.filter(c=>(!subjectId||c.subjectId===subjectId)&&(!teacherId||c.teacherId===teacherId)&&(!subjectId||c.teacherId||!db.courses.some(x=>x.classId===c.classId&&x.subjectId===c.subjectId&&x.teacherId))).reduce((n,c)=>n+(+c.weeklyHours||0),0)}
function directorySlots(t){return t.allowedSlots?.join(', ')||'Любые'}
function directoryRoomLabel(id){const name=roomName(id),number=PrintTools.roomNumber(name);return number==='—'?name:number}
function directoryRoom(c){
 const policy=settings.roomPolicy,id=c.homeRoomId||policy?.classRooms?.[c.id]?.[0];
 if(!id)return '—';
 return directoryRoomLabel(id)+(policy?.classLocks?.[id]===c.id?' · только этому классу':'');
}
function directorySubjectRoom(id){
 const rule=settings.roomPolicy?.subjectRules?.[id];
 if(rule?.mode==='fixed')return directoryRoomLabel(rule.roomId);
 return rule?.mode==='none'?'Без кабинета':'Автоподбор';
}
function directoryFixedRoomTeachers(roomId){
 const policy=settings.roomPolicy||{};
 return db.teachers.filter(t=>{const rule=policy.teacherRules?.[t.id];return rule?rule.mode==='fixed'&&rule.rooms?.[0]===roomId:policy.teacherRooms?.[t.id]===roomId});
}
renderDirectory=function(){
 $('#heading-actions').innerHTML=`<button id="directory-add" class="primary">Добавить</button>`;
 $('#controls').innerHTML=`<div class="directory-tabs">${Object.entries(directoryNames).map(([k,n])=>`<button data-dir-tab="${k}" class="${studioDirectory===k?'primary':''}">${n}</button>`).join('')}</div>`;
 const rows=db[studioDirectory].filter(x=>!studioSearch||[x.name,x.shortName,lookup('classes',x.classId)?.name].join(' ').toLowerCase().includes(studioSearch.toLowerCase()));
 const columns={classes:['Класс','Количество','Классный руководитель','Закреплённый кабинет'],groups:['Класс','Название подгруппы / профиля','Предмет деления','Уровень'],teachers:['ФИО','Сокращение','Цвет','Нагрузка, ч/нед.','Рабочие дни','Разрешённые уроки'],rooms:['Номер','Название','Вместимость','Закреплённый учитель'],subjects:['Название','Сокращение','Всего часов в неделю','Кабинет']}[studioDirectory];
 function cells(x){
  if(studioDirectory==='classes')return [x.name,x.pupilCount??x.sourcePupilCount??0,directoryHead(x),directoryRoom(x)];
  if(studioDirectory==='groups')return [lookup('classes',x.classId)?.name||'—',x.name,lookup('subjects',x.subjectId)?.name||'—',x.level||'Базовый'];
  if(studioDirectory==='teachers')return [x.name,studioTeacher(x.id),{color:x.color||W.teacherColor(x.id,db)},directoryHours(null,x.id),(x.workDays||[1,2,3,4,5]).map(d=>days[d]).join(', '),directorySlots(x)];
  if(studioDirectory==='rooms'){
   const {number,title}=ProjectModel.roomDetails(x);
   return [number||'—',title||'—',x.capacity??'—',directoryFixedRoomTeachers(x.id).map(t=>studioTeacher(t.id)).join(', ')||'—'];
  }
  return [x.name,settings.labels[x.id]||x.abbreviation||'—',directoryHours(x.id),directorySubjectRoom(x.id)];
 }
 $('#view').innerHTML=`<div class="directory-tools"><input id="studio-directory-search" type="search" placeholder="Поиск" aria-label="Поиск по справочнику" value="${h(studioSearch)}"><span class="hint">${rows.length} записей · изменения сохраняются автоматически</span></div><div class="table-wrap"><table class="data-table directory-editor-table"><thead><tr>${columns.map(c=>`<th>${c}</th>`).join('')}<th></th></tr></thead><tbody>${rows.map(x=>`<tr>${cells(x).map(v=>`<td>${v&&typeof v==='object'?`<span class="color-chip" style="background:${h(v.color)}" aria-label="Цвет учителя"></span>`:h(v)}</td>`).join('')}<td><button data-dir-edit="${h(x.id)}">Изменить</button> <button data-dir-delete="${h(x.id)}" aria-label="Удалить ${h(x.name)}">Удалить</button></td></tr>`).join('')}</tbody></table></div>`;
 $$('[data-dir-tab]').forEach(b=>b.onclick=()=>{studioDirectory=b.dataset.dirTab;studioSearch='';render()});
 $('#directory-add').onclick=()=>editDirectory(studioDirectory);
 $$('[data-dir-edit]').forEach(b=>b.onclick=()=>editDirectory(studioDirectory,b.dataset.dirEdit));
 $$('[data-dir-delete]').forEach(b=>b.onclick=()=>deleteDirectory(studioDirectory,b.dataset.dirDelete));
 $('#studio-directory-search').oninput=e=>{studioSearch=e.target.value;const pos=e.target.selectionStart;renderDirectory();$('#studio-directory-search').focus();$('#studio-directory-search').setSelectionRange(pos,pos)};
};
function deleteDirectory(kind,id){
 const row=lookup(kind,id);
 if(!row)return;
 if(kind==='groups'&&db.groups.some(g=>g.memberGroupIds?.includes(id))){
  message('Подгруппа используется в объединении. Сначала измените назначение объединённой группы.');
  return;
 }
 const effect={
  classes:'Будут удалены уроки, подгруппы, нагрузка и отметки об отсутствии этого класса.',
  subjects:'Будут удалены уроки и нагрузка по этому предмету. Правило кабинета предмета будет снято.',
  groups:'Будут удалены уроки и нагрузка этой подгруппы.',
  teachers:'Уроки и нагрузка сохранятся без назначения учителя. Его отсутствия и закрепления кабинетов будут сняты.',
  rooms:'Назначения и закрепления этого кабинета будут сняты. Уроки сохранятся.'
 }[kind];
 dialog('Удалить запись?',`<p><strong>${h(row.name)}</strong></p><p>${effect}</p><p class="hint">Действие можно отменить в истории изменений.</p>`,[
  {text:'Отмена',action:()=>$('#dialog').close()},
  {text:'Удалить',class:'danger',action:()=>{
   $('#dialog').close();
   transact('Удаление из справочника · '+row.name,()=>{
    const work={...db,preferences:settings};
    ProjectModel.removeDirectory(work,kind,id);
    Object.assign(db,work);
    if(kind==='classes'){
     if(classFilter===id)classFilter='';
     if(coverClass===id)coverClass='';
     selectedClasses?.delete(id);
     if(directoryCourseClass===id)directoryCourseClass='';
    }
    if(kind==='teachers'){
     if(teacherFilter===id)teacherFilter='';
     if(coverTeacher===id)coverTeacher='';
     if(directoryCourseTeacher===id)directoryCourseTeacher='';
    }
   },studioHistoryScope(),['lessons','calendar','calls','discardedReserveIds']);
  }}
 ]);
}
function dirInput(key,title,value='',type='text',extra=''){return `<label>${title}<input id="dir-${key}" type="${type}" value="${h(value)}" ${extra}></label>`}
function dirSelect(key,title,rows,current,empty){return `<label>${title}<select id="dir-${key}">${options(rows,current,empty)}</select></label>`}
function editDirectory(kind,id=null,initial={},back=null){
 const old=id?db[kind].find(x=>x.id===id):{id:'local-'+crypto.randomUUID(),...initial};if(!old)return;
 const val=k=>$('#dir-'+k).value.trim(),policy=settings.roomPolicy||{},roomRule=policy.teacherRules?.[old.id]||{mode:'preferred',rooms:policy.teacherRooms?.[old.id]?[policy.teacherRooms[old.id]]:[],forbidden:[]},roomNumbers=ids=>(ids||[]).map(x=>PrintTools.roomNumber(roomName(x))).filter(Boolean).join(', ');let body='',selectedTeacherRule=null;
 const previousClassRoom=old.homeRoomId||policy.classRooms?.[old.id]?.[0]||null;
 if(kind==='classes')body=dirInput('name','Название класса',old.name)+dirInput('count','Количество учеников',old.pupilCount??old.sourcePupilCount??0,'number','min="0" max="100"')+dirSelect('head','Классный руководитель',db.teachers,old.classHeadId||db.teachers.find(t=>t.name===old.classHeadName)?.id,'Не назначен')+dirSelect('room','Закреплённый кабинет',db.rooms,previousClassRoom,'Не закреплён');
 if(kind==='groups')body=dirSelect('class','Класс',db.classes,old.classId)+dirInput('name','Название подгруппы / профиля',old.name)+dirInput('short','Краткое название',old.shortName)+dirSelect('subject','Предмет деления',db.subjects,old.subjectId,'Для любого предмета')+dirInput('level','Уровень',old.level||'Базовый');
 if(kind==='teachers')body=dirInput('name','ФИО',old.name)+dirInput('short','Фамилия и инициалы',old.shortName||short(old.name||''))+dirInput('color','Цвет карточек',old.color||'#91b4dd','color')+dirInput('slots','Разрешённые уроки (например, 3-5 или 1, 3, 5)',old.allowedSlots?.join(', ')||'1-8')+`<div class="full"><p>Рабочие дни</p><div class="week-days">${[1,2,3,4,5,6,0].map(d=>`<label><input type="checkbox" data-work-day="${d}" ${(old.workDays||[1,2,3,4,5]).includes(d)?'checked':''}>${days[d]}</label>`).join('')}</div></div><label>Правило кабинета<select id="dir-room-mode"><option value="preferred" ${roomRule.mode!=='fixed'?'selected':''}>Приоритетный порядок</option><option value="fixed" ${roomRule.mode==='fixed'?'selected':''}>Строго один кабинет</option></select></label>${dirInput('room-priority','Кабинеты по приоритету',roomNumbers(roomRule.rooms),'text','placeholder="Например: 2, 3, 15"')}${dirInput('room-forbidden','Запрещённые кабинеты',roomNumbers(roomRule.forbidden),'text','placeholder="Например: 8, 9"')}<p class="hint full">Пустые поля необязательны. Приоритет задаётся слева направо. Автоподбор старается не переводить учителя между кабинетами в течение дня.</p>`;
 if(kind==='rooms'){
  const {number,title}=ProjectModel.roomDetails(old);
  body=dirInput('number','Номер кабинета',number)+dirInput('name','Название кабинета',title)+dirInput('capacity','Вместимость',old.capacity??0,'number','min="0" max="1000"')+dirSelect('teacher','Строго закреплённый учитель',db.teachers,directoryFixedRoomTeachers(old.id)[0]?.id,'Не закреплён');
 }
 if(kind==='subjects'){
  const rule=policy.subjectRules?.[old.id],current=rule?.mode==='fixed'?'room:'+rule.roomId:rule?.mode==='none'?'none':'auto';
  const choices=[{id:'auto',name:'Подбирать автоматически'},{id:'none',name:'Без кабинета'},...db.rooms.map(r=>({id:'room:'+r.id,name:r.name}))];
  body=dirInput('name','Название предмета',old.name)+dirInput('short','Сокращение',settings.labels[old.id]||old.abbreviation)+dirSelect('subject-room','Кабинет предмета',choices,current);
 }
 let extra='';
 if(kind==='classes')extra=`<label class="checkbox-line"><input id="dir-room-exclusive" type="checkbox" ${previousClassRoom&&policy.classLocks?.[previousClassRoom]===old.id?'checked':''}> Кабинет доступен только этому классу</label>`;
 if(kind==='classes'&&id){const gs=db.groups.filter(g=>g.classId===id);extra+=`<div class="inline-tools"><h3>Подгруппы / профили</h3><button id="dir-add-group">Добавить подгруппу</button></div><table class="teacher-courses">${gs.map(g=>`<tr><td>${h(g.name)}</td><td>${h(lookup('subjects',g.subjectId)?.name)}</td><td><button data-edit-group="${g.id}">Изменить</button></td></tr>`).join('')}</table>`}
 if(kind==='teachers'&&id){const cs=db.courses.filter(c=>c.teacherId===id);extra=`<div class="inline-tools"><h3>Уроки / нагрузка: ${directoryHours(null,id)} ч/нед.</h3><button id="dir-add-course">Добавить урок</button></div><p class="hint">Новый урок появится в нижней области основного расписания. Длина 2 — блок из двух последовательных уроков.</p><table class="teacher-courses"><thead><tr><th>Предмет</th><th>Класс / подгруппа</th><th>В неделю</th><th>Длина</th><th></th></tr></thead>${cs.map(c=>`<tr><td>${h(lookup('subjects',c.subjectId)?.name)}</td><td>${h(lookup('classes',c.classId)?.name)} ${h(c.groupName||'Весь класс')}</td><td>${+c.weeklyHours||0}</td><td>${c.length||1}</td><td><button data-edit-course="${c.id}">Изменить</button></td></tr>`).join('')}</table>`}
 dialog((id?'Изменить: ':'Добавить: ')+(directoryNames[kind]||kind),`<div class="directory-form">${body}</div>${extra}<p id="dir-error" class="error" role="alert"></p>`,[{text:'Отмена',action:()=>back?back():$('#dialog').close()},{text:'Сохранить',class:'primary',action:()=>{
  try{
   const next={...old,studioEdited:true,name:kind==='classes'?classLabel(val('name')):val('name')};
   if(kind==='rooms'){
    Object.assign(next,ProjectModel.roomRecord(val('number'),val('name')));
    if(next.number&&next.number!==ProjectModel.roomDetails(old).number&&db.rooms.some(r=>r.id!==old.id&&ProjectModel.roomDetails(r).number.toLowerCase()===next.number.toLowerCase()))throw Error('Кабинет с таким номером уже существует');
   }
   if(!next.name)throw Error('Укажите название / ФИО');
   if(kind!=='groups'&&db[kind].some(x=>x.id!==old.id&&x.name.toLowerCase()===next.name.toLowerCase()))throw Error('Такая запись уже существует');
   let exclusiveRoom=false,subjectRoomRule=null;
   if(kind==='classes'){
    const n=+val('count'),homeRoomId=val('room')||null,locks=policy.classLocks||{};
    if(!Number.isInteger(n)||n<0||n>100)throw Error('Количество от 0 до 100');
    exclusiveRoom=!!homeRoomId&&$('#dir-room-exclusive').checked;
    const owner=homeRoomId&&Object.hasOwn(locks,homeRoomId)?locks[homeRoomId]:null;
    if(owner&&owner!==next.id&&(exclusiveRoom||homeRoomId!==previousClassRoom))throw Error('Кабинет доступен только классу '+(lookup('classes',owner)?.name||owner));
    Object.assign(next,{pupilCount:n,sourcePupilCount:n,grade:parseInt(next.name)||1,classHeadId:val('head')||null,classHeadName:lookup('teachers',val('head'))?.name||'',homeRoomId});
   }
   if(kind==='groups'){
    if(!lookup('classes',val('class'))||val('subject')&&!lookup('subjects',val('subject')))throw Error('Выберите класс и проверьте предмет деления');
    const classId=val('class'),subjectId=val('subject')||null;
    const title=name=>name.trim().toLocaleLowerCase('ru').replace(/\s+/g,' ');
    const same=old.classId===classId&&(old.subjectId||null)===subjectId&&title(old.name||'')===title(next.name);
    if(!same&&db.groups.some(g=>g.id!==old.id&&g.classId===classId&&(g.subjectId||null)===subjectId&&title(g.name)===title(next.name)))
     throw Error('Такая подгруппа уже есть для этого класса и предмета. Выберите её в карточке урока.');
    if((old.classId!==classId||(old.subjectId||null)!==subjectId)&&
     (old.memberGroupIds?.length||db.groups.some(g=>g.memberGroupIds?.includes(old.id))))
     throw Error('Эта группа участвует в объединении. Для другого класса или предмета создайте новую группу.');
    Object.assign(next,{classId,subjectId,level:val('level'),shortName:val('short')});
   }
   if(kind==='teachers'){
    const slots=new Set();for(const part of val('slots').split(/[,;\s]+/).filter(Boolean)){const m=part.match(/^(\d+)(?:-(\d+))?$/);if(!m)throw Error('Уроки: используйте номера или диапазон 3-5');const a=+m[1],b=+(m[2]||m[1]);if(a<1||b>20||b<a)throw Error('Номера уроков от 1 до 20');for(let n=a;n<=b;n++)slots.add(n)}
    const workDays=$$('[data-work-day]:checked').map(e=>+e.dataset.workDay);if(!workDays.length||!slots.size)throw Error('Выберите рабочие дни и разрешённые уроки');Object.assign(next,{shortName:val('short')||short(next.name),color:val('color'),allowedSlots:[...slots].sort((a,b)=>a-b),workDays});
    const parseRooms=value=>[...new Set(value.split(/[,;\s]+/).map(x=>x.trim()).filter(Boolean).map(n=>{const matches=db.rooms.filter(r=>(PrintTools.roomNumber(r.name)||r.name)===n);if(matches.length!==1)throw Error('Кабинет не найден или неоднозначен: '+n);return matches[0].id}))];
    const rooms=parseRooms(val('room-priority')),forbidden=parseRooms(val('room-forbidden')),mode=val('room-mode');
    if(mode==='fixed'&&rooms.length!==1)throw Error('Для строгого закрепления укажите ровно один кабинет');if(rooms.some(r=>forbidden.includes(r)))throw Error('Кабинет не может быть одновременно приоритетным и запрещённым');selectedTeacherRule={mode,rooms,forbidden};
   }
   if(kind==='rooms'){const n=+val('capacity');if(!Number.isInteger(n)||n<0||n>1000)throw Error('Вместимость от 0 до 1000');next.capacity=n}
   if(kind==='subjects'){
    if(!val('short'))throw Error('Укажите сокращение');
    next.abbreviation=val('short');
    const selected=val('subject-room');
    if(selected==='none')subjectRoomRule={mode:'none'};
    if(selected.startsWith('room:')){
     const roomId=selected.slice(5);
     if(!lookup('rooms',roomId))throw Error('Выберите существующий кабинет');
     subjectRoomRule={mode:'fixed',roomId};
    }
   }
   const selectedRoomTeacher=kind==='rooms'?val('teacher'):null;
   transact('Справочник: '+next.name,()=>{
    settings.roomPolicy??={schema:1,assignmentRevision:2,enabled:false,teacherRooms:{},teacherRules:{},classRooms:{},pool:[]};
    const i=db[kind].findIndex(x=>x.id===next.id);if(i<0)db[kind].push(next);else db[kind][i]=next;
    if(kind==='classes'){
     const p=settings.roomPolicy;
     p.classRooms??={};
     if(next.homeRoomId!==previousClassRoom||!Object.hasOwn(p.classRooms,next.id)){
      const preferred=p.classRooms[next.id]||[];
      p.classRooms[next.id]=next.homeRoomId?[...new Set([next.homeRoomId,...preferred.filter(room=>room!==previousClassRoom)])]:[];
     }
     if(p.classLocks||exclusiveRoom){
      const locks=Object.entries(p.classLocks||{}).filter(([,owner])=>owner!==next.id);
      if(exclusiveRoom)locks.push([next.homeRoomId,next.id]);
      p.classLocks=Object.fromEntries(locks);
     }
    }
    if(kind==='subjects'){
     settings.labels[next.id]=next.abbreviation;
     const p=settings.roomPolicy;
     if(p.subjectRules||subjectRoomRule){
      const rules=Object.entries(p.subjectRules||{}).filter(([id])=>id!==next.id);
      if(subjectRoomRule)rules.push([next.id,subjectRoomRule]);
      p.subjectRules=Object.fromEntries(rules);
     }
    }
    if(kind==='teachers'){db.classes.forEach(c=>{if(c.classHeadId===next.id||c.classHeadName===old.name){c.classHeadId=next.id;c.classHeadName=next.name}});settings.roomPolicy??={schema:1,enabled:true,pool:db.rooms.map(r=>r.id)};settings.roomPolicy.enabled=true;settings.roomPolicy.teacherRules??={};settings.roomPolicy.teacherRooms??={};settings.roomPolicy.teacherRules[next.id]=selectedTeacherRule;if(selectedTeacherRule.rooms[0])settings.roomPolicy.teacherRooms[next.id]=selectedTeacherRule.rooms[0];else delete settings.roomPolicy.teacherRooms[next.id]}
    if(kind==='groups'&&id)ProjectModel.syncGroup(db,old,next);
    if(kind==='rooms'){
     const p=settings.roomPolicy;
     if(!id&&p.pool&&!p.pool.includes(next.id))p.pool.push(next.id);
     ProjectModel.setRoomTeacher(p,next.id,selectedRoomTeacher);
    }
   });
   $('#dialog').close();if(back)back();
  }catch(e){$('#dir-error').textContent=e.message}
 }}]);
 if(kind==='classes'){
  const room=$('#dir-room'),exclusive=$('#dir-room-exclusive');
  const toggleExclusive=()=>{
   exclusive.disabled=!room.value;
   if(exclusive.disabled)exclusive.checked=false;
  };
  room.onchange=toggleExclusive;toggleExclusive();
 }
 if($('#dir-add-group'))$('#dir-add-group').onclick=()=>editDirectory('groups',null,{classId:id},()=>editDirectory(kind,id));
 $$('[data-edit-group]').forEach(b=>b.onclick=()=>editDirectory('groups',b.dataset.editGroup,{},()=>editDirectory(kind,id)));
 if($('#dir-add-course'))$('#dir-add-course').onclick=()=>editCourse(null,id);
 $$('[data-edit-course]').forEach(b=>b.onclick=()=>editCourse(b.dataset.editCourse,id));
}
function editCourse(id,teacherId){
 const old=id?db.courses.find(c=>c.id===id):{id:'course-'+crypto.randomUUID(),teacherId,weeklyHours:1,length:1,classId:db.classes[0]?.id,subjectId:db.subjects[0]?.id};
 const cl=()=>$('#course-class').value;
 dialog('Урок учителя · '+studioTeacher(teacherId),`<div class="directory-form">${dirSelect('course-subject','Предмет',db.subjects,old.subjectId).replace('dir-course-subject','course-subject')}${dirInput('course-hours','Количество часов в неделю',old.weeklyHours,'number','min="1" max="40"').replace('dir-course-hours','course-hours')}${dirInput('course-length','Длина блока (уроков подряд)',old.length||1,'number','min="1" max="8"').replace('dir-course-length','course-length')}${dirSelect('course-class','Класс',db.classes,old.classId).replace('dir-course-class','course-class')}<label>Подгруппа<select id="course-group"></select></label></div><p class="hint">Количество часов должно делиться на длину блока. Изменение назначения отразится в связанных карточках. Уже размещённые уроки не удаляются при уменьшении нагрузки.</p><p id="course-error" class="error" role="alert"></p>`,[{text:'Назад',action:()=>editDirectory('teachers',teacherId)},{text:'Сохранить урок',class:'primary',action:()=>{
  const hours=+$('#course-hours').value,length=+$('#course-length').value;
  if(!Number.isInteger(hours)||!Number.isInteger(length)||hours<1||hours>40||length<1||length>8||hours%length){$('#course-error').textContent='Укажите 1–40 часов; длину 1–8, на которую делится количество часов.';return}
  const g=db.groups.find(g=>g.id===$('#course-group').value);
  const next={...old,teacherId,subjectId:$('#course-subject').value,classId:cl(),groupId:g?.id||null,groupName:g?.name||null,weeklyHours:hours,length,studioEdited:true};
  transact('Нагрузка: '+studioTeacher(teacherId),()=>{
   const i=db.courses.findIndex(c=>c.id===next.id);if(i<0)db.courses.push(next);else db.courses[i]=next;
   if(!db.teacherSubjects.some(x=>x.teacherId===teacherId&&x.subjectId===next.subjectId))db.teacherSubjects.push({teacherId,subjectId:next.subjectId});
   const template=SM.template(db),existing=template.filter(l=>l.courseId===next.id&&!l.cancelled);
   existing.forEach(l=>Object.assign(l,{teacherId,subjectId:next.subjectId,classId:next.classId,groupId:next.groupId,groupName:next.groupName}));
   let missing=Math.max(0,hours-existing.length);
   while(missing>0){const blockId='block-'+crypto.randomUUID(),n=Math.min(length,missing);for(let j=0;j<n;j++)template.push({id:'lesson-'+crypto.randomUUID(),classId:next.classId,subjectId:next.subjectId,teacherId,courseId:next.id,groupId:next.groupId,groupName:next.groupName,date:SM.anchor(db),slot:j+1,roomId:null,roomMode:'auto',parked:true,parkingArea:'bottom',blockId,blockOffset:j,blockLength:n,...E.slotInfo(db,next.classId,SM.anchor(db),j+1)});missing-=n}
   db.baseSchedule={week:SM.anchor(db),lessons:template};
  });editDirectory('teachers',teacherId);
 }}]);
 function fill(){const gs=db.groups.filter(g=>g.classId===cl());$('#course-group').innerHTML=options(gs,old.groupId,'Весь класс')}
 $('#course-class').onchange=fill;fill();
}
