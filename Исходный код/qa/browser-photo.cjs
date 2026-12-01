/* Real Chromium extension, local handoff and isolated fixtures for both web clients. */
const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const http=require('node:http');
const os=require('node:os');
const path=require('node:path');
const {once}=require('node:events');
const {spawn}=require('node:child_process');
const {setTimeout:delay}=require('node:timers/promises');
const {createHmac,randomBytes}=require('node:crypto');

const markup=(type,title)=>`<!doctype html><meta charset="utf-8">
<aside class="chat-list" style="background:#ddd;width:260px;position:absolute;height:100%;left:0;top:0"><button id="school">Чат школы</button></aside>
<header style="position:absolute;top:0;left:265px;right:0;height:58px"><span>${title}</span></header>
<div style="position:absolute;bottom:25px;left:280px;right:20px"><div role="textbox" contenteditable="true" style="border:1px solid;height:36px"></div>
${type==='max'?'<input type="file" accept="image/jpeg,image/png,video/mp4" hidden>':''}
<button id="send">Отправить</button></div>
<script>
 window.sent=0;
 document.getElementById('school').onclick=()=>document.querySelector('header span').textContent='Чат школы';
 window.otherSent=0;
 document.getElementById('send').onclick=()=>window.otherSent++;
 function preview(photo) {
  if(!photo)return;
  window.received={name:photo.name,mime:photo.type,size:photo.size};
  const section=document.createElement('section');
  section.setAttribute('role','dialog');
  const image=document.createElement('img');
  image.width=100;image.height=100;
  image.src=URL.createObjectURL(window.previewOther ? new Blob([window.otherImage],{type:'image/jpeg'}) : photo);
  section.append(image);
  const send=document.createElement('button');
  send.textContent=window.previewNoSend?'Закрыть':'Отправить';
  send.onclick=()=>{window.sent++;section.remove()};
  section.append(send);
  if(window.changeChat)document.querySelector('header span').textContent='Другой чат';
  document.body.append(section);
 }
 const input=document.querySelector('input[type=file]');
 if(input)input.addEventListener('change',()=>preview(input.files[0]));
 document.addEventListener('paste',event=>preview(event.clipboardData.files[0]));
</script>`;
const destination={
 max:{url:'https://web.max.ru/',title:'Чат школы'},
 telegram:{url:'https://web.telegram.org/k/#-100837',title:'Расписание'},
};
const name='Расписание Классы 2026-11-17.jpg';
const isYandex=process.env.PARALLEL_TEST_BROWSER==='yandex';

