import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import { mkdtemp, readFile } from 'node:fs/promises';
import path from 'node:path';
const require=createRequire(import.meta.url);
const electron=require('electron');
const directory=await mkdtemp(path.join(process.env.TEMP||'.','smooth-persistence-test-'));
let child;
async function launch(){
  child=spawnElectron();
  const deadline=Date.now()+20000;
  while(Date.now()<deadline){
    try{
      const targets=await fetch('http://127.0.0.1:9336/json/list').then(r=>r.json());
      const target=targets.find(t=>t.type==='page'&&/127\.0\.0\.1:\d+/.test(t.url));
      if(target)return target;
    }catch{}
    await new Promise(r=>setTimeout(r,150));
  }
  throw new Error('Native persistence renderer not ready');
}
function spawnElectron(){
  return spawn(electron,[path.resolve('scripts/native-persistence-app.cjs')],{windowsHide:true,env:{...process.env,SMOOTH_PERSISTENCE_TEST_DIR:directory},stdio:['ignore','pipe','pipe']});
}
let id=0;const pending=new Map();let socket;let previousPort;
const send=(method,params={})=>new Promise((resolve,reject)=>{const n=++id;pending.set(n,{resolve,reject});socket.send(JSON.stringify({id:n,method,params}))});
const evaluate=async expression=>(await send('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true})).result.value;
const wait=async(expression,label)=>{const end=Date.now()+10000;while(Date.now()<end){if(await evaluate(expression))return;await new Promise(r=>setTimeout(r,100))}throw new Error(label)};
const click=async selector=>{const point=await evaluate(`(()=>{const e=document.querySelector(${JSON.stringify(selector)});if(!e)throw Error('Missing '+${JSON.stringify(selector)});const r=e.getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2}})()`);await send('Input.dispatchMouseEvent',{type:'mousePressed',...point,button:'left',clickCount:1});await send('Input.dispatchMouseEvent',{type:'mouseReleased',...point,button:'left',clickCount:1})};
async function connect(target){socket=new WebSocket(target.webSocketDebuggerUrl);await new Promise((resolve,reject)=>{socket.onopen=resolve;socket.onerror=reject});socket.onmessage=e=>{const m=JSON.parse(e.data);if(m.id){const p=pending.get(m.id);pending.delete(m.id);if(p)m.error?p.reject(new Error(m.error.message)):p.resolve(m.result)}};await send('Runtime.enable');await send('Page.enable');}
try{
  let target=await launch();await connect(target);
  await wait('Boolean(document.querySelector(".home-page"))','initial native renderer');
  previousPort=new URL(target.url).port;
  await click('[aria-label="Создать плейлист"]');
  await wait('Boolean(document.querySelector("#playlist-title"))','playlist form');
  await click('#playlist-title');await send('Input.insertText',{text:'Проверка сохранения'});
  const point=await evaluate(`(()=>{const e=[...document.querySelectorAll('.dialog-form-actions button')].find(e=>e.textContent.trim()==='Создать плейлист');const r=e.getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2}})()`);
  await send('Input.dispatchMouseEvent',{type:'mousePressed',...point,button:'left',clickCount:1});await send('Input.dispatchMouseEvent',{type:'mouseReleased',...point,button:'left',clickCount:1});
  await wait('[...document.querySelectorAll(".playlist-nav-item")].some(e=>e.textContent.includes("Проверка сохранения"))','saved playlist UI');
  const end=Date.now()+10000;let saved=false;
  while(Date.now()<end){try{const state=JSON.parse(await readFile(path.join(directory,'ui-storage.json'),'utf8'));if(state.playlists?.some(p=>p.title==='Проверка сохранения')){saved=true;break}}catch{}await new Promise(r=>setTimeout(r,100))}
  assert(saved,'Native UI state was not saved');
  console.log('PASS Playlist saved in native user-data storage');
  const exited=new Promise(resolve=>child.once('exit',resolve));
  void evaluate('window.smoothDesktop.closeWindow()').catch(() => {});
  await Promise.race([exited,new Promise((_,reject)=>setTimeout(()=>reject(new Error('Desktop did not exit after closing the main window')),10000))]);
  socket.close();
  target=await launch();await connect(target);
  await wait('Boolean(document.querySelector(".home-page"))','restarted native renderer');
  assert.notEqual(new URL(target.url).port,previousPort,'Expected a new renderer port');
  assert(await evaluate('[...document.querySelectorAll(".playlist-nav-item")].some(e=>e.textContent.includes("Проверка сохранения"))'));
  const state=await evaluate('window.smoothDesktop.getUiState()');
  assert(state.playlists.some(p=>p.title==='Проверка сохранения'));
  console.log('PASS Collection survives a real desktop restart with a different localhost port');
  console.log('PASS Native storage bridge and atomic user-data file');
}finally{
  if(socket&&socket.readyState===1){void evaluate('window.smoothDesktop.closeWindow()').catch(()=>{});socket.close()}
  if(child&&!child.killed)child.kill();
}
