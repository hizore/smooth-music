import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
const port = process.argv[2] || '9334';
let target;
for (let attempt=0; attempt<60 && !target; attempt++) {
  try {
    const targets = await fetch(`http://127.0.0.1:${port}/json/list`).then(r => r.json());
    target = targets.find(t => t.type === 'page' && /localhost:\d+|127\.0\.0\.1:\d+/.test(t.url));
  } catch {}
  if (!target) await new Promise(resolve => setTimeout(resolve, 200));
}
assert(target, 'No Smooth Music renderer found');
const socket = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((resolve, reject) => { socket.onopen=resolve; socket.onerror=reject; });
let id=0; const pending=new Map(); const errors=[];
socket.onmessage=event=>{const message=JSON.parse(event.data);if(message.id){const p=pending.get(message.id);pending.delete(message.id);if(p)message.error?p.reject(new Error(message.error.message)):p.resolve(message.result)}if(message.method==='Runtime.exceptionThrown')errors.push(message.params.exceptionDetails.text)};
const send=(method,params={})=>new Promise((resolve,reject)=>{const n=++id;pending.set(n,{resolve,reject});socket.send(JSON.stringify({id:n,method,params}))});
await send('Runtime.enable'); await send('Page.enable');
const result=await send('Runtime.evaluate',{expression:`(async()=>({title:document.title,desktop:!!window.smoothDesktop,appShell:!!document.querySelector('.app-shell.is-desktop'),titlebar:!!document.querySelector('.desktop-titlebar'),errorOverlay:!!document.querySelector('vite-error-overlay'),auth:await window.smoothDesktop?.getAuthStatus(),rpc:await window.smoothDesktop?.getRpcStatus(),body:document.body.innerText.slice(0,400)}))()`,returnByValue:true,awaitPromise:true});
console.log(JSON.stringify({state:result.result?.value,errors},null,2));
assert(result.result?.value?.desktop && result.result?.value?.appShell && result.result?.value?.titlebar && !result.result?.value?.errorOverlay);
const shot=await send('Page.captureScreenshot',{format:'png',captureBeyondViewport:false});
await writeFile(`${process.env.TEMP}\\opencode\\smooth-native-desktop.png`,Buffer.from(shot.data,'base64'));
socket.close();
