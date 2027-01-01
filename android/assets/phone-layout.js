/* Mobile presentation of the shared editor. Scale and panels are device-local. */
(()=>{
 const landscape=matchMedia('(orientation: landscape)');
 const wide=matchMedia('(min-width:560px)');
 const axes={classes:'Классы',teachers:'Учителя',rooms:'Кабинеты',general:'Общее'};
 const scales={fit:'Обзор',read:'По ширине',detail:'Крупно'};
 const views={
  portrait:{span:'day',size:'fit',focus:false},
  landscape:{span:'week',size:'fit',focus:true}
 };
 const view=()=>views[landscape.matches?'landscape':'portrait'];
 let baseDay=0,statusTimer=0;
 window.parallelPhoneDates=week=>{
  baseDay=Math.min(baseDay,week.length-1);
  return view().span==='week'?week:[studioPeriod==='base'?week[baseDay]:date];
 };
 function moveDate(delta){
  studioCancel();
  if(studioPeriod==='base')baseDay=Math.max(0,Math.min(SM.weekLength(db)-1,baseDay+delta));
  else date=E.addDays(date,delta*(view().span==='week'?7:1));
  render();
 }
 function updateSelection(){
  const bar=$('#phone-selection');
  if(!bar)return;
  const lesson=studioRows.find(row=>row.id===studioPick?.id);
  bar.hidden=!lesson;
  document.body.toggleAttribute('data-picking',!!lesson);
  // An exchange can leave the displaced lesson in hand. The user can
  // reverse that exchange immediately, or just cancel the new selection.
  placeHistory(view().focus&&wide.matches,!!lesson);
  if(lesson){
   const room=lesson.roomId?PrintTools.roomNumber(roomName(lesson.roomId)):'—';
   bar.querySelector('strong').textContent=[lookup('classes',lesson.classId)?.name,studioSubject(lesson),studioGroup(lesson)].filter(Boolean).join(' · ');
   bar.querySelector('small').textContent=(lesson.slot?lesson.slot+'-й урок · ':'')+(studioAxis==='teachers'?'каб. '+room:'Выберите место');
   bar.setAttribute('aria-label',studioBrief(lesson)+' · Выберите место');
   $('#phone-edit-picked').hidden=!$('.studio-matrix .picked');
  }
 }
 const oldTake=studioTake,oldCancel=studioCancel;
 studioTake=function(id){oldTake(id);updateSelection()};
 studioCancel=function(){oldCancel();updateSelection()};
 const showMessage=message;
 message=function(value){
  clearTimeout(statusTimer);
  // Let TalkBack announce the result without shifting the grid or the buttons.
  if(route==='schedule'&&/^(Отменено|Повторено): /.test(value)&&$('#phone-history-result')){
   $('#phone-history-result').textContent=value;
   value='';
  }
  // A confirmation above the table used to move all touch targets twice.
  if(route==='schedule'&&['Перенос урока.','Обмен уроками.','Изменение кабинета.','Кабинет учителя на день.'].includes(value))value='';
  showMessage(value);
  if(value&&route==='schedule')statusTimer=setTimeout(()=>showMessage(''),3600);
 };

 // Measure the actual lanes rather than assuming particular grade names.
 function rowWeights(matrix){
  return [...matrix.tBodies[0].rows].map(row=>{
   if(studioAxis==='teachers')return 1;
   let lanes=1;
   for(const cell of row.cells)lanes=Math.max(lanes,cell.__studioParts||1);
   return lanes;
  });
 }
 function fitMatrix(){
  const grid=$('.studio-grid'),matrix=$('.studio-matrix');
  if(!grid||!matrix||!grid.clientWidth)return;
  const {size}=view(),fit=size==='fit',detail=size==='detail',short=landscape.matches;
  const columns=studioSlots*studioDates.length;
  const teacher=studioAxis==='teachers';
  const entity=teacher?(detail?124:short?108:Math.min(106,grid.clientWidth*.255)):detail?58:42;
  const column=Math.max(detail?(teacher?76:61):studioDates.length>1?(fit&&short?11:fit?14:36):23,(grid.clientWidth-entity-1)/columns);
  const head=short?18:fit&&grid.clientHeight<470?15:21,footer=detail&&['teachers','rooms'].includes(studioAxis)?24:0;
  const lanes=matrix.phoneLanes||[],weights=lanes.map(count=>1+(count-1)*.58);
  const available=grid.clientHeight-2*head-footer-1;
  const unit=Math.min(48,available/Math.max(1,weights.reduce((a,b)=>a+b,0)));
  const stacked=teacher&&(studioDates.length>1||!fit||column<24);
  matrix.classList.toggle('phone-stack-rooms',stacked);
  const rows=lanes.map((count,i)=>fit?Math.max(stacked?22:short?17:10,Math.floor(unit*weights[i]*10)/10):
   (detail?46:32)+(count-1)*(detail?27:19));
  const dims={entity,column,head,footer,font:fit?Math.max(9,Math.min(13,unit*.77,column*.62)):detail?15:13};
  for(const [key,num] of Object.entries(dims))matrix.style.setProperty('--phone-'+key,num+'px');
  matrix.style.setProperty('--phone-tracks',rows.map(n=>n+'px').join(' ')||'0px');
  matrix.style.setProperty('--columns',columns);
  matrix.style.setProperty('--slots',studioSlots);
  matrix.classList.add('phone-sized');
 }
 const observer=new ResizeObserver(fitMatrix);
 // The desktop fitter rewrites tracks on every orientation change. The only
 // desktop-sized content still used on Android is the optional reserve.
 const fitReserve=studioFit;
 studioFit=function(){if(document.body.dataset.drawer)fitReserve()};
 function changeScale(size,anchor){
  const grid=$('.studio-grid');
  const mid=grid.getBoundingClientRect().top+grid.clientHeight*.5;
  const row=anchor||$('.studio-matrix .picked')?.closest('tr')?.querySelector('th')||
   $$('[data-row-head]').find(th=>th.getBoundingClientRect().bottom>=mid);
  const cell=$('.studio-matrix .picked')?.closest('td');
  view().size=size;
  $('#phone-size').value=size;
  document.body.dataset.phoneSize=size;
  fitMatrix();
  if(row)grid.scrollTop+=row.getBoundingClientRect().top-mid+row.offsetHeight/2;
  if(cell){
   const rect=cell.getBoundingClientRect(),box=grid.getBoundingClientRect();
   grid.scrollLeft+=(rect.left+rect.right-box.left-box.right)/2;
  }else grid.scrollLeft=0;
 }
 function revealRow(th){
  changeScale(view().size==='fit'?'read':view().size,th);
  $('.phone-highlight')?.classList.remove('phone-highlight');
  th.parentElement.classList.add('phone-highlight');
 }
 function findRow(){
  dialog('Найти в расписании','<input type="search" id="phone-search" placeholder="Введите имя или номер" aria-label="Поиск по строкам"><div id="phone-results"></div>');
  const input=$('#phone-search'),result=$('#phone-results');
  const heads=$$('[data-row-head]');
  const search=()=>{
   const term=input.value.trim().toLocaleLowerCase('ru');
   const list=heads.filter(th=>(th.title+' '+th.textContent).toLocaleLowerCase('ru').includes(term));
   result.replaceChildren(...list.map(th=>{
    const button=document.createElement('button');
    button.textContent=th.title||th.textContent;
    button.onclick=()=>{$('#dialog').close();revealRow(th)};
    return button;
   }));
   if(!list.length)result.textContent='В видимых строках совпадений нет.';
  };
  input.oninput=search;
  search();
  input.focus();
 }
 // Keep the editor's actual buttons, handlers and scoped undo/redo stacks.
 // In the wide full-screen layout the bottom bar is hidden.
 function placeHistory(top,picking=false){
  const undoButton=$('#studio-undo'),redoButton=$('#studio-redo');
  if(!undoButton||!redoButton)return;
  const inSelection=picking&&(!undoButton.disabled||!redoButton.disabled);
  const anchor=inSelection?$('#phone-edit-picked'):top?$('#phone-print'):$('#mobile-reserve');
  if(!anchor||redoButton.nextElementSibling===anchor)return;
  anchor.before(undoButton,redoButton);
 }
 function labelHistory(){
  for(const [id,short,label,entries] of [
   ['studio-undo','Отменить','Отменить действие',db.history],
   ['studio-redo','Повторить','Повторить отменённое действие',studioRedo]
  ]){
   const button=document.getElementById(id),entry=entries[studioHistoryIndex(entries)];
   if(!button.classList.contains('phone-history')){
    button.classList.add('phone-history');
    button.innerHTML=`<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 4 3 10l6 6M3 10h10c5 0 8 3 8 9"/></svg><span>${short}</span>`;
    button.setAttribute('aria-label',label);
   }
   button.disabled=!entry;
   button.title=entry?.label?label+' · '+entry.label:label;
  }
 }
 function setFocus(value){
  view().focus=value;
  document.body.toggleAttribute('data-phone-focus',value);
  placeHistory(value&&wide.matches,!!studioPick);
  $('#phone-panels').textContent=value?'☰ Панели':'⛶';
  $('#phone-panels').setAttribute('aria-label',value?'Показать панели':'На весь экран');
  $('#phone-focus').textContent=value?'Показать панели':'На весь экран';
  fitMatrix();
 }
 function setMenu(open){
  const menu=$('#phone-options');
  if(!menu)return;
  menu.hidden=!open;
  $('#phone-more').setAttribute('aria-expanded',String(open));
 }
 window.parallelPhoneBack=()=>{
  if(route!=='schedule')return false;
  if($('#studio-room-menu')){studioCloseRoomMenu();return true}
  if($('#studio-popover')){studioClosePopup();return true}
  if($('#phone-options')&&!$('#phone-options').hidden){setMenu(false);return true}
  if(!studioPick&&!document.body.dataset.drawer&&view().focus){setFocus(false);return true}
  return false;
 };
 function optionsFor(items,current){
  return Object.entries(items).map(([value,label])=>`<option value="${value}" ${current===value?'selected':''}>${label}</option>`).join('');
 }
 function renderToolbar(){
  const original=$('.studio-toolbar');
  if(!original)return;
  const {span,size,focus}=view(),day=span==='day',base=studioPeriod==='base';
  const filter=studioTeacherFocus();
  const dates=base?(day?days[(baseDay+1)%7]:'Основа'):date.slice(8)+'.'+date.slice(5,7);
  const range=day?'':studioDates[0].slice(8)+'.'+studioDates[0].slice(5,7)+' – '+studioDates.at(-1).slice(8)+'.'+studioDates.at(-1).slice(5,7);
  // The desktop renderer can reuse the existing toolbar across edits.
  placeHistory(false);
  $('#phone-tools')?.remove();
  $('#phone-selection')?.remove();
  original.insertAdjacentHTML('beforebegin',`<div id="phone-tools" class="phone-tools no-print">
   <button id="phone-panels"></button>
   <div class="phone-date">
    <button id="phone-prev" aria-label="Предыдущ${day?'ий день':'ая неделя'}" ${base&&(!day||!baseDay)?'disabled':''}>‹</button>
    ${base?day?'<select id="phone-base-day" aria-label="День недели">'+optionsFor(SM.workDays(db).map(d=>days[d]),String(baseDay))+'</select>':'<span>Основа</span>':
     `<label class="phone-calendar"><span>${h(dates)}</span><input id="phone-date" aria-label="Дата расписания" type="date" value="${h(date)}"></label>`}
    <button id="phone-next" aria-label="Следующ${day?'ий день':'ая неделя'}" ${base&&(!day||baseDay===SM.weekLength(db)-1)?'disabled':''}>›</button>
   </div>
   <select id="phone-axis" aria-label="Строки расписания">${optionsFor(axes,studioAxis)}</select>
   <button id="phone-span" aria-label="${day?'Показать неделю':'Показать день'}">${day?'День':'Неделя'}</button>
   <select id="phone-size" aria-label="Масштаб расписания">${optionsFor(scales,size)}</select>
   <button id="phone-more" aria-label="Настройки расписания" aria-expanded="false">⋯</button>
   <div class="phone-options" id="phone-options" hidden>
    <button id="phone-find">Найти строку</button>
    <button id="phone-focus"></button>
    <select id="phone-period" aria-label="Период">${optionsFor({base:'Основное расписание',weeks:'По неделям'},studioPeriod)}</select>
    ${base?'':'<button data-phone-target="#studio-today">Сегодня</button><button data-phone-target="#studio-copy-day">Копировать день</button>'}
    <button data-phone-target="#class-choice">Выбор классов</button><button data-phone-target="#display-settings">Вид карточки</button>
    ${studioAxis==='teachers'?'<button data-phone-target="#studio-unfixed-teachers">'+(filter?'Показать всех учителей':'Без строгого кабинета')+'</button>':''}
   </div>
   <span class="phone-range">${h(range)}</span>
   <span id="phone-history-result" role="status" aria-atomic="true"></span>
   <button id="phone-print">Печать</button><button id="phone-save-now" class="primary">Сохранить</button>
  </div><div id="phone-selection" class="phone-selection no-print" hidden><span><strong></strong><small></small></span><button id="phone-edit-picked">Изменить</button><button id="phone-park">Резерв</button><button id="phone-cancel-pick">Отмена</button></div>`);
  $('#phone-prev').onclick=()=>moveDate(-1);
  $('#phone-next').onclick=()=>moveDate(1);
  if(!base)$('#phone-date').onchange=e=>{studioCancel();date=e.target.value||date;render()};
  if($('#phone-base-day'))$('#phone-base-day').onchange=e=>{studioCancel();baseDay=Number(e.target.value);render()};
  $('#phone-axis').onchange=e=>original.querySelector('[data-studio-axis="'+e.target.value+'"]').click();
  $('#phone-period').onchange=e=>original.querySelector('[data-period="'+e.target.value+'"]').click();
  $('#phone-span').onclick=()=>{studioCancel();view().span=day?'week':'day';render()};
  $('#phone-size').onchange=e=>changeScale(e.target.value);
  $('#phone-cancel-pick').onclick=()=>studioCancel();
  $('#phone-cancel-pick').setAttribute('aria-label','Снять выделение урока');
  $('#phone-edit-picked').onclick=()=>{
   const picked=$('.studio-matrix .picked');
   if(picked)openCellMenu(picked);
  };
  $('#phone-park').onclick=()=>$('#mobile-reserve').click();
  $('#phone-more').onclick=()=>setMenu($('#phone-options').hidden);
  $('#phone-panels').onclick=$('#phone-focus').onclick=()=>{setMenu(false);setFocus(!view().focus)};
  $('#phone-find').onclick=()=>{setMenu(false);findRow()};
  $('#studio-print').onclick=()=>showPrint({date:studioPrintDate(),base,view:studioAxis==='teachers'?'teachers':'classes'});
  $('#phone-print').onclick=()=>$('#studio-print').click();
  $('#phone-save-now').onclick=()=>$('#save-file').click();
  $$('[data-phone-target]').forEach(button=>button.onclick=()=>{
   setMenu(false);
   original.querySelector(button.dataset.phoneTarget)?.click();
  });
  labelHistory();
  setFocus(focus);
  updateSelection();
 }
 function openCellMenu(node){
  const rect=node.getBoundingClientRect();
  node.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,
   clientX:rect.left+rect.width/2,clientY:rect.top+rect.height/2}));
 }
 // WebView may omit contextmenu for non-selectable text. Handle a stationary
 // finger once, and swallow the compatibility click after a long press.
 let press=null,consumed=false,exactTap=null;
 function release(){
  if(press)clearTimeout(press.timer);
  press=null;
 }
 document.addEventListener('pointerdown',event=>{
  release();
  consumed=false;
  exactTap=null;
  if(event.pointerType!=='touch'||!event.isPrimary)return;
  // WebView's touch adjustment can snap a small cell to a neighbouring
  // control. Use the original coordinates for a stationary tap only.
  const hit=document.elementFromPoint(event.clientX,event.clientY);
  const cell=hit?.closest('.studio-matrix td[data-entity]');
  if(!cell)return;
  const node=hit.closest('[data-lesson]')||cell;
  press={x:event.clientX,y:event.clientY,hit:hit.closest('[data-room-chip]')||node,timer:setTimeout(()=>{
   release();
   if(node.isConnected&&!document.hidden&&!projectBusy&&!$('#dialog').open){
    consumed=true;
    openCellMenu(node);
   }
  },490)};
 },true);
 document.addEventListener('pointermove',event=>{
  if(press&&Math.hypot(event.clientX-press.x,event.clientY-press.y)>9)release();
 },true);
 document.addEventListener('pointerup',event=>{
  if(press&&event.pointerType==='touch'&&Math.hypot(event.clientX-press.x,event.clientY-press.y)<=9){
   exactTap={...press,at:performance.now()};
  }
  release();
 },true);
 for(const type of ['pointercancel','visibilitychange'])document.addEventListener(type,()=>{release();exactTap=null},true);
 document.addEventListener('contextmenu',event=>{
  if(!event.isTrusted||!event.target.closest('.studio-matrix'))return;
  if(consumed){event.preventDefault();event.stopPropagation()}
  else if(press){release();consumed=true}
 },true);
 document.addEventListener('click',event=>{
  const tap=exactTap;
  exactTap=null;
  if(consumed&&event.isTrusted&&event.detail>0){
   consumed=false;event.preventDefault();event.stopPropagation();
  }else if(tap&&event.isTrusted&&event.detail>0&&performance.now()-tap.at<600&&
    tap.hit.isConnected&&!projectBusy&&!$('#dialog').open&&
    tap.hit!==event.target.closest('[data-room-chip],[data-lesson],td[data-entity]')){
   event.preventDefault();event.stopPropagation();
   tap.hit.dispatchEvent(new MouseEvent('click',{bubbles:true,cancelable:true,clientX:tap.x,clientY:tap.y}));
  }
 },true);
 function bindMatrix(matrix){
  matrix.phoneLanes=rowWeights(matrix);
  // A compact teacher cell prioritises the class, a class cell the subject.
  // Keep the full accessible name, split lessons and the native room button.
  const data=new Map(studioRows.map(row=>[row.id,row]));
  const prefs=studioView();
  for(const label of matrix.querySelectorAll('.studio-card-text:not([data-compact])')){
   const card=label.parentElement,lesson=data.get(card.dataset.lesson);
   if(!lesson)continue;
   const parts=label.textContent.split(' · ');
   const name=lookup('classes',lesson.classId)?.name;
   const index=['teachers','rooms'].includes(studioAxis)&&prefs.className?parts.indexOf(name):-1;
   const primary=parts.splice(Math.max(0,index),1)[0];
   label.dataset.compact=primary;
   const chip=card.querySelector('[data-room-chip]');
   if(chip){
    chip.setAttribute('role','button');
    chip.setAttribute('aria-label','Изменить кабинет '+chip.textContent+' · '+primary+' · '+lesson.slot+'-й урок');
    card.style.setProperty('--room-em',studioTextMeasure(chip.textContent));
    card.classList.add('phone-with-room');
   }
   label.dataset.secondary=parts.join(' · ');
   card.style.setProperty('--compact-em',studioTextMeasure(primary));
  }
  if(matrix.dataset.phoneBound)return;
  matrix.dataset.phoneBound='true';
  // A short tap on the day header opens that exact day, including in the base schedule.
  const heads=[...matrix.tHead.rows[0].cells].slice(1);
  if(heads.length>1)heads.forEach((th,i)=>{
   const button=document.createElement('button');
   button.textContent=th.textContent;
   button.setAttribute('aria-label','Открыть день '+th.textContent);
   th.replaceChildren(button);
   button.onclick=()=>{
    studioCancel();
    if(studioPeriod==='base')baseDay=i;else date=studioDates[i];
    view().span='day';render();
   };
  });
  matrix.addEventListener('click',event=>{
   const head=event.target.closest('[data-row-head]');
   if(head){revealRow(head);return}
   const td=event.target.closest('td[data-entity]');
   if(!td)return;
   const cards=[...td.querySelectorAll('[data-lesson]')];
   // In a narrow cell let the user choose the intended parallel group
   // without changing the destination semantics of an existing selection.
   if(!studioPick&&cards.length>1&&view().size!=='detail'){
    event.preventDefault();event.stopPropagation();
    dialog('Выберите урок',cards.map((card,i)=>{
     const chip=card.querySelector('[data-room-chip]');
     return `<div class="phone-part"><button class="phone-lesson" data-part="${i}">${h(card.title)}</button>${chip?`<button data-part-room="${i}">Каб. ${h(chip.textContent)}</button>`:''}</div>`;
    }).join(''));
    $$('.phone-lesson').forEach(b=>b.onclick=()=>{
     $('#dialog').close();
     studioTake(cards[+b.dataset.part].dataset.lesson);
    });
    $$('[data-part-room]').forEach(b=>b.onclick=event=>{
     const card=cards[+b.dataset.partRoom];
     studioPointer=studioPoint(event);
     $('#dialog').close();
     // Replaying a card click would enter this cell's chooser again.
     studioRoomMenu(card,card.dataset.lesson);
    });
   }else if(studioPick&&event.target.closest('[data-room-chip]')&&event.target.closest('[data-lesson]').dataset.lesson!==studioPick.id){
    event.preventDefault();event.stopPropagation();
    studioPlace(td,event.target.closest('[data-lesson]').dataset.lesson);
   }
  },true);
 }
 const oldRender=render;
 render=function(){
  oldRender();
  observer.disconnect();
  if(route!=='schedule')return;
  const grid=$('.studio-grid'),matrix=$('.studio-matrix');
  if(!grid||!matrix)return;
  document.body.dataset.phoneSize=view().size;
  document.body.dataset.phoneSpan=view().span;
  bindMatrix(matrix);
  renderToolbar();
  observer.observe(grid);
 };
 landscape.addEventListener('change',()=>{if(route==='schedule'){studioCancel();render()}});
 wide.addEventListener('change',()=>{if(route==='schedule')placeHistory(view().focus&&wide.matches,!!studioPick)});
 document.addEventListener('pointerdown',event=>{
  const menu=$('#phone-options');
  if(menu&&!menu.hidden&&!menu.contains(event.target)&&!$('#phone-more').contains(event.target))setMenu(false);
 });
})();
