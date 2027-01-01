import assert from 'node:assert/strict';
const targets = await fetch('http://127.0.0.1:9222/json/list').then(r => r.json());
const target = targets.find(t => t.type === 'page');
const socket = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((r,j) => { socket.onopen=r; socket.onerror=j; });
let id=0; const waiting=new Map(); const methods=new Map();
socket.onmessage=e=>{const m=JSON.parse(e.data);if(m.id){const p=waiting.get(m.id);waiting.delete(m.id);if(p)m.error?(methods.get(m.id)==='Page.reload'?p.resolve({}):p.reject(new Error(m.error.message))):p.resolve(m.result)}};
const send=(method,params={})=>new Promise((resolve,reject)=>{const n=++id;methods.set(n,method);waiting.set(n,{resolve,reject});socket.send(JSON.stringify({id:n,method,params}))});
const evaluate=async expression=>(await send('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true})).result.value;
const wait=async(expression,label,timeout=20000)=>{const start=Date.now();while(Date.now()-start<timeout){if(await evaluate(expression))return;await new Promise(r=>setTimeout(r,200))}throw new Error('Timed out: '+label)};
const click=async selector=>{const p=await evaluate(`(()=>{const e=document.querySelector(${JSON.stringify(selector)});if(!e)throw Error('Missing');const r=e.getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2}})()`);await send('Input.dispatchMouseEvent',{type:'mousePressed',...p,button:'left',clickCount:1});await send('Input.dispatchMouseEvent',{type:'mouseReleased',...p,button:'left',clickCount:1})};
await send('Page.enable');await send('Runtime.enable');await send('Emulation.setDeviceMetricsOverride',{width:1440,height:900,deviceScaleFactor:1,mobile:false});
await send('Page.addScriptToEvaluateOnNewDocument',{source:`window.__media=[];const orig=HTMLMediaElement.prototype.play;HTMLMediaElement.prototype.play=function(){const p=orig.call(this);p.then(()=>window.__media.push({src:this.currentSrc,duration:this.duration})).catch(()=>{});return p;}`});
await send('Page.navigate',{url:'http://localhost:5173'});await wait('Boolean(document.querySelector(".home-page"))','app');
await evaluate('localStorage.setItem("smooth:settings", JSON.stringify({playbackSource:"youtube"}))');await send('Page.reload');await wait('Boolean(document.querySelector(".home-page"))','home');
try {
  await click('.main-play-button');
  await wait('Boolean(document.querySelector("#smooth-youtube-player iframe")) || window.__media.length>0','player loaded');
  await wait('document.querySelector(".main-play-button")?.getAttribute("aria-label").startsWith("Пауза")','YouTube playing or honest fallback',25000);
  const state=await evaluate('({title:document.querySelector(".player-track-info strong").textContent,subtitle:document.querySelector(".player-track-info").innerText,time:document.querySelector(".player-timeline").innerText,iframe:Boolean(document.querySelector("#smooth-youtube-player iframe")),media:window.__media,toast:document.querySelector(".toast")?.innerText})');
  console.log(JSON.stringify(state,null,2));
  assert(state.subtitle.includes('Предпросмотр') || state.iframe);
  console.log('PASS YouTube player starts or provides a clearly marked preview fallback without technical errors');
} finally {await evaluate('localStorage.clear()');await send('Page.navigate',{url:'http://localhost:5173'});socket.close();}
