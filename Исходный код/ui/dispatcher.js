/* Dispatcher v2: server persistence, class-row weekly matrix and cover desk. */
const API='';
let revision=0,connected=false,saving=false,saveTimer=null,saveAgain=false,saveError='',lastSaved='',fingerprint='',loading=true;
let selectedLesson=null,coverLesson=null,coverTeacher='',coverClass='',coverShow='pending',axis='classes',compact=true,month='2026-09';
const nativeRender=render,nativeCard=card,nativeData=renderData;
mode='week';theme='light';document.documentElement.dataset.theme=theme;
titles.schedule=['Расписание','Классы сверху вниз · Понедельник–пятница слева направо'];
titles.absences=['Замены','Отсутствие → урок → свободный преподаватель'];
titles.data=['База и резервные копии','Автоматическое сохранение в приватной рабочей области'];
document.querySelector('.sidebar-bottom').innerHTML='<strong>Рабочая база школы</strong><p>Автосохранение включено после подключения. ВШ не изменяется.</p><button id="theme-v2" class="text-button">Светлая / темная</button>';
$('#theme-v2').onclick=()=>{theme=theme==='dark'?'light':'dark';document.documentElement.dataset.theme=theme};
$('.brand small').textContent='ДИСПЕТЧЕР РАСПИСАНИЯ';
$('#save-file').textContent='Резервная копия';$('#open-file').textContent='Импорт';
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
function applyPatches(label,patches){
 const issues=E.newIssues(db,patches);
 if(issues.length){message('Изменения не применены: '+[...new Set(issues.map(x=>x.kind))].join('; '));return false}
 transact(label,()=>patches.forEach(p=>db.overrides[p.id]={...db.overrides[p.id],...p.after}));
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
 const dates=mode==='week'?Array.from({length:5},(_,i)=>E.addDays(monday(date),i)):[date];
 const ids=new Set(selected().map(c=>c.id));
 const rows=E.sortProfileRows(E.effective(db).filter(l=>dates.includes(l.date)&&ids.has(l.classId)&&!l.cancelled&&!l.parked),db);
 const entities=axis==='classes'?selected():db[axis].filter(x=>rows.some(l=>l[axis==='teachers'?'teacherId':'roomId']===x.id));
 const key=axis==='classes'?'classId':axis==='teachers'?'teacherId':'roomId',max=Math.max(8,...rows.map(l=>l.slot));
 const warning=E.conflicts(db,rows).length,changed=rows.filter(x=>db.overrides[x.id]).length;
 $('#view').innerHTML=`<div class="board-meta"><span>${fmt(dates[0])}${dates.length>1?' – '+fmt(dates.at(-1)):''} · ${entities.length} ${axis==='classes'?'классов':axis==='teachers'?'учителей':'кабинетов'}</span><div><span class="legend-dot original"></span> Базовое <span class="legend-dot altered"></span> Изменено: ${changed} <span class="legend-dot absent"></span> Отсутствие <button id="open-warnings">${warning} замечаний</button></div></div><div class="matrix-scroll ${compact?'compact':''} ${mode==='week'?'weekly':'daily'}"><table class="matrix"><thead><tr><th class="entity-col" rowspan="2">${axis==='classes'?'Класс':axis==='teachers'?'Учитель':'Кабинет'}</th>${dates.map(d=>`<th colspan="${max}" class="day-header"><button data-day="${d}">${['Воскресенье','Понедельник','Вторник','Среда','Четверг','Пятница','Суббота'][new Date(d+'T12:00:00').getDay()]} <small>${fmt(d)}</small></button></th>`).join('')}</tr><tr>${dates.map(d=>Array.from({length:max},(_,i)=>`<th class="period-header ${i===0?'day-start':''}">${i+1}</th>`).join('')).join('')}</tr></thead><tbody>${entities.map(c=>`<tr><th class="entity-col">${h(axis==='teachers'?short(c.name):c.name)}</th>${dates.map(d=>Array.from({length:max},(_,i)=>{const ls=rows.filter(l=>l[key]===c.id&&l.date===d&&l.slot===i+1);return `<td class="${axis==='classes'?'drop-cell':''} ${i===0?'day-start':''}" ${axis==='classes'?`data-cell-class="${c.id}" data-cell-date="${d}" data-cell-slot="${i+1}"`:''}>${ls.map(l=>card(l)).join('')|| (axis==='classes'?`<button class="empty-slot" data-add="${c.id}|${d}|${i+1}" aria-label="Добавить ${h(c.name)} ${d} урок ${i+1}">+</button>`:'')}</td>`}).join('')).join('')}</tr>`).join('')}</tbody></table></div><div class="board-bottom"><span>Клик: карточка · Двойной клик: редактировать · Перетаскивание: перенос или обмен блоками подгрупп</span><button id="undo-board" ${db.history.length?'':'disabled'}>Отменить последнее действие</button></div><div id="lesson-inspector"></div>`;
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
function coverRows(){
 return E.effective(db).filter(l=>!l.parked&&l.date===date&&(!coverTeacher||(db.lessons.find(b=>b.id===l.id)?.teacherId||l.teacherId)===coverTeacher)&&(!coverClass||l.classId===coverClass)&&(coverShow==='all'||(!l.cancelled&&E.absenceFor(l,db))));
}
function absenceName(a){return a.classId?'Класс '+lookup('classes',a.classId)?.name:short(teacherName(a.teacherId))}
function teacherStrip(tid,d){
 const rows=E.effectiveBetween({...db,preferences:settings},d,d).filter(l=>l.teacherId===tid&&!l.cancelled&&!l.parked&&!l.suspended);
 return `<div class="teacher-strip">${Array.from({length:8},(_,i)=>{const ls=rows.filter(l=>l.slot===i+1),abs=E.absenceFor({teacherId:tid,date:d,slot:i+1},db);return `<span title="${h(abs?'Отсутствует':ls.map(x=>lookup('classes',x.classId)?.name+' '+subjectName(x)).join(', ')||'Свободен')}" class="${abs?'unavailable':ls.length?'occupied':'free'}"><small>${i+1}</small>${h(abs?'Нет':ls.map(x=>lookup('classes',x.classId)?.name).join('/')||'·')}</span>`}).join('')}</div>`;
}
renderAbsences=function(){
 $('#heading-actions').innerHTML='<button id="add-absence" class="primary">Добавить отсутствие</button><button id="rebuild">Рассчитать замены</button><button id="month-report">Отчет за месяц</button>';
 $('#add-absence').onclick=()=>showAbsence();$('#rebuild').onclick=showRebuild;$('#month-report').onclick=showMonthReport;
 $('#controls').innerHTML=`<div class="ribbon">${dateBar()}<select id="cover-filter" aria-label="Учитель">${options(db.teachers,coverTeacher,'Все учителя')}</select><select id="cover-class" aria-label="Класс">${options(db.classes,coverClass,'Все классы')}</select><div class="segmented"><button data-cover-show="pending" class="${coverShow==='pending'?'active':''}">Требуют решения</button><button data-cover-show="all" class="${coverShow==='all'?'active':''}">Все уроки дня</button></div><span class="spacer"></span><button id="print-cover">Печать замен</button></div>`;
 bindDateBar();$('#cover-filter').onchange=e=>{coverTeacher=e.target.value;coverLesson=null;render()};
 $('#cover-class').onchange=e=>{coverClass=e.target.value;coverLesson=null;render()};
 $$('[data-cover-show]').forEach(b=>b.onclick=()=>{coverShow=b.dataset.coverShow;coverLesson=null;render()});
 $('#print-cover').onclick=printCover;
 const absent=db.absences.filter(a=>(a.startDate||a.date)<=date&&(a.endDate||a.startDate||a.date)>=date);
 const lessons=coverRows().sort((a,b)=>a.slot-b.slot||lookup('classes',a.classId)?.name.localeCompare(lookup('classes',b.classId)?.name,'ru',{numeric:true}));
 let l=lessons.find(x=>x.id===coverLesson)||lessons[0];coverLesson=l?.id||null;
 const pending=E.effective(db).filter(x=>x.date===date&&!x.cancelled&&E.absenceFor(x,db));
 $('#view').innerHTML=`<div class="cover-summary"><strong>${absent.length}</strong> отсутствий <strong>${pending.length}</strong> уроков требуют решения <span>Выберите урок, чтобы посмотреть доступные действия</span></div><div class="cover-workspace"><section class="cover-pane"><header><h2>Отсутствуют</h2><span>${absent.length}</span></header><div class="pane-content">${absent.map(a=>`<article class="absent-item"><strong>${h(absenceName(a))}</strong><small>${h(a.reason)} · уроки ${a.startSlot||1}–${a.endSlot||8}</small><small>${h(a.startDate||a.date)} — ${h(a.endDate||a.startDate||a.date)}</small><p>${h(a.note||'')}</p><button data-absence-filter="${h(a.id)}">Показать уроки</button><button data-remove-absence="${a.id}">Снять отметку</button></article>`).join('')||'<div class="empty-pane">Нет отсутствующих на эту дату.<br>Нажмите «Добавить отсутствие».</div>'}</div></section><section class="cover-pane"><header><h2>Уроки дня</h2><span>${lessons.length}</span></header><div class="pane-content">${lessons.map(x=>`<button class="cover-lesson ${x.id===coverLesson?'selected':''}" data-cover-lesson="${x.id}"><span class="slot-badge">${x.slot}</span><span><strong>${h(lookup('classes',x.classId)?.name)} · ${h(subjectName(x))}</strong><small>${h(short(teacherName(x.teacherId)))}${x.groupName?' · '+h(x.groupName):''}</small></span><span class="tag">${x.cancelled?'Отменен':E.classAbsenceFor(x,db)?'Класс отсутствует':E.absenceFor(x,db)?'Нужна замена':db.overrides[x.id]?'Изменен':'По плану'}</span></button>`).join('')||'<div class="empty-pane">Нерешенных уроков нет.<br>Можно посмотреть все уроки дня.</div>'}</div></section><section class="cover-pane candidates-pane"><header><h2>Кто может заменить</h2></header><div class="pane-content" id="cover-candidates"></div></section></div>`;
 $$('[data-cover-lesson]').forEach(b=>b.onclick=()=>{coverLesson=b.dataset.coverLesson;render()});
 $$('[data-absence-filter]').forEach(b=>b.onclick=()=>{
  const a=absent.find(a=>a.id===b.dataset.absenceFilter);
  coverTeacher=a.teacherId||'';coverClass=a.classId||'';coverLesson=null;render();
 });
 $$('.absent-item').forEach((el,i)=>{
  const a=absent[i],button=document.createElement('button');button.textContent='Отменить без замены за день';button.className='danger';
  button.onclick=()=>{
   const patches=E.effective(db).filter(x=>x.date===date&&!x.cancelled&&E.absenceMatches(a,x)).map(x=>({id:x.id,before:x,after:{...x,cancelled:true,cancelReason:a.reason,absenceId:a.id}}));
   previewPatches('Отмена без замены · '+absenceName(a),patches,[]);
  };
  el.appendChild(button);
 });
 $$('[data-remove-absence]').forEach(b=>b.onclick=()=>dialog('Снять отсутствие','<p>Уже выполненные замены и отмены останутся. При необходимости отмените их через историю.</p>',[{text:'Снять отметку',class:'primary',action:()=>{$('#dialog').close();transact('Снятие отсутствия',()=>db.absences=db.absences.filter(a=>a.id!==b.dataset.removeAbsence))}}]));
 if(l)renderCandidates(l);else $('#cover-candidates').innerHTML='<div class="empty-pane">Выберите урок в средней колонке.</div>';
};
function renderCandidates(l){
 const classAbsent=E.classAbsenceFor(l,db);
 const list=E.candidates(l,db).filter(c=>c.teacher.id!==l.teacherId);
 $('#cover-candidates').innerHTML=`<div class="selected-cover"><strong>${h(lookup('classes',l.classId)?.name)} · ${l.slot}-й урок · ${h(subjectName(l))}</strong><p>${h(teacherName(l.teacherId))}</p>${teacherStrip(l.teacherId,date)}<div class="candidate-actions"><button id="cover-edit">Изменить урок</button><button id="cover-cancel" class="danger">${l.cancelled?'Восстановить':'Отменить без замены'}</button></div></div><p class="hint">Только этот или смежный предмет. Сначала точное совпадение, затем смежный.</p><label class="checkbox-line"><input type="checkbox" id="show-busy">Показать занятых</label><div id="ranked-candidates">${classAbsent?'<p>Класс отсутствует. Для этого урока замена не требуется.</p>':!list.some(c=>!c.busy)?'<p>Нет свободных учителей этого или смежного предмета.</p>':''}${list.map((c,i)=>`<article class="ranked-candidate ${c.busy?'busy hidden-busy':''}"><div class="candidate-title"><span><strong>${h(short(c.teacher.name))}</strong><small>${h(c.qualification)}${c.busy?' · занят или отсутствует':''}${c.known?' · знаком с классом':''}</small></span><button data-replace="${c.teacher.id}" ${c.busy?'disabled':''}>Заменить</button></div>${teacherStrip(c.teacher.id,date)}</article>`).join('')}</div>`;
 $('#cover-edit').onclick=()=>showLesson(l.id);
 $('#cover-cancel').onclick=()=>l.cancelled?showLesson(l.id):cancelLesson(l);
 $('#show-busy').onchange=e=>$$('.hidden-busy').forEach(x=>x.classList.toggle('show-busy',e.target.checked));
 if(classAbsent)$$('#cover-candidates .hint, #cover-candidates .checkbox-line').forEach(el=>el.remove());
 $$('[data-replace]').forEach(b=>b.onclick=()=>{
  const after={...l,teacherId:b.dataset.replace,roomMode:'auto',cancelled:false,substitutionReason:E.absenceFor(l,db)?.reason||'Замена вручную'};
  const p={id:l.id,before:l,after,reason:'Замена учителя'};
  previewPatches('Подтвердить замену',[p],[]);
 });
}
const oldShowPrint=showPrint;
showPrint=function(){
 dialog('Печать расписания',`<p>${fmt(date)} · ${selected().length} выбранных классов</p><label class="field">Вариант печати<select id="print-layout"><option value="rows">Общая таблица: классы строками, уроки столбцами</option><option value="detail">Подробные карточки: несколько классов на странице</option></select></label><div class="form-grid"><label class="checkbox-line"><input type="checkbox" id="print-teachers">Печатать учителей</label><label class="checkbox-line"><input type="checkbox" id="print-rooms">Печатать кабинеты</label></div><p class="hint">A4, альбомная ориентация. В общей таблице печатается выбранный день. Чем больше подробностей в карточках, тем больше страниц. Проверьте предварительный просмотр.</p>`,[{text:'Печатать',class:'primary',action:()=>{
  if($('#print-layout').value==='detail'){oldShowPrint();return}
  const withTeachers=$('#print-teachers').checked,withRooms=$('#print-rooms').checked;
  const rows=E.effective(db).filter(l=>l.date===date),max=Math.max(8,...rows.map(l=>l.slot));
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
   <label class="field">С урока<input type="number" id="absence-from" min="1" max="20" value="1"></label>
   <label class="field">По урок включительно<input type="number" id="absence-to" min="1" max="20" value="8"></label>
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
  if(!ids.length||!startDate||!endDate||endDate<startDate||!Number.isInteger(startSlot)||!Number.isInteger(endSlot)||startSlot<1||endSlot>20||endSlot<startSlot){
   error.textContent=!ids.length?'Выберите хотя бы одного учителя или класс.':'Проверьте даты и номера уроков.';
   error.hidden=false;return;
  }
  const entries=ids.filter(id=>!db.absences.some(a=>
   a[key]===id&&(a.startDate||a.date)===startDate&&(a.endDate||a.startDate||a.date)===endDate&&
   (a.startSlot||1)===startSlot&&(a.endSlot||20)===endSlot&&a.reason===reason&&(a.note||'')===note
  )).map((id,index)=>({id:'absence-'+(crypto.randomUUID?.()||Date.now()+'-'+index),[key]:id,startDate,endDate,startSlot,endSlot,reason,note}));
  $('#dialog').close();date=startDate;coverTeacher=kind==='teachers'&&ids.length===1?ids[0]:'';
  coverClass=kind==='classes'&&ids.length===1?ids[0]:'';coverLesson=null;coverShow='pending';route='absences';
  if(entries.length){
   const label=entries.length===1?'Отсутствие: '+absenceName(entries[0]):`Отсутствие · ${targets[kind].label.toLowerCase()}: ${entries.length}`;
   transact(label,()=>db.absences.push(...entries),historyScope);
  }else render();
 }}]);
 const kind=$('#absence-kind'),searchBox=$('#absence-search');
 const picker=$('#absence-picker'),toggle=$('#absence-picker-toggle');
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
  if(!picker.matches(':popover-open'))return;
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
  picker.hidePopover();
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
  if(picker.matches(':popover-open'))picker.hidePopover();
  window.removeEventListener('resize',updatePicker);
 },{once:true});
 updateSelection();
}
showRebuild=function(){
 dialog('Пересчет дня · '+fmt(date),`<p>Рассчитать замены отсутствующих учителей и заполнить освободившиеся окна для ${selected().length} выбранных классов.</p><div class="optimizer-options"><label class="checkbox-line"><input id="opt-related" type="checkbox" checked>Учитывать преподавателей смежных предметов</label><label class="checkbox-line"><input id="opt-cancel" type="checkbox">Отменять без замены, если подходящего учителя нет</label><label class="checkbox-line"><input id="opt-compact" type="checkbox" checked>Уплотнить день: перенести поздние уроки в окна</label><label class="checkbox-line"><input id="opt-pull" type="checkbox">При необходимости брать последний урок следующих дней этой недели</label></div><p class="hint">Сначала преподаватели этого предмета, затем смежного. Занятые и отсутствующие исключаются. Подгруппы и спарки переносятся блоком, закрепленные уроки сохраняются. Урок со следующего дня переносится только с края расписания, поэтому нового окна в будущем дне не возникает. Перед применением показывается весь список изменений.</p>`,[{text:'Рассчитать предложения',class:'primary',action:()=>{
  const result=E.optimize(db,date,{classIds:selected().map(c=>c.id),allowRelated:$('#opt-related').checked,cancelUnresolved:$('#opt-cancel').checked,compact:$('#opt-compact').checked,pullForward:$('#opt-pull').checked});
  previewPatches('Результат пересчета · '+fmt(date),result.patches,result.unresolved);
 }}]);
};
function previewPatches(title,patches,unresolved){
 patches=E.resolvePatches(db,patches);
 const issues=E.newIssues(db,patches);
 dialog(title,`<div class="plan-totals"><span><strong>${patches.filter(p=>p.before.teacherId!==p.after.teacherId).length}</strong> замен</span><span><strong>${patches.filter(p=>!p.before.cancelled&&p.after.cancelled).length}</strong> отмен</span><span><strong>${patches.filter(p=>p.before.slot!==p.after.slot||p.before.date!==p.after.date).length}</strong> переносов</span><span><strong>${unresolved.length}</strong> не решено</span></div>${patches.length?`<div class="table-wrap"><table class="data-table"><thead><tr><th>Класс · предмет</th><th>Было</th><th>Будет</th></tr></thead><tbody>${patches.map(p=>`<tr><td>${h(lookup('classes',p.before.classId)?.name)} · ${h(subjectName(p.before))}<small>${h(p.before.groupName||'')}</small></td><td>${fmt(p.before.date)} · ${p.before.slot}<br>${h(short(teacherName(p.before.teacherId)))}</td><td>${p.after.cancelled?'<strong>Отмена без замены</strong>':`${fmt(p.after.date)} · ${p.after.slot}<br>${h(short(teacherName(p.after.teacherId)))}`}</td></tr>`).join('')}</tbody></table></div>`:'<p>Изменений не предложено.</p>'}${unresolved.length?`<h3>Требуют ручного решения</h3><ul>${unresolved.map(l=>`<li>${h(lookup('classes',l.classId)?.name)} · ${l.slot} · ${h(subjectName(l))}: ${h(l.reason)}</li>`).join('')}</ul>`:''}${issues.length?`<p class="error">Применение заблокировано: ${h([...new Set(issues.map(x=>x.kind))].join('; '))}</p>`:'<p class="hint">Новых пересечений учителей, кабинетов или подгрупп не обнаружено. Ранее существовавшие замечания не исправляются автоматически.</p>'}`,[{text:'Не применять',action:()=>$('#dialog').close()},...(patches.length&&!issues.length?[{text:'Применить '+patches.length+' изменений',class:'primary',action:()=>{$('#dialog').close();applyPatches(title,patches)}}]:[])]);
}
function monthRows(m){
 const lessons=E.effective(db).filter(l=>l.date.startsWith(m)&&!l.parked);
 const original=new Map(db.lessons.map(l=>[l.id,l]));
 return db.teachers.map(t=>{
  const absent=db.lessons.filter(l=>l.date.startsWith(m)&&l.teacherId===t.id&&E.absencesFor(l,db).some(a=>a.teacherId===t.id));
  return {teacher:t.name,absenceLessons:absent.length,cancelled:lessons.filter(l=>l.cancelled&&original.get(l.id)?.teacherId===t.id).length,received:lessons.filter(l=>!l.cancelled&&l.teacherId===t.id&&original.get(l.id)?.teacherId!==t.id&&original.has(l.id)).length,covered:lessons.filter(l=>!l.cancelled&&original.get(l.id)?.teacherId===t.id&&l.teacherId!==t.id).length,unresolved:lessons.filter(l=>!l.cancelled&&l.teacherId===t.id&&!E.classAbsenceFor(l,db)&&E.absenceFor(l,db)).length};
 }).filter(x=>x.absenceLessons||x.cancelled||x.received||x.covered||x.unresolved);
}
function reportTable(rows){return `<table class="data-table"><thead><tr><th>Учитель</th><th>Уроков отсутствия</th><th>Отменено</th><th>Заменил коллегу</th><th>Замещено у него</th><th>Не решено</th></tr></thead><tbody>${rows.map(x=>`<tr><td>${h(x.teacher)}</td><td>${x.absenceLessons}</td><td>${x.cancelled}</td><td>${x.received}</td><td>${x.covered}</td><td>${x.unresolved}</td></tr>`).join('')}</tbody></table>`}
function showMonthReport(){
 month=date.slice(0,7);
 dialog('Учет отсутствий и замен',`<label class="field">Месяц<input type="month" id="report-month" value="${month}"></label><div id="monthly-table" class="table-wrap">${reportTable(monthRows(month))}</div><p class="hint">Количество записей уроков, не расчет оплаты и не кадровый табель. Объединенные группы могут давать несколько записей на один час. Отгулы и причины находятся в журнале.</p>`,[{text:'Скачать CSV',action:()=>csv('Замены_'+month+'.csv',monthRows(month))},{text:'Печатать',action:()=>{$('#print-root').innerHTML=`<section class="print-page"><h1>Учет замен · ${h(month)}</h1>${reportTable(monthRows(month))}</section>`;$('#dialog').close();window.print()}}]);
 $('#report-month').onchange=e=>{month=e.target.value;$('#monthly-table').innerHTML=reportTable(monthRows(month))};
}
function printCover(){
 const rows=E.sortProfileRows(E.effective(db).filter(l=>l.date===date&&db.overrides[l.id]),db);
 $('#print-root').innerHTML=`<section class="print-page"><h1>Изменения расписания · ${fmt(date)}</h1><table><thead><tr><th>Класс</th><th>Урок</th><th>Предмет</th><th>Было</th><th>Стало</th></tr></thead><tbody>${rows.map(l=>`<tr><td>${h(lookup('classes',l.classId)?.name)}</td><td>${l.slot}</td><td>${h(subjectName(l))}</td><td>${h(short(teacherName(db.lessons.find(x=>x.id===l.id)?.teacherId)))}</td><td>${l.cancelled?'Отмена без замены':h(short(teacherName(l.teacherId)))}</td></tr>`).join('')}</tbody></table></section>`;window.print();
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
