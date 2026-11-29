/* Prepare a JPEG for attachment in the authenticated MAX Web browser. */
(()=>{
 const maxHome='https://web.max.ru/';
 const chatKey='parallel.maxChatURL';
 function chatURL(value){
  value=value.trim();
  if(!value)return '';
  let url;
  try{url=new URL(value)}catch{}
  if(!url||url.origin!=='https://web.max.ru'||url.username||url.password||value.length>4096){
   throw Error('Укажите адрес из MAX Web, начинающийся с https://web.max.ru/.');
  }
  return url.href;
 }
 window.parallelMaxChatURL=()=>{
  try{return chatURL(window.localStorage.getItem(chatKey)||'')}catch{return ''}
 };
 window.parallelShareScheduleJPEG=async function({name,blob,chatUrl=''}){
  const chat=chatURL(chatUrl);
  const destination=chat||maxHome;
  if(window.DESKTOP?.native){
   const bridge=window.go?.main?.DesktopBridge,runtime=window.runtime;
   if(!bridge?.SaveExportFile||!runtime?.BrowserOpenURL)throw Error('Подготовка вложения для MAX Web недоступна.');
   const bytes=window.ParallelWire.toBase64(new Uint8Array(await blob.arrayBuffer()));
   const directory=window.localStorage?.getItem('parallel.exportDirectory')||'';
   const path=await bridge.SaveExportFile(name,bytes,directory);
   if(!path)return false;
   saveChat(chat);
   let copied=false;
   try{copied=await runtime.ClipboardSetText?.(path)===true}catch{}
   runtime.BrowserOpenURL(destination);
   return copied?'JPEG сохранён. В MAX выберите скрепку и вставьте путь к файлу через Ctrl+V в окно выбора файла.'
    :'JPEG сохранён. Прикрепите файл через скрепку в MAX. '+path;
  }
  if(await download(name,blob,'image/jpeg')===false)return false;
  saveChat(chat);
  // Opening a tab can be blocked when browser downloads require an async render.
  const tab=window.open('about:blank','_blank');
  if(tab){tab.opener=null;tab.location.replace(destination)}
  return tab?'JPEG скачан. Прикрепите скачанный файл через скрепку в MAX.'
   :'JPEG скачан. Откройте MAX Web и прикрепите скачанный файл.';
 };
 function saveChat(chat){
  try{if(chat)window.localStorage.setItem(chatKey,chat);else window.localStorage.removeItem(chatKey)}catch{}
 }
})();
