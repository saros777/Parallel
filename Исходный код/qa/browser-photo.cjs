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
  '--no-first-run','--no-default-browser-check','--remote-debugging-pipe','--remote-debugging-port=0',
  '--enable-unsafe-extension-debugging','--user-data-dir='+dir,'about:blank',
 ],{stdio:['ignore','ignore','ignore','pipe','pipe']});
 const exited=once(app,'exit');
 async function close(){
  if(app.exitCode!==null||app.signalCode!==null)return;
  app.stdio[3].write(JSON.stringify({id:2,method:'Browser.close'})+'\0');
  await Promise.race([exited,delay(8000,undefined,{ref:false})]);
  if(app.exitCode===null&&app.signalCode===null){app.kill();await exited.catch(()=>{})}
 }
 try {
  const installed=await new Promise((resolve,reject)=>{
   const timer=setTimeout(()=>reject(Error('Yandex Browser did not respond to extension installation')),12000);
   const done=(fn,value)=>{clearTimeout(timer);fn(value)};
   exited.then(([code])=>done(reject,Error('Yandex Browser closed during extension installation: '+code)),error=>done(reject,error));
   let partial='';
   app.stdio[4].setEncoding('utf8').on('data',chunk=>{
    partial+=chunk;
    const messages=partial.split('\0');
    partial=messages.pop();
    for(const line of messages){
     if(!line)continue;
     const message=JSON.parse(line);
     if(message.id!==1)continue;
     if(message.error)done(reject,Error(message.error.message));
     else done(resolve,message.result?.id);
    }
   });
   app.stdio[3].on('error',error=>done(reject,error));
   app.stdio[3].write(JSON.stringify({id:1,method:'Extensions.loadUnpacked',params:{path:extension}})+'\0');
  });
  assert.match(installed,/^[a-p]{32}$/);
  console.log('Loaded unpacked extension in the isolated Yandex profile');
  let port='';
  for(let retry=0;!port&&retry<20;retry++){
   port=(await fs.readFile(path.join(dir,'DevToolsActivePort'),'utf8').catch(()=>'' )).split(/\s+/)[0];
   if(!port)await delay(200);
  }
  assert.match(port,/^\d+$/);
  const connection=await chromium.connectOverCDP('http://127.0.0.1:'+port,{timeout:10000});
  return {context:connection.contexts()[0],close};
 } catch(error) {
  await close();
  throw error;
 }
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
  if(isYandex){
   const session=await launchYandex(browserProfile,ext);
   browser=session.context;
   closeBrowser=session.close;
  }else{
   browser=await chromium.launchPersistentContext(browserProfile,{channel:'chromium',executablePath:process.env.CHROMIUM_PATH||undefined,
    args:['--no-sandbox','--disable-extensions-except='+ext,'--load-extension='+ext],
    ignoreDefaultArgs:['--disable-extensions','--disable-component-extensions-with-background-pages'],
    viewport:{width:1280,height:720}
   });
   closeBrowser=()=>browser.close();
  }
  const imagePage=await browser.newPage();
  if(isYandex)assert.match(await imagePage.evaluate(()=>navigator.userAgent),/YaBrowser\//);
  const data=await imagePage.evaluate(()=>{
   const canvas=document.createElement('canvas');canvas.width=canvas.height=100;
   const paint=canvas.getContext('2d');paint.fillStyle='#397291';paint.fillRect(0,0,100,100);
   return canvas.toDataURL('image/jpeg').split(',')[1];
  });
  await imagePage.close();
  const size=Buffer.from(data,'base64').length;
  await browser.route('https://web.max.ru/**',route=>route.fulfill({contentType:'text/html',body:markup('max','Чат школы')}));
  await browser.route('https://web.telegram.org/**',route=>route.fulfill({contentType:'text/html',body:markup('telegram','Расписание')}));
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
   const handoff=await browser.newPage();
   await handoff.goto(url);
   let timer;
   try {
    return await Promise.race([result,new Promise((_,reject)=>{timer=setTimeout(async()=>{
     reject(Error('No browser response: '+(await handoff.locator('#status').textContent()).trim()+
      ' | active workers: '+browser.serviceWorkers().map(worker=>worker.url()).join(', ')));
    },18000)})]);
   } finally {clearTimeout(timer);jobs.delete(ticket);await handoff.close()}
  }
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
  console.log((isYandex?'Yandex Browser':'Chromium')+': MAX signed single-click send, selected chat matching, ambiguity checks and Telegram photo paste');
 } finally {
  await closeBrowser?.();
  await new Promise(resolve=>server.close(resolve));
  await fs.rm(profile,{recursive:true,force:true});
 }
})().catch(e=>{console.error(e);process.exitCode=1});
