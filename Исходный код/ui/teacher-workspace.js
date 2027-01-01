/* Teacher → weekly lessons → cards. Editing workloads never discards placed cards silently. */
directoryNames.courses='Уроки / нагрузка';
let directoryTeacherId=null,directoryCourseTeacher='',directoryCourseClass='';
const directoryRenderTables=renderDirectory,directoryEditTables=editDirectory;
function directoryToolbar(){
 $('#heading-actions').innerHTML='<button id="directory-add" class="primary">Добавить</button><button id="directory-import">Импорт…</button><button id="directory-export">Экспорт…</button>';
 $('#controls').innerHTML=`<div class="directory-tabs">${Object.entries(directoryNames).map(([k,n])=>`<button data-dir-tab="${k}" class="${studioDirectory===k?'primary':''}">${n}</button>`).join('')}</div>`;
 $$('[data-dir-tab]').forEach(b=>b.onclick=()=>{studioDirectory=b.dataset.dirTab;studioSearch='';render()});
 $('#directory-import').onclick=projectImportTable;$('#directory-export').onclick=()=>projectExportTable();
}
function courseTable(courses){
 const counts=new Map();for(const l of SM.template(db).filter(l=>!l.cancelled)){if(!counts.has(l.courseId))counts.set(l.courseId,{placed:0,reserve:0});counts.get(l.courseId)[l.parked?'reserve':'placed']++}
 return `<div class="table-wrap"><table class="data-table teacher-course-table"><thead><tr>${studioDirectory==='courses'?'<th>Учитель</th>':''}<th>Предмет</th><th>Класс / подгруппа</th><th>Занятий</th><th>Длина</th><th>Ч/нед.</th><th>В сетке / резерв</th><th></th></tr></thead><tbody>${courses.map(c=>{const n=counts.get(c.id)||{placed:0,reserve:0};return `<tr data-course-id="${h(c.id)}">${studioDirectory==='courses'?`<td>${h(studioTeacher(c.teacherId))}</td>`:''}<td>${h(lookup('subjects',c.subjectId)?.name)}</td><td>${h(lookup('classes',c.classId)?.name)}<small>${h(c.groupName||'Весь класс')}</small></td><td>${ProjectModel.courseCount(c)}</td><td>${c.length||1}</td><td class="teacher-course-count">${+c.weeklyHours||0}</td><td>${n.placed} / ${n.reserve}</td><td><button data-edit-course="${h(c.id)}">Изменить</button> <button data-copy-course="${h(c.id)}" title="Создать такой же урок с новыми карточками">Копия</button> <button data-remove-course="${h(c.id)}" aria-label="Удалить урок ${h(lookup('subjects',c.subjectId)?.name)}">×</button></td></tr>`}).join('')||`<tr><td colspan="8">Уроков пока нет. Добавьте урок — карточки появятся в резерве расписания.</td></tr>`}</tbody></table></div>`;
}
function bindCourseTable(){
 $$('[data-edit-course]').forEach(b=>b.onclick=()=>{const c=db.courses.find(c=>c.id===b.dataset.editCourse);editCourse(c.id,c.teacherId)});
 $$('[data-copy-course]').forEach(b=>b.onclick=()=>{const c=db.courses.find(c=>c.id===b.dataset.copyCourse);editCourse(null,c.teacherId,{...structuredClone(c),id:'course-'+crypto.randomUUID()})});
 $$('[data-remove-course]').forEach(b=>b.onclick=()=>{const c=db.courses.find(c=>c.id===b.dataset.removeCourse),cards=SM.template(db).filter(l=>l.courseId===c.id&&!l.cancelled);dialog('Удалить урок из нагрузки?',`<p>${h(lookup('subjects',c.subjectId)?.name)} · ${h(lookup('classes',c.classId)?.name)} · ${h(c.groupName||'Весь класс')}</p><p>Будут сняты ${cards.length} карточек основного расписания, включая ${cards.filter(l=>!l.parked).length} размещённых. Датированные занятия этой нагрузки будут отменены. Действие можно отменить через историю.</p>`,[{text:'Оставить',action:()=>$('#dialog').close()},{text:'Удалить нагрузку и снять карточки',class:'danger',action:()=>{transact('Удаление нагрузки',()=>ProjectModel.removeCourse(db,c.id));$('#dialog').close()}}])});
}
renderDirectory=function(){
 if(!['teachers','courses'].includes(studioDirectory)){directoryRenderTables();$('#heading-actions').insertAdjacentHTML('beforeend','<button id="directory-import">Импорт…</button><button id="directory-export">Экспорт…</button>');$('#directory-import').onclick=projectImportTable;$('#directory-export').onclick=()=>projectExportTable();return}
 directoryToolbar();
 if(studioDirectory==='teachers'){
  const rows=db.teachers.filter(t=>!studioSearch||[t.name,t.shortName].join(' ').toLowerCase().includes(studioSearch.toLowerCase()));
  if(!rows.some(t=>t.id===directoryTeacherId))directoryTeacherId=rows[0]?.id||null;
  const teacher=db.teachers.find(t=>t.id===directoryTeacherId),courses=db.courses.filter(c=>c.teacherId===directoryTeacherId);
  $('#view').innerHTML=`<div class="directory-tools"><input id="studio-directory-search" type="search" placeholder="Найти учителя" aria-label="Поиск учителя" value="${h(studioSearch)}"><span>${rows.length} учителей</span></div><div class="teacher-workspace"><div class="teacher-list" aria-label="Список учителей">${rows.map(t=>`<button data-teacher-select="${h(t.id)}" class="${t.id===directoryTeacherId?'active':''}"><span><i class="color-chip" style="background:${h(t.color||W.teacherColor(t.id,db))}"></i>${h(t.name)}</span><small>${directoryHours(null,t.id)} ч</small></button>`).join('')||'<p>Учителя не найдены</p>'}</div><section class="teacher-detail">${teacher?`<header><h2>${h(teacher.name)}</h2><button id="teacher-properties" data-dir-edit="${h(teacher.id)}">Данные и время</button><button id="teacher-room-properties">Настроить кабинеты</button><button id="dir-add-course" class="primary">Добавить урок</button><button id="teacher-delete" class="danger">Удалить учителя</button></header><p>${h(studioTeacher(teacher.id))} · Нагрузка: <strong>${directoryHours(null,teacher.id)} ч/нед.</strong> · ${(teacher.workDays||SM.workDays(db)).map(d=>days[d]).join(', ')}</p><p class="teacher-room-summary"><strong>Кабинеты учителя:</strong> ${h(teacherRoomSummary(teacher.id))}</p><p class="hint">Занятий × длительность = часов в неделю. Карточки формируются из этих уроков; новые карточки находятся в нижней области расписания.</p>${courseTable(courses)}`:'<p>Добавьте учителя, затем его уроки.</p>'}</section></div>`;
  $('#directory-add').textContent='Добавить учителя';$('#directory-add').onclick=()=>editDirectory('teachers');
  $$('[data-teacher-select]').forEach(b=>b.onclick=()=>{directoryTeacherId=b.dataset.teacherSelect;renderDirectory()});
  if(teacher){$('#teacher-delete').onclick=()=>deleteDirectory('teachers',teacher.id);$('#teacher-properties').onclick=()=>editDirectory('teachers',teacher.id);$('#teacher-room-properties').onclick=()=>openTeacherRoomSettings(teacher.id);$('#dir-add-course').onclick=()=>editCourse(null,teacher.id)}
 }else{
  const courses=db.courses.filter(c=>(!directoryCourseTeacher||c.teacherId===directoryCourseTeacher)&&(!directoryCourseClass||c.classId===directoryCourseClass)&&(!studioSearch||[lookup('subjects',c.subjectId)?.name,lookup('classes',c.classId)?.name,teacherName(c.teacherId)].join(' ').toLowerCase().includes(studioSearch.toLowerCase())));
  $('#view').innerHTML=`<div class="directory-tools"><input id="studio-directory-search" type="search" placeholder="Найти урок" aria-label="Поиск урока" value="${h(studioSearch)}"><select id="course-filter-teacher" aria-label="Фильтр по учителю">${options(db.teachers,directoryCourseTeacher,'Все учителя')}</select><select id="course-filter-class" aria-label="Фильтр по классу">${options(db.classes,directoryCourseClass,'Все классы')}</select><span>${courses.length} записей</span></div>${courseTable(courses)}`;
  $('#directory-add').textContent='Добавить урок';$('#directory-add').onclick=()=>editCourse(null,directoryCourseTeacher||db.teachers[0]?.id);
  $('#course-filter-teacher').onchange=e=>{directoryCourseTeacher=e.target.value;renderDirectory()};$('#course-filter-class').onchange=e=>{directoryCourseClass=e.target.value;renderDirectory()};
 }
 const search=$('#studio-directory-search');search.oninput=e=>{studioSearch=e.target.value;const pos=e.target.selectionStart;renderDirectory();$('#studio-directory-search').focus();$('#studio-directory-search').setSelectionRange(pos,pos)};bindCourseTable();
};
function teacherHex(id,color){
 if(/^#[0-9a-f]{6}$/i.test(color||''))return color;
 const [hue,sat,lum]=W.teacherColor(id,db).match(/[\d.]+/g).map(Number),s=sat/100,l=lum/100,a=s*Math.min(l,1-l),f=n=>{const k=(n+hue/30)%12;return Math.round(255*(l-a*Math.max(-1,Math.min(k-3,9-k,1)))).toString(16).padStart(2,'0')};return '#'+f(0)+f(8)+f(4);
}
function teacherSortedRooms(){
 return [...db.rooms].sort((a,b)=>(ProjectModel.roomDetails(a).number||a.name).localeCompare(ProjectModel.roomDetails(b).number||b.name,'ru',{numeric:true,sensitivity:'base'}));
}
function teacherRoomSummary(teacherId){
 const policy=settings.roomPolicy||{},rule=policy.teacherRules?.[teacherId]||{mode:policy.teacherRooms?.[teacherId]?'fixed':'none',rooms:policy.teacherRooms?.[teacherId]?[policy.teacherRooms[teacherId]]:[],forbidden:[]};
 const names=ids=>(ids||[]).map(id=>directoryRoomLabel(id)).filter(Boolean).join(', '),assigned=names(rule.rooms),forbidden=names(rule.forbidden);
 const main=rule.mode==='fixed'?(assigned?'строго '+assigned:'строгий кабинет не выбран'):rule.mode==='preferred'?(assigned?'приоритет '+assigned:'автоподбор без приоритета'):'без закрепления';
 return main+(forbidden?' · запрещены '+forbidden:'');
}
function openTeacherRoomSettings(teacherId){
 const teacher=db.teachers.find(t=>t.id===teacherId);if(!teacher)return;
 const policy=settings.roomPolicy||{},legacy=policy.teacherRooms?.[teacherId],rule=policy.teacherRules?.[teacherId]||{mode:legacy?'fixed':'none',rooms:legacy?[legacy]:[],forbidden:[]},sorted=teacherSortedRooms(),priority=[...(rule.rooms||[]).map(id=>db.rooms.find(r=>r.id===id)).filter(Boolean),...sorted.filter(r=>!(rule.rooms||[]).includes(r.id))];
 dialog('Кабинеты учителя: '+teacher.name,`<div class="directory-form"><label>Режим назначения<select id="dir-room-mode"><option value="none" ${rule.mode==='none'?'selected':''}>Без закрепления</option><option value="fixed" ${rule.mode==='fixed'?'selected':''}>Строго один кабинет</option><option value="preferred" ${rule.mode==='preferred'?'selected':''}>Предпочтительные по порядку</option></select></label><label id="teacher-room-fixed-wrap">Строгий кабинет<select id="dir-room-fixed"><option value="">Нет</option>${sorted.map(r=>teacherRoomOption(r,rule.mode==='fixed'&&rule.rooms?.[0]===r.id)).join('')}</select></label><div id="teacher-room-priority-wrap" class="full"><label>Предпочтительные кабинеты — сверху самый важный</label><div class="teacher-room-picker"><select id="dir-room-priority" multiple size="7">${priority.map(r=>teacherRoomOption(r,(rule.rooms||[]).includes(r.id))).join('')}</select><div class="teacher-room-order"><button type="button" id="teacher-room-up">↑</button><button type="button" id="teacher-room-down">↓</button><button type="button" id="teacher-room-clear">Нет</button></div></div></div><label class="full">Нежелательные / запрещённые кабинеты<select id="dir-room-forbidden" multiple size="6">${sorted.map(r=>teacherRoomOption(r,(rule.forbidden||[]).includes(r.id))).join('')}</select></label></div><p class="hint">Строгий кабинет назначается всегда. В предпочтительном режиме учитывается порядок и минимум переходов за день.</p><p class="error" id="dir-error"></p>`,[{text:'Отмена',action:()=>$('#dialog').close()},{text:'Сохранить кабинеты',class:'primary',action:()=>{try{const ids=s=>[...$(s).options].filter(o=>o.selected).map(o=>o.value),mode=$('#dir-room-mode').value,rooms=mode==='none'?[]:mode==='fixed'?[$('#dir-room-fixed').value].filter(Boolean):ids('#dir-room-priority'),forbidden=ids('#dir-room-forbidden');if(mode==='fixed'&&rooms.length!==1)throw Error('Выберите строгий кабинет');if(rooms.some(id=>forbidden.includes(id)))throw Error('Кабинет не может быть одновременно приоритетным и запрещённым');transact('Кабинеты учителя: '+teacher.name,()=>{settings.roomPolicy??={schema:1,enabled:true,pool:db.rooms.map(r=>r.id)};settings.roomPolicy.enabled=true;settings.roomPolicy.teacherRules??={};settings.roomPolicy.teacherRooms??={};settings.roomPolicy.teacherRules[teacherId]={mode,rooms,forbidden};if(rooms[0])settings.roomPolicy.teacherRooms[teacherId]=rooms[0];else delete settings.roomPolicy.teacherRooms[teacherId]});$('#dialog').close();renderDirectory()}catch(e){$('#dir-error').textContent=e.message}}}]);
 const show=()=>{const mode=$('#dir-room-mode').value;$('#teacher-room-fixed-wrap').classList.toggle('teacher-room-hidden',mode!=='fixed');$('#teacher-room-priority-wrap').classList.toggle('teacher-room-hidden',mode!=='preferred')},move=direction=>{const select=$('#dir-room-priority'),chosen=[...select.options].filter(o=>o.selected);if(direction<0){for(const o of chosen)if(o.previousElementSibling&&!o.previousElementSibling.selected)select.insertBefore(o,o.previousElementSibling)}else{for(const o of chosen.reverse())if(o.nextElementSibling&&!o.nextElementSibling.selected)select.insertBefore(o.nextElementSibling,o)}};
 $('#dir-room-mode').onchange=show;$('#teacher-room-up').onclick=()=>move(-1);$('#teacher-room-down').onclick=()=>move(1);$('#teacher-room-clear').onclick=()=>{[...$('#dir-room-priority').options].forEach(o=>o.selected=false)};show();
}
function teacherRoomOption(room,selected=false){return `<option value="${h(room.id)}" ${selected?'selected':''}>${h(ProjectModel.roomDetails(room).number||room.name)}</option>`}
editDirectory=function(kind,id=null,initial={},back=null){
 if(kind!=='teachers')return directoryEditTables(kind,id,initial,back);
 const old=id?db.teachers.find(t=>t.id===id):{id:'teacher-'+crypto.randomUUID(),name:'',workDays:SM.workDays(db),allowedSlots:SM.slotNumbers(db)};
 const allowed=old.allowedSlots||SM.slotNumbers(db),n=Math.max(SM.dayLength(db),...allowed,...Object.values(old.availability||{}).flat());
 function available(d){
  if(!old.availability)return (old.workDays||SM.workDays(db)).includes(d)?allowed:[];
  // A partial spreadsheet import may have narrowed the working days or periods.
  if(old.workDays?.length&&!old.workDays.includes(d))return [];
  return (old.availability[d]||[]).filter(slot=>!old.allowedSlots?.length||allowed.includes(slot));
 }
 const policy=settings.roomPolicy||{},legacyRoom=policy.teacherRooms?.[old.id],roomRule=policy.teacherRules?.[old.id]||{mode:legacyRoom?'fixed':'none',rooms:legacyRoom?[legacyRoom]:[],forbidden:[]},sortedRooms=teacherSortedRooms(),priorityRooms=[...(roomRule.rooms||[]).map(id=>db.rooms.find(r=>r.id===id)).filter(Boolean),...sortedRooms.filter(r=>!(roomRule.rooms||[]).includes(r.id))];
 dialog(id?'Учитель: '+old.name:'Новый учитель',`<div class="directory-form">${dirInput('name','ФИО',old.name)}${dirInput('short','Фамилия и инициалы',old.shortName||short(old.name))}${dirInput('color','Цвет карточек',teacherHex(old.id,old.color),'color')}${dirInput('slots','Уроки во все выбранные дни',allowed.join(', '))}</div><h3>Рабочее время</h3><label class="field">Максимум уроков в день<input id="teacher-max-daily" type="number" min="1" max="20" placeholder="Без отдельного лимита" value="${h(old.maxDailyLessons??'')}"></label><p class="hint">Автоматический расчёт использует дневной максимум и номера уроков, отмеченные галочками.</p><div class="week-days">${[1,2,3,4,5,6,0].map(d=>`<label><input type="checkbox" data-work-day="${d}" ${available(d).length?'checked':''}>${days[d]}</label>`).join('')}<button id="teacher-apply-slots">Применить номера ко дням</button></div><div class="table-wrap"><table class="availability-grid" style="min-width:${(n+1)*32}px"><thead><tr><th>День</th>${Array.from({length:n},(_,i)=>`<th>${i+1}</th>`).join('')}</tr></thead><tbody>${[1,2,3,4,5,6,0].map(d=>`<tr><th>${days[d]}</th>${Array.from({length:n},(_,i)=>`<td><input type="checkbox" data-availability-day="${d}" data-availability-slot="${i+1}" aria-label="${days[d]} урок ${i+1}" ${available(d).includes(i+1)?'checked':''}></td>`).join('')}</tr>`).join('')}</tbody></table></div><h3>Кабинеты</h3><div class="directory-form"><label>Правило кабинета<select id="dir-room-mode"><option value="none" ${roomRule.mode==='none'?'selected':''}>Нет закрепления</option><option value="preferred" ${roomRule.mode==='preferred'?'selected':''}>Предпочтительные по порядку</option><option value="fixed" ${roomRule.mode==='fixed'?'selected':''}>Строго кабинет по умолчанию</option></select></label><label id="teacher-room-fixed-wrap">Строгий кабинет<select id="dir-room-fixed"><option value="">Нет</option>${sortedRooms.map(r=>teacherRoomOption(r,roomRule.mode==='fixed'&&roomRule.rooms?.[0]===r.id)).join('')}</select></label><div id="teacher-room-priority-wrap" class="full"><label>Предпочтительные кабинеты — выберите и расставьте по порядку</label><div class="teacher-room-picker"><select id="dir-room-priority" multiple size="7" aria-label="Предпочтительные кабинеты">${priorityRooms.map(r=>teacherRoomOption(r,(roomRule.rooms||[]).includes(r.id))).join('')}</select><div class="teacher-room-order"><button type="button" id="teacher-room-up" title="Выше по приоритету">↑</button><button type="button" id="teacher-room-down" title="Ниже по приоритету">↓</button><button type="button" id="teacher-room-clear" title="Снять выбор">Нет</button></div></div></div><label class="full">Нежелательные / запрещённые кабинеты<select id="dir-room-forbidden" multiple size="6">${sortedRooms.map(r=>teacherRoomOption(r,(roomRule.forbidden||[]).includes(r.id))).join('')}</select></label></div><p class="hint">При строгом правиле всегда назначается выбранный кабинет. В предпочтительном режиме порядок сверху вниз учитывается при автоподборе; затем минимизируются переходы учителя. Запрещённые кабинеты не назначаются автоматически.</p><p class="error" id="dir-error"></p>`,[{text:'Отмена',action:()=>$('#dialog').close()},{text:'Сохранить',class:'primary',action:()=>{try{
  const name=$('#dir-name').value.trim();if(!name)throw Error('Укажите ФИО');if(db.teachers.some(t=>t.id!==old.id&&t.name.toLowerCase()===name.toLowerCase()))throw Error('Такой учитель уже существует');
  const daily=$('#teacher-max-daily'),maximum=daily.valueAsNumber;
  if(daily.validity.badInput||daily.value!==''&&(!Number.isInteger(maximum)||maximum<1||maximum>20))throw Error('Дневной максимум должен быть целым числом от 1 до 20');
  ProjectModel.slots($('#dir-slots').value,n);
  const availability={};for(const d of [1,2,3,4,5,6,0])availability[d]=$$(`[data-availability-day="${d}"]:checked`).map(e=>+e.dataset.availabilitySlot);
  const next={...old,name,shortName:$('#dir-short').value.trim()||short(name),color:$('#dir-color').value,availability,workDays:Object.keys(availability).map(Number).filter(d=>availability[d].length),allowedSlots:[...new Set(Object.values(availability).flat())].sort((a,b)=>a-b),studioEdited:true};
  if(daily.value)next.maxDailyLessons=maximum;else delete next.maxDailyLessons;
  const selectedIds=selector=>[...$(selector).options].filter(o=>o.selected).map(o=>o.value),mode=$('#dir-room-mode').value,rooms=mode==='none'?[]:mode==='fixed'?[$('#dir-room-fixed').value].filter(Boolean):selectedIds('#dir-room-priority'),forbidden=selectedIds('#dir-room-forbidden');
  if(mode==='fixed'&&rooms.length!==1)throw Error('Для строгого закрепления укажите ровно один кабинет');if(rooms.some(r=>forbidden.includes(r)))throw Error('Кабинет не может быть одновременно приоритетным и запрещённым');
  transact('Учитель: '+name,()=>{const i=db.teachers.findIndex(t=>t.id===old.id);if(i<0)db.teachers.push(next);else db.teachers[i]=next;db.classes.forEach(c=>{if(c.classHeadId===old.id||c.classHeadName===old.name){c.classHeadId=old.id;c.classHeadName=name}});settings.roomPolicy??={schema:1,enabled:true,pool:db.rooms.map(r=>r.id)};settings.roomPolicy.enabled=true;settings.roomPolicy.teacherRules??={};settings.roomPolicy.teacherRooms??={};settings.roomPolicy.teacherRules[old.id]={mode,rooms,forbidden};if(rooms[0])settings.roomPolicy.teacherRooms[old.id]=rooms[0];else delete settings.roomPolicy.teacherRooms[old.id]});directoryTeacherId=old.id;$('#dialog').close();if(back)back();else renderDirectory();
 }catch(e){$('#dir-error').textContent=e.message}}}]);
 // A day checkbox affects its own row. Keep its edited slots until the dialog closes.
 const savedDays=new Map();
 const dayBoxes=d=>$$(`[data-availability-day="${d}"]`);
 function setDay(day,periods){
  const boxes=dayBoxes(day.dataset.workDay);
  for(const box of boxes)box.checked=periods.includes(+box.dataset.availabilitySlot);
  day.checked=boxes.some(box=>box.checked);
 }
 function fillDays(){
  try{
   const periods=ProjectModel.slots($('#dir-slots').value,n);
   for(const day of $$('[data-work-day]:checked'))setDay(day,periods);
   $('#dir-error').textContent='';
  }catch(e){$('#dir-error').textContent=e.message}
 }
 $('#teacher-apply-slots').onclick=fillDays;
 $('#dir-slots').onchange=fillDays;
 for(const day of $$('[data-work-day]'))day.onchange=()=>{
  const d=day.dataset.workDay;
  if(!day.checked){
   savedDays.set(d,dayBoxes(d).filter(box=>box.checked).map(box=>+box.dataset.availabilitySlot));
   setDay(day,[]);
   return;
  }
  try{
   setDay(day,savedDays.get(d)??ProjectModel.slots($('#dir-slots').value,n));
   savedDays.delete(d);
  }catch(e){day.checked=false;$('#dir-error').textContent=e.message}
 };
 for(const box of $$('[data-availability-day]'))box.onchange=()=>{
  const d=box.dataset.availabilityDay;
  savedDays.delete(d);
  $(`[data-work-day="${d}"]`).checked=dayBoxes(d).some(x=>x.checked);
 };
 function roomMode(){const mode=$('#dir-room-mode').value;$('#teacher-room-fixed-wrap').classList.toggle('teacher-room-hidden',mode!=='fixed');$('#teacher-room-priority-wrap').classList.toggle('teacher-room-hidden',mode!=='preferred')}
 function movePriority(direction){const select=$('#dir-room-priority'),chosen=[...select.options].filter(o=>o.selected);if(direction<0){for(const o of chosen)if(o.previousElementSibling&&!o.previousElementSibling.selected)select.insertBefore(o,o.previousElementSibling)}else{for(const o of chosen.reverse())if(o.nextElementSibling&&!o.nextElementSibling.selected)select.insertBefore(o.nextElementSibling,o)}select.focus()}
 $('#dir-room-mode').onchange=roomMode;$('#teacher-room-up').onclick=()=>movePriority(-1);$('#teacher-room-down').onclick=()=>movePriority(1);$('#teacher-room-clear').onclick=()=>{[...$('#dir-room-priority').options].forEach(o=>o.selected=false)};roomMode();
};
editCourse=function(id,teacherId,draft=null){
 const old={...(id?db.courses.find(c=>c.id===id):{id:'course-'+crypto.randomUUID(),teacherId:teacherId||null,classId:db.classes[0]?.id,subjectId:db.subjects[0]?.id,weeklyCount:1,weeklyHours:1,length:1}),...draft};if(!old)return;
 const placed=SM.template(db).filter(l=>l.courseId===old.id&&!l.cancelled&&!l.parked).length;
 dialog(id?'Редактировать урок':'Новый урок',`<div class="directory-form"><label>Учитель<select id="course-teacher">${options(db.teachers,old.teacherId,'Не назначен')}</select></label><label>Предмет<select id="course-subject">${options(db.subjects,old.subjectId)}</select></label><label>Занятий в неделю<input id="course-count" type="number" min="0.5" step="0.5" max="40" value="${ProjectModel.courseCount(old)||1}"></label><label>Длительность занятия (уроков подряд)<input id="course-length" type="number" min="1" max="8" value="${old.length||1}"></label><label>Класс<select id="course-class">${options(db.classes,old.classId)}</select></label><label>Кабинет<select id="course-room">${options(db.rooms,old.roomId,'Автоматически')}</select></label><fieldset id="course-group" class="course-audience full"><legend>Для кого урок</legend><div id="course-group-checks"></div></fieldset><div id="course-merge-wrap" class="full" hidden><label class="checkbox-line"><input type="checkbox" id="course-merge"> Объединить с отдельной строкой нагрузки</label><p id="course-merge-note" class="hint"></p></div></div><label id="course-phase-label" class="course-phase">Неделя чередования последнего занятия<select id="course-phase"><option value="0">I</option><option value="1">II</option></select></label><div class="course-totals" id="course-totals"><span id="course-count-summary"></span><span id="course-cycle-summary"></span></div>${placed?`<label class="checkbox-line"><input type="checkbox" id="course-return-reserve" ${old.returnToReserve?'checked':''}>Снять ${placed} размещённых часов в резерв перед изменением количества или длительности</label>`:''}<p class="hint">Например, 2 занятия длительностью 2 — это 4 учебных часа и две спарки. По умолчанию занятие для всего класса. Новые карточки появляются в нижней области расписания.</p><p id="course-error" class="error"></p><label class="checkbox-line" id="course-force-label" hidden><input type="checkbox" id="course-force">Сохранить с указанными пересечениями</label>`,[{text:'Назад',action:()=>$('#dialog').close()},{text:'Сохранить урок',class:'primary',action:()=>{try{
  const selected=readGroups(),next=read(),work=ProjectModel.workingCopy({...db,preferences:settings});
  const group=ProjectModel.combinedGroup(work,next.classId,next.subjectId,selected);
  next.groupId=group?.id||null;
  next.groupName=group?.name||null;
  const merge=$('#course-merge').checked?mergeCandidate(next,selected):null;
  if($('#course-merge').checked&&!merge)throw Error('Проверьте выбранные подгруппы и часы');
  ProjectModel.upsertCourse(work,next,{returnToReserve:next.returnToReserve});
  if(merge)ProjectModel.removeCourse(work,merge.id);
  const context=d=>({...d,basePreview:true,baseSchedule:null,lessons:SM.template(d),overrides:{},extraLessons:[]}),before=new Set(E.conflicts(context(db)).map(i=>i.kind+'|'+i.lessonIds.slice().sort().join('|'))),newIssues=E.conflicts(context(work)).filter(i=>!before.has(i.kind+'|'+i.lessonIds.slice().sort().join('|')));
  if(newIssues.length&&!$('#course-force').checked){$('#course-force-label').hidden=false;throw Error('Новые несоответствия: '+[...new Set(newIssues.map(i=>i.kind))].join('; ')+'. Измените назначение или подтвердите пересечения.')}
  directoryTeacherId=next.teacherId;transact('Нагрузка: '+(lookup('subjects',next.subjectId)?.name||''),()=>{
   db.groups=work.groups;db.courses=work.courses;db.baseSchedule=work.baseSchedule;db.teacherSubjects=work.teacherSubjects;
   db.overrides=work.overrides;db.extraLessons=work.extraLessons;
  });$('#dialog').close();
 }catch(e){$('#course-error').textContent=e.message}}}]);
 const readGroups=()=>$$('#course-group [data-course-member]:checked').map(box=>box.value);
 function read(){
  return {...old,teacherId:$('#course-teacher').value||null,subjectId:$('#course-subject').value,
   classId:$('#course-class').value,roomId:$('#course-room').value||null,weeklyCount:+$('#course-count').value,
   cyclePhase:+$('#course-phase').value,length:+$('#course-length').value,returnToReserve:!!$('#course-return-reserve')?.checked};
 }
 function mergeCandidate(next,selection){
  if(!id||selection.length!==2||!selection.includes(old.groupId)||old.classId!==next.classId||
   old.subjectId!==next.subjectId||old.teacherId!==next.teacherId)return null;
  const other=selection.find(key=>key!==old.groupId);
  const matches=db.courses.filter(c=>c.id!==id&&c.groupId===other&&c.teacherId===next.teacherId&&
   c.subjectId===next.subjectId&&c.classId===next.classId&&ProjectModel.courseCount(c)===next.weeklyCount&&
   (c.length||1)===next.length&&(Number.isInteger(next.weeklyCount)||(c.cyclePhase||0)===next.cyclePhase));
  return matches.length===1?matches[0]:null;
 }
 function updateMerge(){
  const match=mergeCandidate(read(),readGroups());
  $('#course-merge-wrap').hidden=!match;
  if(!match)$('#course-merge').checked=false;
  const target=match&&lookup('groups',match.groupId)?.name;
  $('#course-merge-note').textContent=target?'Строка «'+target+'» и её карточки будут сняты. Размещение редактируемой строки сохранится.':'';
 }
 function fill(initial=[]){
  const classId=$('#course-class').value,subjectId=$('#course-subject').value;
  const groups=ProjectModel.courseGroups(db,classId,subjectId);
  const matched=groups.filter(g=>initial.includes(g.id));
  const groupFields=groups.map(g=>`<label><input type="checkbox" data-course-member value="${h(g.id)}" ${matched.includes(g)?'checked':''}>${h(g.name)}</label>`).join('');
  $('#course-group-checks').innerHTML=`<label><input type="checkbox" id="course-whole" ${matched.length?'':'checked'}>Весь класс</label>${groupFields}`;
  $('#course-whole').onclick=()=>{
   $$('#course-group [data-course-member]').forEach(box=>box.checked=false);
   $('#course-whole').checked=true;
   $('#course-merge').checked=false;
   updateMerge();
  };
  $$('#course-group [data-course-member]').forEach(box=>box.onchange=()=>{
   $('#course-whole').checked=!readGroups().length;
   $('#course-merge').checked=false;
   updateMerge();
  });
  updateMerge();
 }
 function totals(){
  const count=$('#course-count').valueAsNumber,length=$('#course-length').valueAsNumber;
  const validCount=Number.isFinite(count)&&count>0;
  const alternating=validCount&&!Number.isInteger(count);
  $('#course-phase').disabled=!alternating;
  $('#course-count-summary').textContent=validCount&&Number.isFinite(length)&&length>0?
   `${count} × ${length} = ${count*length} ч/нед. · Карточек: ${Math.ceil(count)*length}`:'Часы и карточки · —';
  $('#course-cycle-summary').textContent=validCount?(alternating?'Последнее занятие — через неделю':'Занятия каждую неделю'):'';
  updateMerge();
 }
 $('#course-phase').value=String(old.cyclePhase||0);
 $('#course-class').onchange=()=>fill();
 $('#course-subject').onchange=()=>fill();
 $('#course-teacher').onchange=updateMerge;
 $('#course-phase').onchange=updateMerge;
 $('#course-count').oninput=totals;
 $('#course-length').oninput=totals;
 const group=lookup('groups',old.groupId);
 fill(group?.memberGroupIds||[old.groupId]);
 totals();
};
