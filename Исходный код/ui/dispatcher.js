/* Dispatcher v2: server persistence, class-row weekly matrix and cover desk. */
const API='';
let revision=0,connected=false,saving=false,saveTimer=null,saveAgain=false,saveError='',lastSaved='',fingerprint='',loading=true;
let selectedLesson=null,coverLesson=null,coverTeacher='',coverClass='',coverShow='pending',axis='classes',compact=true,month='2026-09';
const nativeRender=render,nativeCard=card,nativeData=renderData;
mode='week';theme='light';document.documentElement.dataset.theme=theme;
titles.schedule=['Расписание','Классы сверху вниз · Учебные дни слева направо'];
titles.absences=['Замены','Отсутствие → урок → свободный преподаватель'];
titles.data=['База и резервные копии','Автоматическое сохранение в приватной рабочей области'];
document.querySelector('.sidebar-bottom').innerHTML='<strong>Рабочая база школы</strong><p>Автосохранение включено после подключения. ВШ не изменяется.</p><button id="theme-v2" class="text-button">Светлая / темная</button>';
$('#theme-v2').onclick=()=>{theme=theme==='dark'?'light':'dark';document.documentElement.dataset.theme=theme};
$('.brand small').textContent='ДИСПЕТЧЕР РАСПИСАНИЯ';
$('#save-file').textContent='Резервная копия';
$('.topbar').insertAdjacentHTML('beforeend','<button id="retry-save" hidden>Повторить сохранение</button>');
$('#retry-save').onclick=()=>persist();
$('footer').innerHTML='<span>Параллель 2 · Рабочая копия школы</span><span>Без записи в ВШ · Отсутствия и замены</span>';
function stateMark(){return JSON.stringify([db.overrides,db.extraLessons,db.absences,db.history.length,settings])}
render=function(){
 nativeRender();
 if(connected&&!loading){const now=stateMark();if(now!==fingerprint||(dirty&&!saving&&!saveError)){if(now!==fingerprint)window.parallelProjectChanged?.();fingerprint=now;dirty=true;clearTimeout(saveTimer);saveTimer=setTimeout(persist,800);renderStatus()}}
};
renderStatus=function(){
 $('#school-label').textContent=loading?'Подключение к рабочей базе…':db.meta.school;
 $('#school-label').title=db.meta.school;
 $('#year-label').textContent=db.meta.academicYear+' · Рабочая версия';
 $('#save-state').textContent=loading?'Загрузка':saveError?'Не сохранено':saving?'Сохраняется…':dirty?'Ожидает сохранения':connected?'Сохранено '+lastSaved:'Без подключения';
 $('#save-state').classList.toggle('unsaved',!!saveError||dirty);
 $('#retry-save').hidden=!saveError;
 $('#import-notice').hidden=connected&&!saveError;
 $('#import-notice').innerHTML=saveError?'<strong>Не удалось сохранить.</strong> '+h(saveError)+' Скачайте резервную копию, не закрывайте вкладку.':loading?'Открываю базу школы. Импортировать файл не нужно.':'Нет подключения к рабочей базе. Повторите подключение или откройте сохраненный JSON.';
};
async function persist(){
 if(!connected)return;
 if(saving){saveAgain=true;return}
 saving=true;saveError='';renderStatus();db.preferences=settings;
 const snapshot=JSON.stringify(db),mark=stateMark();
 try{
  const response=await fetch(API+'/api/state',{method:'PUT',headers:{'Content-Type':'application/json'},body:'{"revision":'+revision+',"state":'+snapshot+'}'});
  const result=await response.json();if(!response.ok)throw Error(result.error||'Ошибка сохранения');
  revision=result.revision;lastSaved=new Date().toLocaleTimeString('ru-RU',{hour:'2-digit',minute:'2-digit'});
  dirty=stateMark()!==mark;
 }catch(e){saveError=e.message;dirty=true}
 saving=false;renderStatus();
 if((saveAgain||dirty)&&!saveError){saveAgain=false;clearTimeout(saveTimer);saveTimer=setTimeout(persist,300)}
}
save=function(){
 db.preferences=settings;download('Расписание_'+PrintTools.fileDate(date)+'_резервная-копия.json',JSON.stringify(db,null,2));
 message('Резервная копия подготовлена к скачиванию. Рабочая база сохраняется автоматически.');
 if(connected&&dirty)persist();
};
$('#save-file').onclick=save;
transact=function(label,fn){
 const before=editable();fn();
 db.history.push({id:crypto.randomUUID?.()||String(Date.now()),at:new Date().toISOString(),label,before,after:editable()});
 dirty=true;render();message(label+'.');
};
undo=function(){
 const last=db.history.pop();if(!last)return;
 Object.assign(db,structuredClone(last.before));dirty=true;render();message('Отменено: '+last.label+'.');
};
function applyPatches(label,patches,directReplacement=false){
 const work={...db,preferences:settings};
 const issues=E.newIssues(work,patches).filter(issue=>!directReplacement||!E.directReplacementIssue(issue,patches,work));
 if(issues.length){message('Изменения не применены: '+[...new Set(issues.map(x=>x.kind))].join('; '));return false}
 const next=E.patchedDB(work,patches);
 transact(label,()=>{db.overrides=next.overrides;db.extraLessons=next.extraLessons});
 return true;
}
function subjectColor(id){
 const palette=['#dce9fa','#f2e6c9','#dcecdf','#e7dff1','#f3deda','#d6eaf0','#ebebd9','#e4e8ee'];
 return palette[[...id].reduce((a,c)=>a+c.charCodeAt(0),0)%palette.length];
}
const compactNames=[
 [/разговоры о важном/i,'РоВ'],[/горизонты/i,'РМГ'],[/функциональн/i,'ФГ'],[/финансов/i,'Фин.'],
 [/изобразительн/i,'ИЗО'],[/история россии|всеобщая история/i,'Ист.'],[/^основы психологии/i,'Псих.'],
 [/религиозных/i,'ОРКСЭ'],[/духовно-нравств/i,'ОДНКНР'],[/окружающий/i,'Окр.'],
 [/орлята/i,'Орл.'],[/литературное чтение на родном/i,'РЛЧ'],[/родной язык/i,'РЯ'],
 [/иностранный.*немецк/i,'Нем.'],[/иностранный/i,'Англ.'],[/алгоритмики|программирования/i,'ВДА'],
 [/информатика и икт/i,'ИКТ'],[/практическая информатика/i,'ПИКТ'],[/индивидуальный/i,'ИУП'],
 [/безопасности и защиты/i,'ОБЗР'],[/родная литература/i,'РЛ'],[/медицинская статистика/i,'МСт'],
 [/фармакологи/i,'Фарм.'],[/физическая химия/i,'ФХ'],[/биохимия/i,'БХ'],[/педагогики/i,'Пед.'],
 [/актуальные вопросы.*истор/i,'АВИ'],[/актуальные вопросы.*обществ/i,'АВО'],[/права человека/i,'Право'],
 [/дорожная грамотность/i,'ДГБ'],[/технология/i,'Труд'],[/семьеведение/i,'Сем.'],[/черчение/i,'Черч.'],
 [/твои друзья/i,'Друз.'],[/подготовка к огэ/i,'ОГЭ'],[/юный спасатель/i,'МЧС'],[/начальная военная/i,'НВП'],
 [/педагогический имидж/i,'ПИм'],[/педагогический конструктор/i,'ПК'],[/россия.*история/i,'Рос.']
];
const longSubjectName=subjectName;
subjectName=function(l){
 if(settings.labels[l.subjectId])return settings.labels[l.subjectId];
 const name=lookup('subjects',l.subjectId)?.name||'';
 return settings.abbreviate?(compactNames.find(([re])=>re.test(name))?.[1]||longSubjectName(l)):name;
};
card=function(l){
 return nativeCard(l).replace('class="lesson ',`style="--subject-color:${subjectColor(l.subjectId)}" class="lesson ${selectedLesson===l.id?'selected ':''}`).replace(/title="[^"]*"/,`title="${h(lookup('subjects',l.subjectId)?.name)} · ${h(teacherName(l.teacherId))} · ${h(l.groupName||'Весь класс')} · ${h(l.time||'')}"`);
};
function dateBar(){
 return `<div class="date-switch"><button id="prev-date" aria-label="Назад">‹</button><input id="date" aria-label="Дата" type="date" value="${date}"><button id="next-date" aria-label="Вперед">›</button></div>`;
}
function bindDateBar(step=1){
 $('#date').onchange=e=>{date=e.target.value||date;selectedLesson=null;render()};
 $('#prev-date').onclick=()=>{date=E.addDays(date,-step);render()};
 $('#next-date').onclick=()=>{date=E.addDays(date,step);render()};
}
renderSchedule=function(){
 $('#heading-actions').innerHTML='<button id="cover-open">Отсутствие учителя</button><button id="rebuild" class="primary">Пересчитать день</button><button id="print">Печать A4</button>';
 $('#cover-open').onclick=()=>showAbsence();$('#rebuild').onclick=showRebuild;$('#print').onclick=showPrint;
 $('#controls').innerHTML=`<div class="ribbon">${dateBar()}<div class="segmented"><button data-mode="week" class="${mode==='week'?'active':''}">Неделя</button><button data-mode="day" class="${mode==='day'?'active':''}">День</button></div><select id="axis" aria-label="Строки расписания"><option value="classes">Классы</option><option value="teachers">Учителя</option><option value="rooms">Кабинеты</option></select><select id="grade" aria-label="Ступень"><option value="all">Вся школа</option><option value="primary">1–4 классы</option><option value="middle">5–9 классы</option><option value="senior">10–11 классы</option></select><select id="class" aria-label="Класс">${options(db.classes,classFilter,'Все классы')}</select><button id="class-choice">Выбор классов</button><span class="spacer"></span><button id="display-settings">Вид карточки</button><button id="density">${compact?'Развернуть':'Компактно'}</button></div>`;
 bindDateBar(mode==='week'?7:1);
 $('#axis').value=axis;$('#axis').onchange=e=>{axis=e.target.value;render()};
 $('#grade').value=grade;$('#grade').onchange=e=>{grade=e.target.value;selectedClasses=null;render()};
 $('#class').onchange=e=>{classFilter=e.target.value;render()};
 $('#class-choice').onclick=showClassChoice;$('#display-settings').onclick=showSettings;
 $('#density').onclick=()=>{compact=!compact;render()};
 $$('[data-mode]').forEach(b=>b.onclick=()=>{mode=b.dataset.mode;render()});
 const dates=mode==='week'?Array.from({length:SM.weekLength(db)},(_,i)=>E.addDays(monday(date),i)):[date];
 const ids=new Set(selected().map(c=>c.id));
 const rows=E.sortProfileRows(E.effective(db).filter(l=>dates.includes(l.date)&&ids.has(l.classId)&&!l.cancelled&&!l.parked),db);
 const entities=axis==='classes'?selected():db[axis].filter(x=>rows.some(l=>l[axis==='teachers'?'teacherId':'roomId']===x.id));
 const key=axis==='classes'?'classId':axis==='teachers'?'teacherId':'roomId',max=Math.max(SM.dayLength(db),...rows.map(l=>l.slot));
 const warning=E.conflicts(db,rows).length,changed=rows.filter(x=>db.overrides[x.id]).length;
 $('#view').innerHTML=`<div class="board-meta"><span>${fmt(dates[0])}${dates.length>1?' – '+fmt(dates.at(-1)):''} · ${entities.length} ${axis==='classes'?'классов':axis==='teachers'?'учителей':'кабинетов'}</span><div><span class="legend-dot original"></span> Базовое <span class="legend-dot altered"></span> Изменено: ${changed} <span class="legend-dot absent"></span> Отсутствие <button id="open-warnings">${warning} замечаний</button></div></div><div class="matrix-scroll ${compact?'compact':''} ${mode==='week'?'weekly':'daily'}"><table class="matrix"><thead><tr><th class="entity-col" rowspan="2">${axis==='classes'?'Класс':axis==='teachers'?'Учитель':'Кабинет'}</th>${dates.map(d=>`<th colspan="${max}" class="day-header"><button data-day="${d}">${['Воскресенье','Понедельник','Вторник','Среда','Четверг','Пятница','Суббота'][new Date(d+'T12:00:00').getDay()]} <small>${fmt(d)}</small></button></th>`).join('')}</tr><tr>${dates.map(d=>Array.from({length:max},(_,i)=>`<th class="period-header ${i===0?'day-start':''}">${i+1}</th>`).join('')).join('')}</tr></thead><tbody>${entities.map(c=>`<tr><th class="entity-col">${h(axis==='teachers'?short(c.name):c.name)}</th>${dates.map(d=>Array.from({length:max},(_,i)=>{const ls=rows.filter(l=>l[key]===c.id&&l.date===d&&l.slot===i+1);return `<td class="${axis==='classes'?'drop-cell':''} ${i===0?'day-start':''}" ${axis==='classes'?`data-cell-class="${h(c.id)}" data-cell-date="${d}" data-cell-slot="${i+1}"`:''}>${ls.map(l=>card(l)).join('')|| (axis==='classes'?`<button class="empty-slot" data-add="${h(c.id)}|${d}|${i+1}" aria-label="Добавить ${h(c.name)} ${d} урок ${i+1}">+</button>`:'')}</td>`}).join('')).join('')}</tr>`).join('')}</tbody></table></div><div class="board-bottom"><span>Клик: карточка · Двойной клик: редактировать · Перетаскивание: перенос или обмен блоками подгрупп</span><button id="undo-board" ${db.history.length?'':'disabled'}>Отменить последнее действие</button></div><div id="lesson-inspector"></div>`;
 $('#open-warnings').onclick=()=>setRoute('conflicts');$('#undo-board').onclick=undo;
 $$('[data-day]').forEach(b=>b.onclick=()=>{date=b.dataset.day;mode='day';render()});
 bindCards();renderInspector();
};
bindCards=function(){
 $$('[data-lesson]').forEach(b=>{
  b.onclick=()=>{selectedLesson=b.dataset.lesson;$$('[data-lesson]').forEach(x=>x.classList.toggle('selected',x.dataset.lesson===selectedLesson));renderInspector()};
  b.ondblclick=()=>showLesson(b.dataset.lesson);
  b.oncontextmenu=e=>{e.preventDefault();showLesson(b.dataset.lesson)};
  b.ondragstart=e=>{dragId=b.dataset.lesson;e.dataTransfer.setData('text/plain',dragId)};
 });
 $$('[data-add]').forEach(b=>b.onclick=()=>{const [classId,d,slot]=b.dataset.add.split('|');showLesson(null,{classId,date:d,slot:+slot})});
 $$('.drop-cell').forEach(c=>{
  c.ondragover=e=>{e.preventDefault();c.classList.add('drag-over')};c.ondragleave=()=>c.classList.remove('drag-over');
  c.ondrop=e=>{
   e.preventDefault();c.classList.remove('drag-over');
   const l=E.effective(db).find(x=>x.id===(dragId||e.dataTransfer.getData('text/plain')));if(!l)return;
   if(l.classId!==c.dataset.cellClass){message('Перенос между разными классами запрещен.');return}
   if(l.date===c.dataset.cellDate&&l.slot===+c.dataset.cellSlot)return;
   try{const patches=E.transfer(db,l.id,c.dataset.cellDate,+c.dataset.cellSlot);previewPatches('Перенос / обмен уроков',patches,[])}
   catch(err){message(err.message)}
  };
 });
};
function renderInspector(){
 const el=$('#lesson-inspector');if(!el)return;
 const l=E.effective(db).find(x=>x.id===selectedLesson);
 if(!l){el.innerHTML='';return}
 el.innerHTML=`<div class="inspector"><div><span class="eyebrow">${h(lookup('classes',l.classId)?.name)} · ${fmt(l.date)} · ${l.slot}-й урок · ${h(l.time)}</span><h3>${h(lookup('subjects',l.subjectId)?.name)}</h3><p>${h(teacherName(l.teacherId))} · ${h(l.roomId?roomName(l.roomId):'Без кабинета')} · ${h(l.groupName||'Весь класс')}</p></div><div class="inspector-actions"><button id="inspect-edit">Редактировать</button><button id="inspect-cover" class="primary">Подобрать замену</button><button id="inspect-cancel" class="danger">${l.cancelled?'Восстановить':'Отменить урок'}</button><button id="inspect-close" aria-label="Закрыть карточку">×</button></div></div>`;
 $('#inspect-close').onclick=()=>{selectedLesson=null;renderInspector()};
 $('#inspect-edit').onclick=()=>showLesson(l.id);
 $('#inspect-cover').onclick=()=>{date=l.date;coverLesson=l.id;coverShow='all';setRoute('absences')};
 $('#inspect-cancel').onclick=()=>l.cancelled?showLesson(l.id):cancelLesson(l);
}
let coverBatch=new Set(),coverLedgerScope='day';
function coverDay(){
 return coverOccurrences({...db,preferences:settings},date,date);
}
function coverOccurrences(work,start,end){
 const source=SM.expand(work,start,end),originals=new Map(source.map(l=>[l.id,l]));
 return E.effectiveRows(work,start,end,source).map(lesson=>coverOccurrence(lesson,originals,work));
}
function coverOccurrence(lesson,source,work){
 const original=E.replacementOriginal(lesson,source.get(lesson.id))||lesson.teacherId;
 const scheduled={...lesson,parked:false};
 const absence=E.absencesFor(scheduled,work).findLast(a=>!E.absenceAcknowledged(lesson,a));
 const deleted=lesson.baseHoliday||['Удаление нагрузки','Уменьшение недельной нагрузки'].includes(lesson.cancelReason);
 const visible=!deleted&&(!lesson.parked||lesson.parkingArea==='side'&&!!absence);
 const classAbsent=!!E.classAbsenceFor(scheduled,work);
 const replaceable=visible&&!classAbsent&&(!lesson.cancelled||!!absence||!!lesson.absenceId);
 return {lesson,original,visible,classAbsent,replaceable,pending:replaceable&&!lesson.cancelled&&!!absence};
}
function absenceName(a){return a.classId?'Класс '+lookup('classes',a.classId)?.name:short(teacherName(a.teacherId))}
function coverChoice(){coverBatch.clear();coverLesson=null;render()}
function coverLessonLabel(l){
 const cls=lookup('classes',l.classId)?.name||'—';
 return cls+' · '+(lookup('subjects',l.subjectId)?.name||subjectName(l))+(l.groupName?' · '+l.groupName:'');
}
function coverCards(records){
 const groups=new Map();
 for(const record of records){
  const key=record.teacherId||record.classId;
  const groupKey=(record.teacherId?'teacher:':'class:')+key;
  if(!groups.has(groupKey))groups.set(groupKey,[]);
  groups.get(groupKey).push(record);
 }
 return [...groups.values()];
}
renderAbsences=function(){
 $('#heading-actions').innerHTML='<button id="add-absence" class="primary">Добавить отсутствие</button><button id="rebuild">Рассчитать замены</button><button id="month-report">Отчёт за месяц</button>';
 $('#add-absence').onclick=()=>showAbsence();$('#rebuild').onclick=showRebuild;$('#month-report').onclick=showMonthReport;
 if(coverTeacher&&!lookup('teachers',coverTeacher))coverTeacher='';
 if(coverClass&&!lookup('classes',coverClass))coverClass='';
 $('#controls').innerHTML=`<div class="ribbon cover-toolbar">${dateBar()}<select id="cover-filter" aria-label="Учитель">${options(db.teachers,coverTeacher,'Все учителя')}</select><select id="cover-class" aria-label="Класс">${options(db.classes,coverClass,'Все классы')}</select><div class="segmented"><button data-cover-show="pending" class="${coverShow==='pending'?'active':''}">Требуют решения</button><button data-cover-show="class-absence" class="${coverShow==='class-absence'?'active':''}">Классы отсутствуют</button><button data-cover-show="all" class="${coverShow==='all'?'active':''}">Все уроки дня</button></div></div>`;
 bindDateBar();
 $('#cover-filter').onchange=e=>{coverTeacher=e.target.value;coverChoice()};
 $('#cover-class').onchange=e=>{coverClass=e.target.value;coverChoice()};
 $$('[data-cover-show]').forEach(b=>b.onclick=()=>{coverShow=b.dataset.coverShow;coverChoice()});
 const groups=coverCards(db.absences.filter(a=>(a.startDate||a.date)<=date&&(a.endDate||a.startDate||a.date)>=date));
 const day=coverDay();
 const lessons=day.filter(({lesson:l,original,visible,pending,classAbsent})=>visible&&
  (!coverTeacher||original===coverTeacher||l.teacherId===coverTeacher)&&(!coverClass||l.classId===coverClass)&&
  (coverShow==='all'||(coverShow==='class-absence'?classAbsent&&!l.cancelled:pending)))
  .sort((a,b)=>a.lesson.slot-b.lesson.slot||(lookup('classes',a.lesson.classId)?.name||'').localeCompare(lookup('classes',b.lesson.classId)?.name||'','ru',{numeric:true}));
 const active=lessons.find(x=>x.lesson.id===coverLesson)||lessons[0];
 const retained=lessons.filter(x=>x.replaceable&&coverBatch.has(x.lesson.id));
 if(!retained.length&&active?.replaceable&&coverLesson!==active.lesson.id)retained.push(active);
 coverLesson=active?.lesson.id||null;
 coverBatch=new Set(retained.map(x=>x.lesson.id));
 const pending=day.filter(x=>x.pending).length;
 const cards=groups.map((records,index)=>{
  const a=records[0],selected=a.teacherId?coverTeacher===a.teacherId:coverClass===a.classId;
  return `<article class="absent-item ${selected?'selected':''}"><button type="button" class="absence-card-button" data-absence-filter="${index}" aria-pressed="${selected}"><strong>${h(absenceName(a))}</strong>${records.map(record=>`<small>${h(record.reason)} · уроки ${record.startSlot||1}–${record.endSlot||20}</small><small>${fmt(record.startDate||record.date)} — ${fmt(record.endDate||record.startDate||record.date)}</small>${record.note?`<small>${h(record.note)}</small>`:''}`).join('')}</button>
   <div class="absence-card-actions">${records.map(record=>`<button data-remove-absence="${h(record.id)}" title="${h(record.reason||'')}">Снять отметку${records.length>1?' · '+h(record.reason):''}</button>`).join('')}<button class="danger" data-cancel-absent-day="${index}">Отменить без замены за день</button></div></article>`;
 }).join('');
 $('#view').innerHTML=`<div class="cover-summary"><strong>${groups.length}</strong> отсутствуют <strong>${pending}</strong> уроков требуют замены</div><div class="cover-workspace"><section class="cover-pane"><header><h2>Отсутствуют</h2><span>${groups.length}</span></header><div class="pane-content">${cards||'<div class="empty-pane">На эту дату отсутствий нет.</div>'}</div></section><section class="cover-pane" id="cover-lessons"><header><h2>${coverShow==='pending'?'Нужна замена':coverShow==='class-absence'?'Классы отсутствуют':'Уроки дня'}</h2><span>${lessons.length}</span></header><div class="pane-content">${lessons.map(({lesson:l,original,classAbsent,pending})=>{
  const status=classAbsent?'Класс отсутствует':l.cancelled?'Отменён':l.suspended||l.parked?'Снят':pending?'Нужна замена':E.activeReplacement(l,original)?'Замена назначена':'По плану';
  const teacher=l.teacherId!==original?short(teacherName(original))+' → '+short(teacherName(l.teacherId)):short(teacherName(l.teacherId));
  return `<button class="cover-lesson ${l.id===coverLesson?'selected':''}" data-cover-lesson="${h(l.id)}" aria-pressed="${l.id===coverLesson}"><span class="slot-badge">${l.slot}</span><span><strong>${h(coverLessonLabel(l))}</strong><small>${h(teacher)}</small></span><span class="tag">${status}</span></button>`;
 }).join('')||'<div class="empty-pane">Уроков для выбранных условий нет.</div>'}</div></section><section class="cover-pane candidates-pane"><header><h2>Кто может заменить</h2></header><div class="pane-content" id="cover-candidates"></div></section><section class="cover-pane cover-ledger" id="cover-ledger" aria-labelledby="cover-ledger-heading"></section></div>`;
 renderCoverLedger(day);
 $$('[data-cover-lesson]').forEach(b=>b.onclick=()=>{
  coverLesson=b.dataset.coverLesson;
  coverBatch=new Set(lessons.find(x=>x.lesson.id===coverLesson)?.replaceable?[coverLesson]:[]);
  render();
 });
 $$('[data-absence-filter]').forEach(b=>b.onclick=()=>{
  const a=groups[+b.dataset.absenceFilter][0];
  coverTeacher=a.teacherId||'';coverClass=a.classId||'';coverShow=a.classId?'class-absence':'all';coverChoice();
  if(window.ParallelAndroid)requestAnimationFrame(()=>$('#cover-lessons')?.scrollIntoView({block:'start'}));
 });
 $$('[data-cancel-absent-day]').forEach(b=>b.onclick=()=>{
  const records=groups[+b.dataset.cancelAbsentDay];
  const patches=day.flatMap(({lesson:l})=>{
   const a=records.findLast(record=>E.absenceMatches(record,{...l,parked:false}));
   return a&&!l.cancelled&&(!l.parked||l.parkingArea==='side')?
    [{id:l.id,before:l,after:{...l,cancelled:true,cancelReason:a.reason,absenceId:a.id}}]:[];
  });
  previewPatches('Отмена без замены · '+absenceName(records[0]),patches,[]);
 });
 $$('[data-remove-absence]').forEach(b=>b.onclick=()=>dialog('Снять отсутствие','<p>Уже выполненные замены и отмены останутся. При необходимости отмените их через историю.</p>',[{text:'Снять отметку',class:'primary',action:()=>{
  $('#dialog').close();transact('Снятие отсутствия',()=>db.absences=db.absences.filter(a=>a.id!==b.dataset.removeAbsence));
 }}]));
 if(active)renderCandidates(active,lessons,day.map(x=>x.lesson));
 else $('#cover-candidates').innerHTML='<div class="empty-pane">Выберите отсутствующего или измените фильтры.</div>';
};
function renderCandidates(active,lessons,day){
 const l=active.lesson,work={...db,preferences:settings};
 if(!coverTeacher&&!coverClass)lessons=lessons.filter(x=>x.original===active.original);
 const selected=lessons.filter(x=>x.replaceable&&coverBatch.has(x.lesson.id)).map(x=>x.lesson);
 const matches=selected.map(lesson=>new Map(E.candidates(lesson,work,day).map(c=>[c.teacher.id,c])));
 const list=[...(matches[0]?.values()||[])].flatMap(candidate=>{
  const teacher=candidate.teacher,results=matches.map(m=>m.get(teacher.id));
  if(results.some(result=>!result))return [];
  const rows=selected.map(lesson=>E.replacementLesson(lesson,teacher.id,work));
  const overlaps=rows.some((row,i)=>rows.slice(i+1).some(other=>E.pairIssues(row,other,work).includes('Учитель занят одновременно')));
  const busy=overlaps||results.some(result=>result.busy);
  const exact=results.filter(result=>result.subject).length;
  const related=[...new Set(results.filter(result=>result.related).flatMap(result=>result.matchingSubjects))];
  const notices=results.flatMap(({availability},index)=>{
   const {occupied,restrictions,absences}=availability;
   const reasons=[
    ...occupied.map(row=>'занят · '+coverLessonLabel(row)),
    ...absences.map(a=>'отсутствует'+(a.reason?' · '+a.reason:'')),
    ...restrictions
   ];
   return reasons.length?[rows[index].slot+'-й урок · '+reasons.join(' · ')]:[];
  });
  if(overlaps)notices.push('Выбранные уроки идут одновременно');
  return [{teacher,rows,busy,exact,related,notices}];
 }).sort((a,b)=>Number(a.busy)-Number(b.busy)||b.exact-a.exact||a.teacher.name.localeCompare(b.teacher.name,'ru'));
 $('#cover-candidates').innerHTML=`<div class="selected-cover"><strong>${l.slot}-й урок · ${h(coverLessonLabel(l))}</strong><p>${h(teacherName(l.teacherId))}</p><div class="candidate-actions"><button id="cover-edit">Изменить урок</button>${l.cancelled?'':'<button id="cover-cancel" class="danger">Отменить без замены</button>'}</div></div>
  <fieldset class="cover-pick"><legend>Уроки для замены</legend>${lessons.filter(x=>x.replaceable).map(({lesson})=>`<label><input type="checkbox" data-cover-pick="${h(lesson.id)}" ${coverBatch.has(lesson.id)?'checked':''}><span>${lesson.slot}. ${h(coverLessonLabel(lesson))}${lesson.cancelled?' · отменён':lesson.suspended||lesson.parked?' · снят':''}</span></label>`).join('')||'<span>Нет уроков для назначения замены.</span>'}</fieldset>
  ${selected.length?`<div id="ranked-candidates">${list.length?'':'<p class="empty-pane">Нет учителя этого или смежного предмета для всех выбранных уроков.</p>'}
   ${list.map(c=>`<article class="ranked-candidate" data-candidate="${h(c.teacher.id)}"><div class="candidate-title"><span><strong>${h(short(c.teacher.name))}</strong><small>${c.exact===selected.length?'Преподаёт выбранный предмет':h((c.exact?'Совпадений: '+c.exact+' · ':'')+'Смежные предметы: '+c.related.join(', '))}</small>
   ${c.notices.map(notice=>`<small class="cover-conflict">${h(notice)}</small>`).join('')}</span><button data-replace="${h(c.teacher.id)}" ${c.busy?'title="Добавить урок в расписание учителя"':''}>${selected.length===1?'Заменить':'Заменить · '+selected.length}</button></div></article>`).join('')}</div>`:'<p class="empty-pane">Отметьте уроки, чтобы подобрать учителя.</p>'}`;
 $('#cover-edit').onclick=()=>showLesson(l.id);
 if($('#cover-cancel'))$('#cover-cancel').onclick=()=>cancelLesson(l);
 $$('[data-cover-pick]').forEach(input=>input.onchange=()=>{
  if(input.checked)coverBatch.add(input.dataset.coverPick);else coverBatch.delete(input.dataset.coverPick);
  renderCandidates(active,lessons,day);
  $$('[data-cover-pick]').find(x=>x.dataset.coverPick===input.dataset.coverPick)?.focus();
 });
 $$('[data-replace]').forEach(button=>button.onclick=()=>{
  const candidate=list.find(c=>c.teacher.id===button.dataset.replace);
  const patches=selected.map((before,index)=>({id:before.id,before,after:candidate.rows[index]}));
  if(!candidate.busy){
   const resolved=E.resolvePatches(work,patches);
   if(!E.newIssues(work,resolved).length){
    applyPatches('Назначена замена',resolved);
    return;
   }
  }
  const direct=E.directReplacementPatches(work,patches);
  const label=direct.some(p=>p.after.placementForced)?'Назначена замена с пересечением':'Назначена замена';
  applyPatches(label,direct,true);
 });
}
const oldShowPrint=showPrint;
showPrint=function(){
 dialog('Печать расписания',`<p>${fmt(date)} · ${selected().length} выбранных классов</p><label class="field">Вариант печати<select id="print-layout"><option value="rows">Общая таблица: классы строками, уроки столбцами</option><option value="detail">Подробные карточки: несколько классов на странице</option></select></label><div class="form-grid"><label class="checkbox-line"><input type="checkbox" id="print-teachers">Печатать учителей</label><label class="checkbox-line"><input type="checkbox" id="print-rooms">Печатать кабинеты</label></div><p class="hint">A4, альбомная ориентация. В общей таблице печатается выбранный день. Чем больше подробностей в карточках, тем больше страниц. Проверьте предварительный просмотр.</p>`,[{text:'Печатать',class:'primary',action:()=>{
  if($('#print-layout').value==='detail'){oldShowPrint();return}
  const withTeachers=$('#print-teachers').checked,withRooms=$('#print-rooms').checked;
  const rows=E.effective(db).filter(l=>l.date===date),max=Math.max(SM.dayLength(db),...rows.map(l=>l.slot));
  $('#print-root').innerHTML=`<section class="print-class-rows"><h1>${h(db.meta.school)} · ${fmt(date)} · ${days[new Date(date+'T12:00:00').getDay()]}</h1><table><thead><tr><th>Класс</th>${Array.from({length:max},(_,i)=>`<th>${i+1}</th>`).join('')}</tr></thead><tbody>${selected().map(c=>`<tr><th>${h(c.name)}</th>${Array.from({length:max},(_,i)=>`<td>${rows.filter(l=>l.classId===c.id&&l.slot===i+1).map(l=>`<div class="print-row-card">${l.cancelled?'ОТМЕНА: ':''}<strong>${h(subjectName(l))}</strong>${l.groupName?` <span>(${h(l.groupName)})</span>`:''}${withTeachers?`<small>${h(short(teacherName(l.teacherId)))}</small>`:''}${withRooms&&l.roomId?`<small>${h(roomName(l.roomId))}</small>`:''}</div>`).join('')||'—'}</td>`).join('')}</tr>`).join('')}</tbody></table><p>Рабочая копия · ${fmt(date)} · изменения включены</p></section>`;
  $$('.print-row-card span').forEach(span=>{
   const label=span.textContent.slice(1,-1).trim();
   if(db.subjects.some(s=>s.name===label)){span.remove();return}
   span.textContent='('+label.replace(/Социально-гуманитарный/gi,'СГ').replace(/Химико-биологический/gi,'ХБ').replace(/Физико-математический/gi,'ФМ').replace(/Углубленный/gi,'угл.').replace(/Базовый/gi,'баз.')+')';
  });
  $('#dialog').close();window.print();
 }}]);
};
function showAbsence(){
 const historyScope=studioHistoryScope();
 const targets={
  teachers:{key:'teacherId',label:'Учителя',choose:'Выбрать учителей',records:db.teachers,selected:coverTeacher,
   reasons:`<optgroup label="Больничный"><option>Больничный</option></optgroup>
    <optgroup label="Перестановки"><option>Отгул</option></optgroup>
    <optgroup label="Снятие"><option>Мероприятие</option><option>Поручение</option><option>Командировка</option><option>Другое</option></optgroup>`},
  classes:{key:'classId',label:'Классы',choose:'Выбрать классы',records:db.classes,selected:coverClass,
   reasons:'<option>Отсутствие</option><option>Мероприятие</option><option>Экскурсия</option><option>Карантин</option><option>Другое</option>'}
 };
 const kinds=Object.keys(targets),initial=coverClass&&!coverTeacher?'classes':'teachers';
 const lists=kinds.map(kind=>{
  const target=targets[kind];
  const records=[...target.records].sort((a,b)=>a.name.localeCompare(b.name,'ru',{numeric:true}));
  return `<div class="absence-choice-list" data-absence-choices="${kind}" role="group" aria-label="${target.label}" ${kind===initial?'':'hidden'}>${records.map(x=>
   `<label class="absence-choice" title="${h(x.name)}"><input type="checkbox" value="${h(x.id)}" ${x.id===target.selected?'checked':''}><span>${h(x.name)}</span></label>`).join('')}</div>`;
 }).join('');
 dialog('Добавить отсутствие',`<div class="absence-form">
  <div class="absence-target">
   <label class="field">Кого отметить<select id="absence-kind">${kinds.map(kind=>`<option value="${kind}" ${kind===initial?'selected':''}>${targets[kind].label}</option>`).join('')}</select></label>
   <button type="button" id="absence-picker-toggle" popovertarget="absence-picker"><span></span><span aria-hidden="true">▾</span></button>
   <div id="absence-picker" popover="auto" role="dialog" aria-label="${targets[initial].label}">
    <div class="absence-picker-toolbar">
     <input type="search" id="absence-search" placeholder="Поиск по списку" aria-label="Поиск по списку" autofocus>
     <button type="button" popovertarget="absence-picker" popovertargetaction="hide">Готово</button>
    </div>
    ${lists}
    <p id="absence-no-results" hidden>Ничего не найдено</p>
    <div id="absence-pages" hidden>
     <button type="button" id="absence-prev">Назад</button>
     <span id="absence-page" aria-live="polite"></span>
     <button type="button" id="absence-next">Далее</button>
    </div>
   </div>
  </div>
  <div class="absence-settings">
   <label class="field">С даты<input type="date" id="absence-start" value="${date}"></label>
   <label class="field">По дату включительно<input type="date" id="absence-end" value="${date}"></label>
   <label class="field">С урока<input type="number" id="absence-from" min="1" max="${SM.dayLength(db)}" value="1"></label>
   <label class="field">По урок включительно<input type="number" id="absence-to" min="1" max="${SM.dayLength(db)}" value="${SM.dayLength(db)}"></label>
   <label class="field absence-wide">Причина<select id="absence-reason">${targets[initial].reasons}</select></label>
   <label class="field absence-wide">Основание / примечание<input id="absence-note" type="text"></label>
   <p class="hint absence-wide">Номера уроков применяются к каждому дню диапазона.</p>
  </div>
  </div><p id="absence-error" role="alert" hidden></p>`,[{text:'Добавить и подобрать замены',class:'primary',action:()=>{
  const kind=$('#absence-kind').value,{key}=targets[kind];
  const ids=$$(`[data-absence-choices="${kind}"] input:checked`).map(input=>input.value);
  const startDate=$('#absence-start').value,endDate=$('#absence-end').value;
  const startSlot=$('#absence-from').valueAsNumber,endSlot=$('#absence-to').valueAsNumber;
  const reason=$('#absence-reason').value,note=$('#absence-note').value.trim();
  const error=$('#absence-error');
  if(!ids.length||!startDate||!endDate||endDate<startDate||!Number.isInteger(startSlot)||!Number.isInteger(endSlot)||startSlot<1||endSlot>SM.dayLength(db)||endSlot<startSlot){
   error.textContent=!ids.length?'Выберите хотя бы одного учителя или класс.':'Проверьте даты и номера уроков.';
   error.hidden=false;return;
  }
  const entries=ids.filter(id=>!db.absences.some(a=>
   a[key]===id&&(a.startDate||a.date)===startDate&&(a.endDate||a.startDate||a.date)===endDate&&
   (a.startSlot||1)===startSlot&&(a.endSlot||20)===endSlot&&a.reason===reason&&(a.note||'')===note
  )).map((id,index)=>({id:'absence-'+(crypto.randomUUID?.()||Date.now()+'-'+index),[key]:id,startDate,endDate,startSlot,endSlot,reason,note}));
  $('#dialog').close();date=startDate;coverTeacher=kind==='teachers'&&ids.length===1?ids[0]:'';
  coverClass=kind==='classes'&&ids.length===1?ids[0]:'';coverBatch.clear();coverLesson=null;coverShow='pending';route='absences';
  if(entries.length){
   const label=entries.length===1?'Отсутствие: '+absenceName(entries[0]):`Отсутствие · ${targets[kind].label.toLowerCase()}: ${entries.length}`;
   transact(label,()=>db.absences.push(...entries),historyScope);
  }else render();
 }}]);
 const kind=$('#absence-kind'),searchBox=$('#absence-search');
 const picker=$('#absence-picker'),toggle=$('#absence-picker-toggle');
 // Older Android System WebView releases have no Popover API.
 const nativePopover=typeof picker.showPopover==='function';
 const pickerOpen=()=>nativePopover?picker.matches(':popover-open'):!picker.hidden;
 function closePicker(){
  if(nativePopover)picker.hidePopover();
  else picker.hidden=true;
 }
 if(!nativePopover){
  picker.hidden=true;
  picker.style.zIndex='10';
  toggle.onclick=()=>{picker.hidden=!picker.hidden;updatePicker()};
  picker.querySelector('[popovertargetaction=hide]').onclick=closePicker;
 }
 const pages=$('#absence-pages'),previous=$('#absence-prev'),next=$('#absence-next');
 const listsByKind=Object.fromEntries(kinds.map(key=>[key,$(`[data-absence-choices="${key}"]`)]));
 let page=0;
 function updateSelection(){
  const target=targets[kind.value];
  const checked=[...listsByKind[kind.value].querySelectorAll('input:checked')];
  const names=checked.map(input=>input.closest('label').textContent.trim());
  toggle.firstElementChild.textContent=names.length===1?names[0]:names.length?`${target.label} · выбрано ${names.length}`:target.choose;
  toggle.title=names.join(', ');
 }
 function updatePicker(){
  if(!pickerOpen())return;
  const teacherList=kind.value==='teachers',list=listsByKind[kind.value];
  const width=Math.min(teacherList?960:460,innerWidth-24);
  const columns=Math.max(1,Math.floor((width-26)/(teacherList?220:72)));
  const pageSize=columns*Math.max(1,Math.floor((innerHeight-124)/32));
  const query=searchBox.value.trim().toLocaleLowerCase('ru');
  const choices=[...list.querySelectorAll('.absence-choice')];
  const found=choices.filter(label=>label.textContent.toLocaleLowerCase('ru').includes(query));
  const pageCount=Math.max(1,Math.ceil(found.length/pageSize));
  page=Math.min(page,pageCount-1);
  const shown=new Set(found.slice(page*pageSize,(page+1)*pageSize));
  choices.forEach(choice=>choice.hidden=!shown.has(choice));
  picker.style.width=width+'px';
  picker.style.setProperty('--absence-columns',columns);
  $('#absence-no-results').hidden=!!found.length;
  pages.hidden=pageCount<=1;
  previous.disabled=page===0;next.disabled=page===pageCount-1;
  $('#absence-page').textContent=`${page+1} / ${pageCount}`;
  const anchor=toggle.getBoundingClientRect(),height=picker.offsetHeight;
  const top=anchor.bottom+6+height<=innerHeight-12?anchor.bottom+6:
   anchor.top-6-height>=12?anchor.top-6-height:innerHeight-height-12;
  picker.style.left=Math.max(12,Math.min(anchor.left,innerWidth-width-12))+'px';
  picker.style.top=Math.max(12,top)+'px';
 }
 kind.onchange=()=>{
  closePicker();
  searchBox.value='';page=0;
  for(const key of kinds)listsByKind[key].hidden=key!==kind.value;
  picker.setAttribute('aria-label',targets[kind.value].label);
  $('#absence-reason').innerHTML=targets[kind.value].reasons;
  updateSelection();
 };
 picker.onchange=updateSelection;
 picker.ontoggle=event=>{if(event.newState==='open')updatePicker()};
 searchBox.oninput=()=>{page=0;updatePicker()};
 previous.onclick=()=>{page--;updatePicker()};
 next.onclick=()=>{page++;updatePicker()};
 window.addEventListener('resize',updatePicker);
 $('#dialog').addEventListener('close',()=>{
  if(pickerOpen())closePicker();
  window.removeEventListener('resize',updatePicker);
 },{once:true});
 updateSelection();
}
showRebuild=function(){
 const modal=$('#dialog'),day=date,classIds=selected().map(c=>c.id);
 dialog('Пересчёт дня · '+fmt(day),`
  <p>Рассчитать замены отсутствующих учителей и заполнить окна для ${classIds.length} выбранных классов.</p>
  <div class="optimizer-options">
   <label class="checkbox-line"><input id="opt-related" type="checkbox" checked>Учитывать преподавателей смежных предметов</label>
   <label class="checkbox-line"><input id="opt-cancel" type="checkbox">Отменять без замены, если подходящего учителя нет</label>
   <label class="checkbox-line"><input id="opt-compact" type="checkbox" checked>Уплотнить день с помощью одного или нескольких переносов</label>
   <label class="checkbox-line"><input id="opt-pull" type="checkbox">При необходимости брать последний урок следующих дней этой недели</label>
  </div>
  <p class="hint">Сначала проверяются свободные преподаватели этого предмета, затем смежного. В расчёт входят автоматически снятые из-за отсутствия уроки. Ручные переносы и замены остаются на месте. Карточки из резерва и корзины пропускаются.</p>
  <p id="optimizer-status" role="status" hidden></p>`,[
  {text:'Рассчитать предложения',class:'primary',action:start},
  {text:'Отменить расчёт',action:()=>modal.close()}
 ]);
 const run=$('#dialog-action-0'),cancel=$('#dialog-action-1'),status=$('#optimizer-status'),inputs=$$('.optimizer-options input');
 cancel.hidden=true;
 async function start(){
  const options={classIds,allowRelated:$('#opt-related').checked,cancelUnresolved:$('#opt-cancel').checked,
   compact:$('#opt-compact').checked,pullForward:$('#opt-pull').checked};
  const project=db,revision=stateMark(),{history,...schedule}=db;
  const request=new AbortController();
  let worker,workerURL;
  function stop(){
   modal.removeEventListener('close',stop);
   request.abort();
   worker?.terminate();
   if(workerURL)URL.revokeObjectURL(workerURL);
  }
  function fail(detail){
   stop();
   if(!modal.open||!status.isConnected)return;
   run.disabled=false;run.textContent='Рассчитать предложения';cancel.hidden=true;
   inputs.forEach(input=>input.disabled=false);
   status.className='error';status.textContent='Не удалось рассчитать предложения. '+detail;
  }
  run.disabled=true;run.textContent='Рассчитываю…';cancel.hidden=false;
  inputs.forEach(input=>input.disabled=true);
  status.hidden=false;status.className='hint';status.textContent='Подбираю замены и проверяю переносы. Расчёт можно отменить.';
  cancel.focus();
  modal.addEventListener('close',stop,{once:true});
  try{
   // WebView2 serves Wails assets to the window. Bundle them before starting the worker.
   const names=['studio-model.js','room-engine.js','engine.js','day-optimizer-worker.js'];
   const scripts=await Promise.all(names.map(async name=>{
    const response=await fetch(name,{signal:request.signal});
    if(!response.ok)throw Error('Не удалось загрузить вычислитель.');
    return response.text();
   }));
   if(request.signal.aborted||!modal.open||!status.isConnected)return;
   workerURL=URL.createObjectURL(new Blob(scripts.flatMap(script=>[script,'\n;']),{type:'text/javascript'}));
   worker=new Worker(workerURL);
   worker.onerror=event=>{event.preventDefault();fail('Не удалось запустить вычислитель. Повторите попытку.')};
   worker.onmessageerror=()=>fail('Вычислитель вернул нечитаемый результат. Повторите попытку.');
   worker.onmessage=({data:{result,error}})=>{
    if(!modal.open||!status.isConnected){stop();return}
    if(error){fail(error);return}
    if(db!==project||stateMark()!==revision){fail('Расписание изменилось во время расчёта. Повторите попытку.');return}
    stop();
    previewPatches('Результат пересчёта · '+fmt(day),result.patches,result.unresolved,result.errors,result.gaps);
   };
   worker.postMessage({schedule:{...schedule,preferences:settings},date:day,options});
  }catch(error){if(!request.signal.aborted)fail(error.message||String(error))}
 }
};
function previewPatches(title,patches,unresolved,issues=null,gaps=[]){
 if(issues===null){
  const work={...db,preferences:settings};
  patches=E.resolvePatches(work,patches);
  issues=E.newIssues(work,patches);
 }
 const source=db,mark=stateMark();
 const apply=()=>{
  if(source!==db||stateMark()!==mark){
   $('#dialog').close();
   message('Расписание изменилось после расчёта. Рассчитайте предложения заново.');
   return;
  }
  $('#dialog').close();
  applyPatches(title,patches);
 };
 const openWindows=gaps.length?`<h3>Оставшиеся окна в расписании классов (${gaps.reduce((n,row)=>n+row.slots.length,0)})</h3><ul>${gaps.map(({classId,slots})=>
  `<li>${h(lookup('classes',classId)?.name||'—')} · уроки ${slots.join(', ')}</li>`).join('')}</ul>`:'';
 const priorStatus=lesson=>lesson.suspended?'<br><small>Снят автоматически из-за отсутствия</small>':
  lesson.parked?'<br><small>Убран в резерв</small>':'';
 dialog(title,`<div class="plan-totals"><span><strong>${patches.filter(p=>p.before.teacherId!==p.after.teacherId).length}</strong> замен</span><span><strong>${patches.filter(p=>!p.before.cancelled&&p.after.cancelled).length}</strong> отмен</span><span><strong>${patches.filter(p=>p.before.slot!==p.after.slot||p.before.date!==p.after.date).length}</strong> переносов</span><span><strong>${unresolved.length}</strong> не решено</span></div>${gaps.length?'<p class="hint">Остались окна у классов. Их список под таблицей.</p>':''}${patches.length?`<div class="table-wrap"><table class="data-table"><thead><tr><th>Класс · предмет</th><th>Было</th><th>Будет</th></tr></thead><tbody>${patches.map(p=>`<tr><td>${h(lookup('classes',p.before.classId)?.name)} · ${h(subjectName(p.before))}<small>${h(p.before.groupName||'')}</small></td><td>${fmt(p.before.date)} · ${p.before.slot}<br>${h(short(teacherName(p.before.teacherId)))}${priorStatus(p.before)}</td><td>${p.after.cancelled?'<strong>Отменить без замены</strong>':`${fmt(p.after.date)} · ${p.after.slot}<br>${h(short(teacherName(p.after.teacherId)))}`}</td></tr>`).join('')}</tbody></table></div>`:'<p>Изменений не предложено.</p>'}${unresolved.length?`<h3>Требуют ручного решения</h3><ul>${unresolved.map(l=>`<li>${h(lookup('classes',l.classId)?.name)} · ${l.slot} · ${h(subjectName(l))}: ${h(l.reason)}</li>`).join('')}</ul>`:''}${openWindows}${issues.length?`<p class="error">Применение заблокировано: ${h([...new Set(issues.map(x=>x.kind))].join('; '))}</p>`:'<p class="hint">Новых пересечений учителей, кабинетов или подгрупп не обнаружено. Ранее существовавшие замечания не исправляются автоматически.</p>'}`,[{text:'Не применять',action:()=>$('#dialog').close()},...(patches.length&&!issues.length?[{text:'Применить '+patches.length+' изменений',class:'primary',action:apply}]:[])]);
}
function monthRows(m){
 if(!/^\d{4}-(0[1-9]|1[0-2])$/.test(m))return [];
 const {start,end}=E.replacementPeriod(m+'-01','month');
 const work={...db,preferences:settings};
 const rows=coverOccurrences(work,start,end).filter(x=>x.visible);
 const liveReplacement=({lesson,original,classAbsent})=>!classAbsent&&E.activeReplacement(lesson,original);
 return db.teachers.map(t=>{
  const original=rows.filter(x=>x.original===t.id);
  const absenceLessons=original.filter(({lesson})=>E.absencesFor({...lesson,teacherId:t.id,parked:false},work).some(a=>a.teacherId===t.id)).length;
  return {teacher:t.name,absenceLessons,cancelled:original.filter(x=>x.lesson.cancelled).length,
   received:rows.filter(x=>x.lesson.teacherId===t.id&&liveReplacement(x)).length,covered:original.filter(liveReplacement).length,
   unresolved:rows.filter(x=>x.lesson.teacherId===t.id&&x.pending).length};
 }).filter(x=>x.absenceLessons||x.cancelled||x.received||x.covered||x.unresolved);
}
function reportTable(rows){return `<table class="data-table"><thead><tr><th>Учитель</th><th>Уроков отсутствия</th><th>Отменено</th><th>Заменил коллегу</th><th>Замещено у него</th><th>Не решено</th></tr></thead><tbody>${rows.map(x=>`<tr><td>${h(x.teacher)}</td><td>${x.absenceLessons}</td><td>${x.cancelled}</td><td>${x.received}</td><td>${x.covered}</td><td>${x.unresolved}</td></tr>`).join('')}</tbody></table>`}
function showMonthReport(){
 month=date.slice(0,7);
 dialog('Учет отсутствий и замен',`<label class="field">Месяц<input type="month" id="report-month" value="${month}"></label><div id="monthly-table" class="table-wrap">${reportTable(monthRows(month))}</div><p class="hint">Количество записей уроков, не расчет оплаты и не кадровый табель. Объединенные группы могут давать несколько записей на один час. Отгулы и причины находятся в журнале.</p>`,[{text:'Скачать CSV',action:()=>csv('Замены_'+month+'.csv',monthRows(month))},{text:'Печатать',action:()=>{$('#print-root').innerHTML=`<section class="print-page"><h1>Учет замен · ${h(month)}</h1>${reportTable(monthRows(month))}</section>`;$('#dialog').close();window.print()}}]);
 $('#report-month').onchange=e=>{month=e.target.value;$('#monthly-table').innerHTML=reportTable(monthRows(month))};
}
const coverLedgerScopes={day:'День',week:'Неделя',month:'Месяц',all:'Всего'};
const ledgerDate=new Intl.DateTimeFormat('ru-RU',{day:'2-digit',month:'2-digit',year:'numeric',timeZone:'UTC'});
function ledgerDateLabel(value){return ledgerDate.format(new Date(value+'T12:00:00Z'))}
function coverLedgerTable(rows,printing=false){
 function person(id){
  const name=teacherName(id);
  return printing?h(name):`<span title="${h(name)}">${h(short(name))}</span>`;
 }
 return `<table class="cover-ledger-table"><thead><tr><th scope="col">Дата / урок</th><th scope="col">Класс и предмет</th><th scope="col">Заменил</th><th scope="col">Вместо кого</th></tr></thead><tbody>
  ${rows.map(({lesson,original})=>`<tr data-ledger-lesson="${h(lesson.id)}"><td><time datetime="${h(lesson.date)}">${ledgerDateLabel(lesson.date)}</time><small>${lesson.slot}-й урок</small></td>
   <td><strong>${h(lookup('classes',lesson.classId)?.name||'—')}</strong> · ${h(lookup('subjects',lesson.subjectId)?.name||subjectName(lesson))}
   ${lesson.groupName?`<small>${h(lesson.groupName)}</small>`:''}</td>
   <td>${person(lesson.teacherId)}${lesson.replacementMethod==='automatic'?'<small>Пересчёт</small>':lesson.replacementMethod==='manual'?'<small>Назначено вручную</small>':''}</td><td>${person(original)}</td></tr>`).join('')}
 </tbody></table>`;
}
function renderCoverLedger(day){
 const {start,end}=E.replacementPeriod(date,coverLedgerScope),work={...db,preferences:settings};
 const rows=E.replacementRows(work,start,end);
 const classes=new Map(db.classes.map(c=>[c.id,c.name]));
 rows.sort((a,b)=>b.lesson.date.localeCompare(a.lesson.date)||a.lesson.slot-b.lesson.slot||
  (classes.get(a.lesson.classId)||'').localeCompare(classes.get(b.lesson.classId)||'','ru',{numeric:true}));
 const period=start===null?'Все даты':start===end?ledgerDateLabel(start):ledgerDateLabel(start)+' — '+ledgerDateLabel(end);
 $('#cover-ledger').innerHTML=`<header><h2 id="cover-ledger-heading">Учёт замен</h2><button id="print-cover" ${rows.length?'':'disabled'}>Печать замен</button></header>
  <div class="cover-ledger-toolbar">
   <div class="segmented" role="group" aria-label="Период учёта замен">${Object.entries(coverLedgerScopes).map(([scope,label])=>
    `<button data-ledger-scope="${scope}" aria-pressed="${scope===coverLedgerScope}" class="${scope===coverLedgerScope?'active':''}">${label}</button>`).join('')}</div>
   <p class="cover-ledger-period" aria-live="polite"><span>${period}</span><span>Назначено: <strong>${rows.length}</strong></span></p>
  </div>
  <div class="pane-content">${rows.length?coverLedgerTable(rows):'<p class="empty-pane">За этот период замен нет.</p>'}</div>`;
 $$('[data-ledger-scope]').forEach(button=>button.onclick=()=>{
  coverLedgerScope=button.dataset.ledgerScope;
  renderCoverLedger(day);
  $('[data-ledger-scope="'+coverLedgerScope+'"]').focus();
 });
 $('#print-cover').onclick=()=>printCover(rows,period);
}
function printCover(rows,period){
 const caption=`${h(db.meta.school)} · ${h(period)} · Назначено: ${rows.length}`;
 const table=coverLedgerTable(rows,true);
 dialog('Печать замен',`<p>${caption}</p><div class="table-wrap">${table}</div>`,[
  {text:'Закрыть',action:()=>$('#dialog').close()},
  {text:'Печатать',class:'primary',action:()=>{
   $('#print-root').innerHTML=`<section class="print-page print-cover-ledger"><h1>Назначенные замены</h1><p>${caption}</p>${table}</section>`;
   $('#dialog').close();
   window.print();
  }}
 ]);

}
renderData=function(){
 $('#view').innerHTML=`<div class="panel"><h2>Рабочая база открывается автоматически</h2><p>${db.classes.length} классов · ${db.teachers.length} учителя · ${db.lessons.length.toLocaleString('ru-RU')} исходных записей уроков.</p><p>Изменения сохраняются в SQLite на сервере приватного предпросмотра. Статус справа вверху подтверждает результат. После перезагрузки в том же браузере база и история восстанавливаются.</p><p>При потере связи не закрывайте вкладку: повторите сохранение или скачайте резервную копию. Рабочая область привязана к браузеру; для переноса на другое устройство используйте экспорт и импорт. Это не общий многопользовательский сервер.</p><button id="data-save" class="primary">Скачать резервную копию</button> <button id="data-open">Импортировать другую базу</button></div><div class="panel"><h2>Ежедневная работа</h2><ol class="help-list"><li>В «Расписании» строки обозначают классы, столбцы сгруппированы с понедельника по пятницу. Нажмите на день для подробного вида.</li><li>Добавьте отсутствие: учитель, даты, номера уроков, причина.</li><li>На экране «Замены» выберите урок и свободного преподавателя справа. Отмените урок, если замены не будет.</li><li>«Пересчитать день» предложит замены и переносы. Проверьте список до применения.</li><li>Отменяйте ошибочные операции в истории. Печатайте расписание и лист замен.</li></ol></div><div class="panel"><h2>Границы реализации</h2><p>Самостоятельный интерфейс по логике диспетчера aSc, не продукт aSc и не точная копия всех его возможностей. Пересчет работает в пределах выбранного дня. Годовой генератор по нагрузке, нормативы, кадровый учет и обратная синхронизация с ВШ не реализованы.</p><p>В рабочей базе нет ФИО учеников, СНИЛС, паспортов или адресов. База содержит учителей и расписание. Не публикуйте приложение вместе с рабочими данными без отдельного решения о доступе.</p><p>Сервер предпросмотра не заменяет постоянный школьный сервер. Для долговременной эксплуатации нужны собственное размещение и резервное копирование.</p></div>`;
 $('#data-save').onclick=save;$('#data-open').onclick=()=>$('#file').click();
 $('#data-save').insertAdjacentHTML('afterend',' <button id="appearance">Светлая / темная тема</button>');
 $('#appearance').onclick=()=>{theme=theme==='dark'?'light':'dark';document.documentElement.dataset.theme=theme};
};
// Imports are explicit replacements, including when current data are already saved.
$('#file').onchange=async e=>{
 const f=e.target.files[0];if(!f)return;
 try{
  if(f.size>80*1024*1024)throw Error('Слишком большой файл');
  const next=normalize(JSON.parse(await f.text()));
  dialog('Заменить рабочую базу?',`<p>Файл «${h(f.name)}»: ${next.classes.length} классов, ${next.lessons.length} записей. Он заменит текущую рабочую базу в этой области. Перед заменой сохраните резервную копию.</p>`,[{text:'Резервная копия текущей базы',action:save},{text:'Импортировать',class:'primary',action:()=>{
   $('#dialog').close();db=next;settings={...settings,...db.preferences,labels:db.preferences?.labels||{}};
   selectedClasses=null;classFilter='';teacherFilter='';grade='all';coverLesson=null;coverTeacher='';coverClass='';selectedLesson=null;
   date=db.lessons.some(l=>l.date===date)?date:db.lessons[0]?.date||date;fingerprint='';dirty=true;render();
  }}]);
 }catch(e){message('Импорт не выполнен: '+e.message)}
 $('#file').value='';
};
async function boot(){
 const timing=window.parallelStartup={bootMs:performance.now()};let stage=performance.now();
 $('#view').innerHTML='<div class="loading-screen"><span class="loading-spinner"></span><h2>Открываю расписание школы</h2><p>Рабочая база загружается автоматически.</p></div>';
 renderStatus();$('#controls').innerHTML='';$('#navigation').innerHTML='';
 try{
  const res=await fetch(API+'/api/state');timing.fetchMs=performance.now()-stage;stage=performance.now();const result=await res.json();timing.jsonMs=performance.now()-stage;if(!res.ok)throw Error(result.error);
  stage=performance.now();db=normalize(result.state);timing.normalizeMs=performance.now()-stage;revision=result.revision;connected=true;
  settings={...settings,...db.preferences,labels:db.preferences?.labels||{}};
  stage=performance.now();dirty=!!db.__catalogChanged;fingerprint=dirty?'':stateMark();lastSaved=new Date(result.updated).toLocaleTimeString('ru-RU',{hour:'2-digit',minute:'2-digit'});loading=false;render();timing.renderMs=performance.now()-stage;timing.domReadyMs=performance.now();document.dispatchEvent(new CustomEvent('parallel:workspace-ready'));
 }catch(e){
  window.go?.main?.DesktopBridge?.LogFrontendError?.(String(e.stack||e.message));
  loading=false;saveError=e.message;renderStatus();
  $('#view').innerHTML='<div class="empty-state"><h2>Рабочая база временно недоступна</h2><p>Данные не заменены демонстрацией. Попробуйте подключиться снова.</p><button id="retry-boot" class="primary">Повторить подключение</button></div>';
  $('#retry-boot').onclick=boot;
 }
}
// Later scripts install the schedule, directory and native-window handlers.
// Wait for all of them even when the local IPC response arrives immediately.
document.addEventListener('DOMContentLoaded',boot,{once:true});
document.addEventListener('keydown',e=>{
 if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='s'){e.preventDefault();connected?persist():save()}
 if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='z'&&!['INPUT','TEXTAREA','SELECT'].includes(e.target.tagName)&&!$('#dialog').open){e.preventDefault();undo()}
});