async function launchYandex(dir,extension){
 const app=spawn(process.env.CHROMIUM_PATH,[
  '--no-first-run','--no-default-browser-check','--remote-debugging-pipe',
  '--enable-unsafe-extension-debugging','--user-data-dir='+dir,'about:blank',
 ],{stdio:['ignore','ignore','ignore','pipe','pipe']});
 const exited=once(app,'exit');
 const pending=new Map();
 const fixtures=new Map();
 let id=0,partial='';
 const disconnected=error=>{
  for(const call of pending.values())call.finish(error);
 };
 exited.then(([code])=>disconnected(Error('Yandex Browser exited: '+code)),disconnected);
 app.stdio[3].on('error',disconnected);
 function send(method,params,sessionId){
  return new Promise((resolve,reject)=>{
   const requestId=++id;
   const finish=(error,result)=>{
    clearTimeout(timer);pending.delete(requestId);
    if(error)reject(error);else resolve(result);
   };
   const timer=setTimeout(()=>finish(Error('Yandex DevTools timed out: '+method)),10000);
   pending.set(requestId,{finish});
   app.stdio[3].write(JSON.stringify({id:requestId,method,params,sessionId})+'\0');
  });
 }
 app.stdio[4].setEncoding('utf8').on('data',chunk=>{
  partial+=chunk;
  const lines=partial.split('\0');
  partial=lines.pop();
  for(const line of lines){
   if(!line)continue;
   const message=JSON.parse(line);
   if(message.id){
    pending.get(message.id)?.finish(message.error?Error(message.error.message):null,message.result);
   }else if(message.method==='Fetch.requestPaused'){
    const body=fixtures.get(message.sessionId);
    send('Fetch.fulfillRequest',{
     requestId:message.params.requestId,responseCode:200,responseHeaders:[{name:'Content-Type',value:'text/html; charset=utf-8'}],body
    },message.sessionId).catch(disconnected);
   }
  }
 });
 async function close(){
  if(app.exitCode!==null||app.signalCode!==null)return;
  app.stdio[3].write(JSON.stringify({id:++id,method:'Browser.close'})+'\0');
  await Promise.race([exited.catch(()=>{}),delay(3000)]);
  if(app.exitCode===null&&app.signalCode===null){
   app.kill();
   await Promise.race([exited.catch(()=>{}),delay(3000)]);
  }
  app.stdio[3].destroy();app.stdio[4].destroy();
 }
 try {
  const version=await send('Browser.getVersion');
  assert.match(version.userAgent,/YaBrowser\//);
  const installed=await send('Extensions.loadUnpacked',{path:extension});
  assert.match(installed.id,/^[a-p]{32}$/);
  console.log('Loaded unpacked extension in the isolated Yandex profile');
  return {
   close,
   async page(url,html){
    const {targetId}=await send('Target.createTarget',{url:'about:blank'});
    const {sessionId}=await send('Target.attachToTarget',{targetId,flatten:true});
    if(html){
     fixtures.set(sessionId,Buffer.from(html).toString('base64'));
     await send('Fetch.enable',{patterns:[{urlPattern:'https://web.max.ru/*'}]},sessionId);
     await send('Emulation.setDeviceMetricsOverride',{width:1280,height:720,deviceScaleFactor:1,mobile:false},sessionId);
    }
    const nav=await send('Page.navigate',{url},sessionId);
    assert.equal(nav.errorText,undefined);
    return {
     async evaluate(expression){
      const result=await send('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true},sessionId);
      if(result.exceptionDetails)throw Error(result.exceptionDetails.exception?.description||result.exceptionDetails.text);
      return result.result.value;
     },
     async close(){
      fixtures.delete(sessionId);
      await send('Target.closeTarget',{targetId});
     }
    };
   }
  };
 } catch(error) {
  await close();
  throw error;
 }
}

function makeJPEG(){
 const canvas=document.createElement('canvas');canvas.width=100;canvas.height=100;
 const paint=canvas.getContext('2d');paint.fillStyle='#397291';paint.fillRect(0,0,100,100);
 return canvas.toDataURL('image/jpeg').split(',')[1];
}

(async()=>{
 const profile=await fs.mkdtemp(path.join(os.tmpdir(),'parallel-chat-qa-'));
 const ext=path.join(profile,'extension');
 await fs.cp(path.join(__dirname,'..','browser-extension'),ext,{recursive:true});
 const pairingKey=randomBytes(32);
 await fs.writeFile(path.join(ext,'pairing.json'),JSON.stringify(pairingKey.toString('hex')));
 let browser,closeBrowser;
 const jobs=new Map();
 const server=http.createServer((req,res)=>{
  const [,ticket,action]=/^\/parallel-photo\/v[12]\/([a-f0-9]{48})(?:\/(\w+))?$/.exec(req.url)||[];
  const job=jobs.get(ticket);
  if(!job){res.writeHead(404).end();return}
  if(!action){res.setHeader('Content-Type','text/html; charset=utf-8');res.end('<p id="status"></p>');return}
  if(req.headers['x-parallel-photo']!=='1'){res.writeHead(404).end();return}
  if(action==='job'){res.setHeader('Content-Type','application/json');res.end(JSON.stringify(job.draft));return}
  if(action==='result'){
   assert.equal(req.headers.origin,'http://127.0.0.1:'+server.address().port);
   req.setEncoding('utf8');
   let body='';
   req.on('data',chunk=>body+=chunk);
   req.on('end',()=>{res.writeHead(204).end();job.resolve(JSON.parse(body).status)});
   return;
  }
  res.writeHead(404).end();
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 try {
  const browserProfile=path.join(profile,'browser');
  let data,readyYandex,openHandoff;
  if(isYandex){
   const session=await launchYandex(browserProfile,ext);
   closeBrowser=session.close;
   readyYandex=await session.page(destination.max.url,markup('max','Чат школы'));
   for(let attempt=0;attempt<30&&!await readyYandex.evaluate("!!document.querySelector('#school')");attempt++)await delay(100);
   assert.equal(await readyYandex.evaluate('location.href'),destination.max.url);
   assert.equal(await readyYandex.evaluate("!!document.querySelector('#school')"),true);
   data=await readyYandex.evaluate('('+makeJPEG.toString()+')()');
   openHandoff=async url=>{
    const page=await session.page(url);
    return {close:()=>page.close(),status:()=>page.evaluate("document.querySelector('#status')?.textContent||''")};
   };
  }else{
   browser=await chromium.launchPersistentContext(browserProfile,{channel:'chromium',executablePath:process.env.CHROMIUM_PATH||undefined,
    args:['--no-sandbox','--disable-extensions-except='+ext,'--load-extension='+ext],
    ignoreDefaultArgs:['--disable-extensions','--disable-component-extensions-with-background-pages'],
    viewport:{width:1280,height:720}
   });
   closeBrowser=()=>browser.close();
   const imagePage=await browser.newPage();
   data=await imagePage.evaluate(makeJPEG);
   await imagePage.close();
   await browser.route('https://web.max.ru/**',route=>route.fulfill({contentType:'text/html',body:markup('max','Чат школы')}));
   await browser.route('https://web.telegram.org/**',route=>route.fulfill({contentType:'text/html',body:markup('telegram','Расписание')}));
   openHandoff=async url=>{
    const page=await browser.newPage();
    await page.goto(url);
    return {close:()=>page.close(),status:()=>page.locator('#status').textContent()};
   };
  }
  async function issue(service,overrides={},validSignature=true){
   const ticket=randomBytes(24).toString('hex');
   const draft={service,...destination[service],name,data,...overrides};
   const url='http://127.0.0.1:'+server.address().port+'/parallel-photo/'+(draft.send?'v2':'v1')+'/'+ticket;
   if(draft.send){
    draft.expires=Date.now()+35000;
    const fields=[url,service,draft.url,draft.title,draft.name,draft.expires,draft.data];
    draft.signature=createHmac('sha256',validSignature?pairingKey:randomBytes(32)).update(fields.join('\n')).digest('hex');
   }
   const result=new Promise(resolve=>jobs.set(ticket,{draft,resolve}));
   const handoff=await openHandoff(url);
   let timer;
   try {
    return await Promise.race([result,new Promise((_,reject)=>{timer=setTimeout(async()=>{
     const status=await handoff.status().catch(error=>error.message);
     reject(Error('No browser response: '+status));
    },18000)})]);
   } finally {clearTimeout(timer);jobs.delete(ticket);await handoff.close()}
  }
  if(readyYandex){
   console.log('Opened isolated MAX fixture in Yandex Browser');
   assert.equal(await issue('max',{send:true},false),'not-paired');
   assert.equal(await issue('max',{send:true,title:'Другой чат'}),'wrong-chat');
   assert.equal(await readyYandex.evaluate('window.sent'),0);
   await readyYandex.evaluate("document.querySelector('header').remove();document.querySelector('#school').setAttribute('aria-selected','true')");
   assert.equal(await issue('max',{send:true}),'send-clicked');
   assert.deepEqual(await readyYandex.evaluate('({sent:window.sent,other:window.otherSent})'),{sent:1,other:0});
   console.log('Yandex Browser: selected MAX chat received exactly one Send click');
   return;
  }
  const size=Buffer.from(data,'base64').length;
  const max=await browser.newPage();
  await max.goto(destination.max.url);
  assert.equal(await issue('max',{title:'Другой чат'}),'wrong-chat');
  assert.equal(await max.evaluate(()=>window.received),undefined);
  const another=await browser.newPage();
  await another.goto(destination.max.url);
  assert.equal(await issue('max'),'ambiguous');
  await another.close();
  assert.equal(await issue('max'),'attached');
  assert.deepEqual(await max.evaluate(()=>window.received),{name,mime:'image/jpeg',size});
  assert.equal(await max.evaluate(()=>window.sent),0);
  assert.equal(await issue('max'),'busy');
  await max.reload();
  await max.locator('header span').evaluate(el=>el.textContent='Другой открытый чат');
  assert.equal(await issue('max'),'attached');
  assert.equal(await max.locator('header span').textContent(),'Чат школы');
  await max.reload();
  assert.equal(await issue('max',{send:true},false),'not-paired');
  assert.equal(await issue('max',{send:true,title:'Другой чат'}),'wrong-chat');
  assert.equal(await max.evaluate(()=>window.received),undefined);
  assert.equal(await issue('max',{send:true}),'send-clicked');
  assert.deepEqual(await max.evaluate(()=>({sent:window.sent,other:window.otherSent})),{sent:1,other:0});
  for(const mode of ['previewNoSend','previewOther','changeChat']){
   await max.reload();
   await max.evaluate(mode=>{
    window[mode]=true;
    const canvas=document.createElement('canvas');canvas.width=80;canvas.height=80;
    window.otherImage=Uint8Array.from(atob(canvas.toDataURL('image/jpeg').split(',')[1]),c=>c.charCodeAt(0));
   },mode);
   assert.equal(await issue('max',{send:true}),'draft-only',mode);
   assert.deepEqual(await max.evaluate(()=>({sent:window.sent,other:window.otherSent})),{sent:0,other:0});
  }
  await max.reload();
  await max.evaluate(()=>{
   document.querySelector('header').remove();
   document.querySelector('#school').setAttribute('aria-selected','true');
  });
  assert.equal(await issue('max',{send:true}),'send-clicked');
  assert.equal(await max.evaluate(()=>window.sent),1);
  await max.reload();
  await max.evaluate(()=>{
   document.querySelector('header').remove();
   const row=document.querySelector('#school');
   row.setAttribute('aria-selected','true');
   row.after(row.cloneNode(true));
  });
  assert.equal(await issue('max',{send:true}),'ambiguous');
  assert.equal(await max.evaluate(()=>window.sent),0);
  await max.close();
  const telegramResult=await issue('telegram');
  if(telegramResult!=='attached'){
   console.error('Telegram fixture tabs:',await Promise.all(browser.pages().map(page=>page.evaluate(()=>({
    url:location.href,title:document.title,focus:document.hasFocus(),header:document.querySelector('header')?.textContent,
    body:document.body?.textContent.trim().slice(0,100)
   })).catch(()=>({url:page.url()})))));
  }
  assert.equal(telegramResult,'attached');
  const telegram=browser.pages().find(page=>page.url()===destination.telegram.url);
  assert(telegram);
  assert.deepEqual(await telegram.evaluate(()=>window.received),{name,mime:'image/jpeg',size});
  assert.equal(await telegram.evaluate(()=>window.sent),0);
  assert.equal(await issue('telegram',{url:'https://t.me/School'}),'failed');
  console.log('Chromium: MAX signed single-click send, selected chat matching, ambiguity checks and Telegram photo paste');
 } finally {
  await closeBrowser?.();
  await new Promise(resolve=>server.close(resolve));
  try {
   await fs.rm(profile,{recursive:true,force:true,maxRetries:6,retryDelay:350});
  } catch(error) {
   if(!isYandex||!['EBUSY','EPERM'].includes(error.code))throw error;
   console.warn('Windows still holds the temporary Yandex profile; the runner will clean it up.');
  }
 }
})().catch(e=>{console.error(e);process.exitCode=1});
