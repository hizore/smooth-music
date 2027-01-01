import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';

const apiPort = process.env.SMOOTH_TEST_API_PORT || '3002';
const targets = await fetch('http://127.0.0.1:9222/json/list').then(response => response.json());
const target = targets.find(item => item.type === 'page');
const socket = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; });
let sequence = 0;
const pending = new Map();
const pendingMethod = new Map();
socket.onmessage = event => { const message = JSON.parse(event.data); if (message.id) { const promise = pending.get(message.id); pending.delete(message.id); if (promise) message.error ? (/Inspected target|context.*destroyed|Execution context was destroyed/i.test(message.error.message) ? promise.resolve({}) : promise.reject(new Error(message.error.message))) : promise.resolve(message.result); } };
const send = (method, params = {}) => new Promise((resolve, reject) => { const id = ++sequence; pending.set(id, { resolve, reject }); pendingMethod.set(id, method); socket.send(JSON.stringify({ id, method, params })); });
const evaluate = async expression => { const result = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }); if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text); return result.result?.value; };
const wait = async (expression, label, timeout = 15000) => { const start = Date.now(); while (Date.now() - start < timeout) { if (await evaluate(expression)) return; await new Promise(resolve => setTimeout(resolve, 150)); } throw new Error(`Timed out: ${label}`); };
const click = async selector => { const point = await evaluate(`(() => {const e=document.querySelector(${JSON.stringify(selector)});if(!e)throw new Error('Not found: '+${JSON.stringify(selector)}+' | '+document.body.innerText.slice(0,800));e.scrollIntoView({block:'nearest'});const r=e.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2};})()`); await send('Input.dispatchMouseEvent', { type: 'mousePressed', ...point, button: 'left', clickCount: 1 }); await send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...point, button: 'left', clickCount: 1 }); };

await send('Page.enable'); await send('Runtime.enable');
await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
await send('Page.addScriptToEvaluateOnNewDocument', { source: `
const nativeFetch=window.fetch.bind(window);
window.fetch=(input,init)=>typeof input==='string' && input.startsWith('/api') ? nativeFetch('http://localhost:${apiPort}'+input,init) : nativeFetch(input,init);
window.__media=[];document.addEventListener('click',e=>{window.__lastClick=e.target.closest('button')?.outerHTML||e.target.outerHTML});const originalPlay=HTMLMediaElement.prototype.play;HTMLMediaElement.prototype.play=function(){if(this.src.startsWith(location.origin+'/api/'))this.src=this.src.replace(location.origin,'http://localhost:${apiPort}');const p=originalPlay.call(this);p.then(()=>window.__media.push({src:this.currentSrc,duration:this.duration})).catch(()=>{});return p;};
` });
await send('Page.navigate', { url: 'http://localhost:5173' });
await wait('Boolean(document.querySelector(".home-page"))', 'home');
await evaluate('localStorage.clear()');
await send('Page.reload');
await wait('Boolean(document.querySelector(".home-track-list .track-row:first-child .track-info")) && document.readyState === "complete"', 'fresh home tracks');
await new Promise(resolve => setTimeout(resolve, 400));
try {
  await click('.home-track-list .track-row:first-child .track-info');
  await wait('document.querySelector(".player-track-info strong").textContent === "Show Me How"', 'selected track');
  const alreadyDownloaded = await evaluate('JSON.parse(localStorage.getItem("smooth:downloads") || "[]").some(d=>d.trackId==="show-me-how" && d.status==="completed")');
  if (!alreadyDownloaded) await click('.now-playing-track-actions [aria-label="Скачать предпросмотр"]');
  else console.log('Existing completed download is retained');
  await wait('JSON.parse(localStorage.getItem("smooth:downloads") || "[]").some(d=>d.trackId==="show-me-how" && ["downloading","completed","error"].includes(d.status))', 'download started');
  await wait('JSON.parse(localStorage.getItem("smooth:downloads") || "[]").some(d=>d.trackId==="show-me-how" && d.status==="completed")', 'actual completed download', 90000);
  const item = await evaluate('JSON.parse(localStorage.getItem("smooth:downloads")).find(d=>d.trackId==="show-me-how")');
  console.log('Download completed:', item.title, item.isPreview ? '(30-second preview)' : '(full track)');
  assert(item.url && item.progress === 100);
  const file = await evaluate(`fetch(${JSON.stringify(item.url)}).then(async r=>({status:r.status,type:r.headers.get('content-type'),size:(await r.arrayBuffer()).byteLength}))`);
  assert(file.status === 200 && file.size > 100000 && file.type.includes('audio'));
  console.log('PASS Actual audio file saved and served', file);
  await clickText('Загрузки', '.sidebar .nav-item span');
  await wait('Boolean(document.querySelector(".downloads-page"))', 'downloads page');
  assert(await evaluate('document.querySelectorAll(".completed-download").length >= 1'));
  console.log('PASS Completed track appears in downloads');
  await click('.completed-download .download-play-cover');
  await wait('window.__media.some(m=>m.src.includes("/api/downloads/file/"))', 'local audio playing');
  assert(await evaluate('window.__media.find(m=>m.src.includes("/api/downloads/file/")).duration > 25'));
  assert(item.isPreview === true);
  console.log('PASS Actual 30-second preview plays from the saved local file');
  const shot = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
  await writeFile(`${process.env.TEMP}\\opencode\\smooth-downloads-verified.png`, Buffer.from(shot.data, 'base64'));
} catch (error) {
  throw error;
} finally {
  await evaluate('localStorage.clear()');
  await send('Page.navigate', { url: 'http://localhost:5173' });
  socket.close();
}

async function clickText(text, scope) {
  const point = await evaluate(`(() => {const e=[...document.querySelectorAll(${JSON.stringify(scope)})].find(e=>e.textContent.trim()===${JSON.stringify(text)});if(!e)throw new Error('Not found');const r=e.getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2};})()`);
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', ...point, button: 'left', clickCount: 1 });
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...point, button: 'left', clickCount: 1 });
}
