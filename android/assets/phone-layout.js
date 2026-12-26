/* The phone has a compact overview and a larger mode for touch editing. */
(()=>{
 const landscape=matchMedia('(orientation: landscape)');
 const scopes=['classes','teachers','rooms','general'];
 const axisNames=['Классы','Учителя','Кабинеты','Общее'];
 const baseNames=['Понедельник','Вторник','Среда','Четверг','Пятница'];
 const views={portrait:'day',landscape:'week'};
 let size='fit',baseDay=0,shape='',observer=null,statusTimer=0;
 const getSpan=()=>views[landscape.matches?'landscape':'portrait'];
 window.parallelPhoneDates=weekDates=>getSpan()==='week'
  ? weekDates
  : [studioPeriod==='base'?weekDates[baseDay]:date];

 function control(id,fn){
  const element=document.getElementById(id);
  if(element)element.onclick=fn;
 }
 function moveDate(delta){
  studioCancel();
  if(studioPeriod==='base'){
   baseDay=Math.max(0,Math.min(4,baseDay+delta));
  }else{
   let next=E.addDays(date,delta*(getSpan()==='week'?7:1));
   date=next;
  }
  render();
 }
 function updateSelection(){
  const hint=$('#studio-hint');
  const bar=$('#phone-selection');
  if(!bar)return;
  const lesson=studioRows.find(row=>row.id===studioPick?.id);
  bar.hidden=!lesson;
  if(lesson)bar.querySelector('span').textContent=studioBrief(lesson)+' · Выберите ячейку';
  if(hint)hint.hidden=true;
 }
 const oldTake=studioTake,oldCancel=studioCancel;
 studioTake=function(id){oldTake(id);updateSelection()};
 studioCancel=function(){oldCancel();updateSelection()};
 const showMessage=message;
 message=function(value){
  clearTimeout(statusTimer);
  showMessage(value);
  if(value&&route==='schedule')statusTimer=setTimeout(()=>showMessage(''),3600);
 };

 function fitMatrix(){
  const grid=$('.studio-grid'),matrix=$('.studio-matrix');
  if(!grid||!matrix)return;
  const count=Math.max(1,studioEntities.length),columns=studioSlots*studioDates.length;
  const short=landscape.matches,isTeacher=studioAxis==='teachers';
  const entity=isTeacher?(size==='fit'?short?100:91:122):size==='fit'?40:52;
  const column=size==='fit'?Math.max(columns>10?15:25,Math.floor((grid.clientWidth-entity)/columns)):isTeacher?74:54;
  const head=short?17:20,footer=size==='fit'?0:short?17:21;
  const row=size==='fit'?Math.max(short?19:10,Math.floor((grid.clientHeight-2*head-footer-1)/count)):38;
  matrix.style.setProperty('--phone-entity',entity+'px');
  matrix.style.setProperty('--phone-column',column+'px');
  matrix.style.setProperty('--phone-row',row+'px');
  matrix.style.setProperty('--phone-head',head+'px');
  matrix.style.setProperty('--phone-footer',footer+'px');
  matrix.style.setProperty('--phone-font',size==='fit'?Math.max(8,Math.min(13,Math.floor(Math.min(row*.58,column*.56))))+'px':'14px');
 }

 function renderToolbar(){
  const original=$('.studio-toolbar');
  if(!original)return;
  const span=getSpan();
  const filter=studioTeacherFocus();
  const existingDate=original.querySelector('#date');
  const effectiveDate=studioPeriod==='base'?studioDates[0]:date;
  const range=span==='week'?fmt(studioDates[0])+' — '+fmt(studioDates.at(-1)):'';
  $('#phone-tools')?.remove();
  $('#phone-selection')?.remove();
  original.insertAdjacentHTML('beforebegin',`<div id="phone-tools" class="phone-tools no-print">
   <div class="phone-date">
    <button id="phone-prev" aria-label="Предыдущ${span==='day'?'ий день':'ая неделя'}">‹</button>
    ${studioPeriod==='base'?span==='day'?'<select id="phone-base-day" aria-label="День недели">'+baseNames.map((name,i)=>`<option value="${i}" ${i===baseDay?'selected':''}>${name}</option>`).join('')+'</select>':'<span>Основная неделя</span>':
      `<input id="phone-date" aria-label="Дата расписания" type="date" value="${h(effectiveDate)}">`}
    <button id="phone-next" aria-label="Следующ${span==='day'?'ий день':'ая неделя'}">›</button>
   </div>
   <select id="phone-axis" aria-label="Строки расписания">${scopes.map((axis,i)=>`<option value="${axis}" ${studioAxis===axis?'selected':''}>${axisNames[i]}</option>`).join('')}</select>
   <button id="phone-span" title="Переключить день и неделю">${span==='day'?'День':'Неделя'}</button>
   <button id="phone-size" title="Масштаб расписания">${size==='fit'?'Крупнее':'Уместить'}</button>
   <button id="phone-more" aria-label="Настройки расписания" aria-expanded="false">⋯</button>
   <div class="phone-options" id="phone-options" hidden>
    <select id="phone-period" aria-label="Период"><option value="base" ${studioPeriod==='base'?'selected':''}>Основное расписание</option><option value="weeks" ${studioPeriod==='weeks'?'selected':''}>По неделям</option></select>
    ${studioPeriod==='weeks'?'<button data-phone-target="#studio-today">Сегодня</button><button data-phone-target="#studio-copy-day">Копировать день</button>':''}
    <button data-phone-target="#class-choice">Выбор классов</button><button data-phone-target="#display-settings">Вид карточки</button>
    ${studioAxis==='teachers'?'<button data-phone-target="#studio-unfixed-teachers">'+(filter?'Показать всех учителей':'Без строгого кабинета')+'</button>':''}
   </div>
   ${range?`<span class="phone-range">${h(range)}</span>`:''}
  </div><div id="phone-selection" class="phone-selection" hidden><span></span><button id="phone-cancel-pick">Отменить выбор</button></div>`);
  control('phone-prev',()=>moveDate(-1));
  control('phone-next',()=>moveDate(1));
  if(existingDate)$('#phone-date').onchange=e=>{studioCancel();date=e.target.value||date;render()};
  if($('#phone-base-day'))$('#phone-base-day').onchange=e=>{studioCancel();baseDay=Number(e.target.value);render()};
  $('#phone-axis').onchange=e=>original.querySelector('[data-studio-axis="'+e.target.value+'"]').click();
  $('#phone-period').onchange=e=>original.querySelector('[data-period="'+e.target.value+'"]').click();
  control('phone-span',()=>{
   studioCancel();
   views[landscape.matches?'landscape':'portrait']=span==='day'?'week':'day';
   render();
  });
  control('phone-size',()=>{size=size==='fit'?'detail':'fit';render()});
  control('phone-cancel-pick',()=>studioCancel());
  control('phone-more',()=>{
   const menu=$('#phone-options');menu.hidden=!menu.hidden;
   $('#phone-more').setAttribute('aria-expanded',String(!menu.hidden));
  });
  $$('[data-phone-target]').forEach(button=>button.onclick=()=>{
   $('#phone-options').hidden=true;
   $('#phone-more').setAttribute('aria-expanded','false');
   original.querySelector(button.dataset.phoneTarget)?.click();
  });
  if(window.ParallelAndroid)$('#phone-tools').classList.toggle('phone-landscape',landscape.matches);
  updateSelection();
 }

 const oldRender=render;
 render=function(){
  oldRender();
  if(route!=='schedule'){shape='';observer?.disconnect();return}
  renderToolbar();
  const grid=$('.studio-grid');
  if(!grid)return;
  const next=[studioPeriod,studioAxis,studioDates[0],getSpan(),size].join('|');
  if(shape!==next){grid.scrollTop=0;grid.scrollLeft=0;shape=next}
  const layout=()=>{
   document.body.dataset.phoneSize=size;
   document.body.dataset.phoneSpan=getSpan();
   fitMatrix();
  };
  layout();
  observer?.disconnect();
  observer=new ResizeObserver(layout);
  observer.observe(grid);
 };
 landscape.addEventListener('change',()=>{if(route==='schedule'){studioCancel();render()}});
 document.addEventListener('pointerdown',event=>{
  const menu=$('#phone-options'),button=$('#phone-more');
  if(menu&&!menu.hidden&&!menu.contains(event.target)&&!button.contains(event.target)){
   menu.hidden=true;
   button.setAttribute('aria-expanded','false');
  }
 });
})();
