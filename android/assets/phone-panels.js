/* Keep the same navigation, directory bindings and export actions at phone widths. */
(()=>{
 const icons={
  schedule:'M3 5h18v16H3z M7 3v4m10-4v4M3 10h18M9 10v11m6-11v11M3 15h18',
  absences:'M3 7h17m-5-5 5 5-5 5M21 17H4m5-5-5 5 5 5',
  conflicts:'M9 5H4v16h16V5h-5M9 3h6v4H9zM8 14l3 3 5-6',
  directory:'M12 6Q8 3 2 5v15q6-2 10 1 4-3 10-1V5q-6-2-10 1v15',
  history:'M4 5v6h5M4 11a8.5 8.5 0 1 1 1 6M12 7v6l4 2',
  data:'M2 6a2 2 0 0 1 2-2h5l3 3h8a2 2 0 0 1 2 2v10H2z M2 11h20'
 };
 const before=render;
 render=function(){
  before();
  document.body.dataset.phoneRoute=route;
  for(const button of $$('#navigation [data-route]')){
   const key=button.dataset.route;
   if(!icons[key])continue;
   const title=titles[key][0];
   button.setAttribute('aria-label',title);
   if(key===route)button.setAttribute('aria-current','page');
   button.innerHTML=`<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="${icons[key]}"/></svg>${h(key==='directory'?'Справочники':title)}`;
  }
 };
 const directory=renderDirectory;
 renderDirectory=function(){
  directory();
  // The shared table may rebuild itself on every keystroke.
  for(const table of $$('.directory-editor-table,.teacher-course-table')){
   const labels=[...table.tHead.rows[0].cells].map(th=>th.textContent);
   for(const row of table.tBodies[0].rows){
    if(row.cells.length===1)continue;
    for(const cell of row.cells)cell.dataset.label=labels[cell.cellIndex];
    row.lastElementChild.classList.add('phone-row-actions');
   }
  }
 };

 window.parallelPhonePrint=modal=>{
  const header=modal.querySelector('.dialog-header'),footer=modal.querySelector('.dialog-footer');
  const body=modal.querySelector('.dialog-body'),settingsPanel=$('.print-options');
  const workbench=$('.print-workbench'),status=$('#print-fit-status');
  const action=index=>$('#dialog-action-'+index);
  header.querySelector('h2').textContent='Печать A4';
  header.querySelector('h2').insertAdjacentHTML('afterend',`<div class="phone-print-switch">
   <button id="phone-preview" aria-pressed="true">Лист</button><button id="phone-settings" aria-pressed="false">Настройки</button>
  </div>`);
  const strip=document.createElement('div');
  strip.className='phone-print-strip';
  strip.append($('#print-date').parentElement,$('#print-view').parentElement);
  body.prepend(strip);
  // Keep the actual sheet mounted and measurable even when the settings are open.
  settingsPanel.prepend($('.print-presets'));
  settingsPanel.append(action(0),$('.print-settings-status'));
  body.append(settingsPanel);
  const formats=document.createElement('div');
  formats.id='phone-formats';
  formats.hidden=true;
  formats.append(action(2),action(3),action(4));
  action(5).textContent='Поделиться';
  action(5).setAttribute('aria-label','Поделиться фото');
  action(1).insertAdjacentHTML('afterend','<button id="phone-export" class="primary" aria-expanded="false">Сохранить ▾</button>');
  footer.prepend(status);
  footer.append(formats);
  const menu=open=>{
   formats.hidden=!open;
   $('#phone-export').setAttribute('aria-expanded',String(open));
  };
  const panel=open=>{
   menu(false);
   settingsPanel.hidden=!open;
   workbench.inert=open;
   workbench.style.visibility=open?'hidden':'';
   $('#phone-preview').setAttribute('aria-pressed',String(!open));
   $('#phone-settings').setAttribute('aria-pressed',String(open));
  };
  panel(false);
  $('#phone-preview').onclick=()=>panel(false);
  $('#phone-settings').onclick=()=>panel(true);
  $('#phone-export').onclick=()=>menu(formats.hidden);
  modal.addEventListener('click',outside,true);
  function outside(event){
   if(!formats.hidden&&event.target.id!=='phone-export')menu(false);
  }
  function back(event){
   if($('#close-dialog').disabled)return;
   if(!formats.hidden){event.preventDefault();menu(false)}
   else if(!settingsPanel.hidden){event.preventDefault();panel(false)}
  }
  modal.addEventListener('cancel',back);
  modal.addEventListener('close',()=>{
   modal.removeEventListener('click',outside,true);
   modal.removeEventListener('cancel',back);
  },{once:true});
 };
})();
