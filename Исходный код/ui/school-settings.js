/* School-wide timetable dimensions belong to the open document, including
   offline copies. The editor keeps a draft until the user accepts it. */
function schoolSummary(){
 const n=SM.weekLength(db),m=SM.dayLength(db);
 return `<div class="school-summary"><div><strong>${h(db.meta.school)}</strong>
  <small>${h(db.meta.academicYear)} · ${n===1?'Пн':'Пн–'+days[n%7]} · ${m===1?'1 урок':'Уроки 1–'+m}</small></div>
  <button type="button" id="data-school-settings">Настройки школы</button></div>`;
}
function schoolSettings(){
 if(loading||projectBusy||$('#dialog').open)return;
 studioCancel();
 const initial=db,yearFixed=PM.hasDatedData(db),min=SM.gridBounds(db);
 const periods=SM.dayLength(db),week=SM.weekLength(db);
 const labels=['1 день · Пн','2 дня · Пн–Вт','3 дня · Пн–Ср','4 дня · Пн–Чт','5 дней · Пн–Пт','6 дней · Пн–Сб','7 дней · Пн–Вс'];
 const bellRow=i=>{
  const [start='',finish='']=(SM.bellTime(db,i)||SM.importedBell(db,i)).split(' - ');
  return `<div class="school-bell" data-bell="${i}"><b>${i}</b>
   <input type="time" aria-label="Начало урока ${i}" value="${h(start)}">
   <input type="time" aria-label="Конец урока ${i}" value="${h(finish)}"></div>`;
 };
 dialog('Настройки школы',`<div id="school-form">
  <label class="field">Название школы<input type="text" id="school-name" maxlength="200" required value="${h(db.meta.school)}"></label>
  <div class="school-grid">
   <label class="field">Учебная неделя<select id="school-days">${labels.map((text,i)=>`<option value="${i+1}" ${week===i+1?'selected':''}>${text}</option>`).join('')}</select></label>
   <div class="field"><label for="school-slots">Уроков в день</label><div class="school-stepper">
    <button id="school-less" type="button" aria-label="Уменьшить число уроков">−</button>
    <input type="number" id="school-slots" inputmode="numeric" min="1" max="20" step="1" required value="${periods}">
    <button id="school-more" type="button" aria-label="Увеличить число уроков">+</button>
   </div></div>
  </div>
  <div id="school-preview" aria-live="polite"></div>
  <p class="hint">Меняется размер сетки. Размещение уроков и ограничения учителей сохраняются. Доступность учителя можно изменить в разделе «Справочники» → «Учителя» → «Данные и время».</p>
  <label class="field">Учебный год<input type="text" id="school-year" ${yearFixed?'readonly':''} value="${h(db.meta.academicYear)}" placeholder="2026-2027" maxlength="12"></label>
  ${yearFixed?'<p class="hint">В этом расписании есть данные по датам. Для другого учебного года выберите «Новое расписание» и скопируйте справочники.</p>':''}
  <details id="school-bells"><summary>Звонки для новых и переносимых уроков</summary>
   <p class="hint">Если очистить время, программа возьмёт звонок из исходного файла, когда он указан. В уже размещённых карточках время сохранится.</p>
   <div class="school-bell"><b>№</b><span>Начало</span><span>Конец</span></div>
   ${Array.from({length:20},(_,i)=>bellRow(i+1)).join('')}
  </details>
  <div id="school-error" class="error" role="alert"></div>
 </div>`,[{text:'Отмена',action:()=>$('#dialog').close()},{text:'Применить',class:'primary',action:apply}]);
 const count=$('#school-slots'),weekSelect=$('#school-days'),error=$('#school-error');
 function preview(){
  const n=+weekSelect.value,m=count.valueAsNumber,valid=Number.isInteger(m)&&m>=1&&m<=20;
  $('#school-less').disabled=valid&&m<=1;
  $('#school-more').disabled=valid&&m>=20;
  for(const row of $$('[data-bell]'))row.hidden=!valid||+row.dataset.bell>m;
  $('#school-preview').innerHTML=valid?`<div style="--days:${n}">${Array.from({length:n},(_,i)=>`<span>${days[(i+1)%7]}</span>`).join('')}</div><strong>${n} × ${m} = ${n*m}</strong>`:'Допустимо от 1 до 20 уроков в день.';
  error.textContent=!valid?'':m<periods&&m<min.slots?`В сетке есть ${min.slots}-й урок. Сначала перенесите занятые уроки.`:n<week&&n<min.days?`В расписании есть занятия за пределами выбранной недели. Требуется дней — ${min.days}.`:'';
  $('#dialog-action-1').disabled=!valid||!!error.textContent;
 }
 function step(delta){
  count.value=Math.max(1,Math.min(20,(Number.isInteger(count.valueAsNumber)?count.valueAsNumber:periods)+delta));
  preview();
 }
 $('#school-less').onclick=()=>step(-1);
 $('#school-more').onclick=()=>step(1);
 count.oninput=weekSelect.onchange=preview;
 preview();
 function apply(){
  try{
   if(initial!==db)throw Error('Открыто другое расписание. Закройте настройки и проверьте файл.');
   const bellTimes={...db.meta.bellTimes};
   for(const row of $$('[data-bell]:not([hidden])')){
    const i=+row.dataset.bell,[a,b]=row.querySelectorAll('input');
    if(a.value===a.defaultValue&&b.value===b.defaultValue)continue;
    if(!!a.value!==!!b.value||a.validity.badInput||b.validity.badInput)throw Error('Укажите начало и конец урока № '+i+'.');
    if(a.value)bellTimes[i]=a.value+' - '+b.value;
    else delete bellTimes[i];
   }
   const next=PM.schoolMeta(db,{school:$('#school-name').value,academicYear:$('#school-year').value,
    daysPerWeek:+weekSelect.value,lessonsPerDay:count.valueAsNumber,bellTimes});
   $('#dialog').close();
   if(JSON.stringify(db.meta)===JSON.stringify(next))return;
   transact('Настройки школы',()=>{db.meta=next},'school');
   message('Настройки применены. Нажмите «Сохранить», чтобы обновить файл расписания.');
  }catch(e){if(e.bellSlot)$('#school-bells').open=true;error.textContent=e.message;error.scrollIntoView({block:'nearest'})}
 }
}
