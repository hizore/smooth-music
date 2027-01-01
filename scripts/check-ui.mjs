import { writeFile } from 'node:fs/promises';

const width = Number(process.argv[2] || 1440);
const height = Number(process.argv[3] || 900);
const url = process.argv[4] || 'http://localhost:5173';
const output = process.argv[5] || `${process.env.TEMP}\\opencode\\smooth-ui-${width}.png`;
const targets = await fetch('http://127.0.0.1:9222/json/list').then(response => response.json());
const target = targets.find(item => item.type === 'page');
if (!target) throw new Error('No test browser page available');
const socket = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; });
let counter = 0;
const pending = new Map();
const exceptions = [];
socket.onmessage = event => {
  const message = JSON.parse(event.data);
  if (message.id) { const callbacks = pending.get(message.id); pending.delete(message.id); if (callbacks) message.error ? callbacks.reject(new Error(message.error.message)) : callbacks.resolve(message.result); }
  if (message.method === 'Runtime.exceptionThrown') exceptions.push(message.params.exceptionDetails.text);
};
const send = (method, params = {}) => new Promise((resolve, reject) => { const id = ++counter; pending.set(id, { resolve, reject }); socket.send(JSON.stringify({ id, method, params })); });
await send('Page.enable'); await send('Runtime.enable');
await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
await send('Page.navigate', { url });
let ready = false;
for (let i = 0; i < 30; i++) {
  const result = await send('Runtime.evaluate', { expression: 'Boolean(document.querySelector(".app-shell")) && document.readyState === "complete"', returnByValue: true });
  if (result.result.value) { ready = true; break; }
  await new Promise(resolve => setTimeout(resolve, 150));
}
await send('Runtime.evaluate', { expression: 'document.fonts.ready', awaitPromise: true });
await new Promise(resolve => setTimeout(resolve, 500));
const layout = await send('Runtime.evaluate', { expression: `JSON.stringify({width:innerWidth,height:innerHeight,sidebar:document.querySelector('.sidebar')?.getBoundingClientRect().toJSON(),art:document.querySelector('.now-playing-art')?.getBoundingClientRect().toJSON(),track:document.querySelector('.now-playing-track')?.getBoundingClientRect().toJSON(),main:document.querySelector('.main-scroll')?.getBoundingClientRect().toJSON(),now:document.querySelector('.now-playing-column')?getComputedStyle(document.querySelector('.now-playing-column')).display:null,text:document.querySelector('.now-playing-card')?.innerText})`, returnByValue: true });
const shot = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
await writeFile(output, Buffer.from(shot.data, 'base64'));
console.log(JSON.stringify({ ready, output, exceptions, layout: JSON.parse(layout.result.value) }, null, 2));
socket.close();
