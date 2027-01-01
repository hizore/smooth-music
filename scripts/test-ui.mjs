import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';

const targets = await fetch('http://127.0.0.1:9222/json/list').then(response => response.json());
let target = targets.find(item => item.type === 'page' && item.url.startsWith('http://localhost:5173') || item.type === 'page' && item.url.startsWith('http://127.0.0.1:5173'));
if (!target) {
  // Open a dedicated tab already on the app origin so Page.navigate stays same-process and does not swap the CDP target.
  target = await fetch(`http://127.0.0.1:9222/json/new?${encodeURIComponent('http://localhost:5173')}`, { method: 'PUT' }).then(response => response.ok ? response.json() : null).catch(() => null);
}
if (!target) target = targets.find(item => item.type === 'page');
assert(target, 'Start the isolated Edge test browser on port 9222 first.');
const socket = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; });
let sequence = 0;
const waiting = new Map();
const exceptions = [];
socket.onmessage = event => {
  const message = JSON.parse(event.data);
  if (message.id) { const promise = waiting.get(message.id); waiting.delete(message.id); if (promise) message.error ? promise.reject(new Error(message.error.message)) : promise.resolve(message.result); }
  if (message.method === 'Runtime.exceptionThrown') exceptions.push(message.params.exceptionDetails.text);
};
const send = (method, params = {}) => new Promise((resolve, reject) => { const id = ++sequence; waiting.set(id, { resolve, reject }); socket.send(JSON.stringify({ id, method, params })); });
const evaluate = async expression => {
  const result = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  if (result.exceptionDetails) throw new Error(result.exceptionDetails.text);
  return result.result.value;
};
const wait = async (expression, label, timeout = 6000) => {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    if (await evaluate(expression)) return;
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error(`Timed out: ${label}`);
};
const click = async selector => {
  const point = await evaluate(`(() => {const element = document.querySelector(${JSON.stringify(selector)}); if (!element) throw new Error('Element not found'); element.scrollIntoView({block:'nearest'}); const r=element.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2};})()`);
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...point });
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', ...point, button: 'left', clickCount: 1 });
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...point, button: 'left', clickCount: 1 });
};
const clickText = async (text, scope = 'button') => {
  const point = await evaluate(`(() => {const element=[...document.querySelectorAll(${JSON.stringify(scope)})].find(e=>e.textContent.trim()===${JSON.stringify(text)});if(!element)throw new Error('Button not found');element.scrollIntoView({block:'nearest'});const r=element.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2};})()`);
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', ...point, button: 'left', clickCount: 1 });
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...point, button: 'left', clickCount: 1 });
};
const fill = async (selector, text) => {
  await click(selector);
  await evaluate(`document.querySelector(${JSON.stringify(selector)}).select?.()`);
  await send('Input.insertText', { text });
};
const results = [];
const pass = label => { results.push(label); console.log(`PASS ${label}`); };

await send('Page.enable'); await send('Runtime.enable');
await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
await send('Page.addScriptToEvaluateOnNewDocument', { source: `window.__audioEvents=[];const originalPlay=HTMLMediaElement.prototype.play;HTMLMediaElement.prototype.play=function(){const result=originalPlay.call(this);result.then(()=>window.__audioEvents.push({src:this.currentSrc,duration:this.duration,time:this.currentTime})).catch(()=>{});return result;};` });
if (!String(target.url || '').startsWith('http://localhost:5173') && !String(target.url || '').startsWith('http://127.0.0.1:5173')) {
  await send('Page.navigate', { url: 'http://localhost:5173' });
}
await wait('Boolean(document.querySelector(".app-shell")) && document.readyState === "complete"', 'app mount');
await evaluate('localStorage.clear()');
await send('Page.reload');
await wait('Boolean(document.querySelector(".app-shell"))', 'fresh app');
await new Promise(resolve => setTimeout(resolve, 600));

try {
  await click('.main-play-button');
  await wait('document.querySelector(".main-play-button")?.getAttribute("aria-label").startsWith("Пауза")', 'audio playing');
  await wait('window.__audioEvents?.length > 0', 'real media loaded');
  assert(await evaluate('window.__audioEvents[0].duration > 20 && window.__audioEvents[0].src.includes(".m4a")'));
  pass('Real local audio playback');
  await click('.main-play-button');
  await wait('document.querySelector(".main-play-button")?.getAttribute("aria-label").startsWith("Воспроизвести")', 'paused');
  pass('Pause');

  await click('[aria-label="Следующий трек (Ctrl + →)"]');
  await wait('document.querySelector(".player-track-info strong").textContent === "After Hours"', 'next track');
  pass('Next track and queue');
  await click('.player-like-button');
  await wait('JSON.parse(localStorage.getItem("smooth:liked")).includes("after-hours")', 'favorite added');
  await click('.player-like-button');
  pass('Favorites persist');

  await click('[aria-label="Создать плейлист"]');
  await wait('Boolean(document.querySelector("#playlist-title"))', 'playlist dialog');
  await fill('#playlist-title', 'Тестовый плейлист');
  await clickText('Создать плейлист');
  await wait('Boolean(document.querySelector(".collection-hero"))', 'playlist detail');
  assert(await evaluate('JSON.parse(localStorage.getItem("smooth:playlists")).some(p=>p.title==="Тестовый плейлист")'));
  pass('Create playlist');
  await click('.add-music-button');
  await wait('Boolean(document.querySelector(".add-playlist-options"))', 'add to playlist');
  await clickText('Тестовый плейлист', '.add-playlist-options button strong');
  await wait('document.querySelector(".dialog") === null', 'modal closed');
  assert(await evaluate('JSON.parse(localStorage.getItem("smooth:playlists")).find(p=>p.title==="Тестовый плейлист").trackIds.includes("after-hours")'));
  pass('Add current track to playlist');

  await clickText('Моя коллекция', '.sidebar .nav-item');
  await wait('Boolean(document.querySelector(".library-page"))', 'library');
  await clickText('Альбомы', '.page-tabs button');
  await wait('document.querySelectorAll(".album-grid .album-card").length >= 2', 'saved albums');
  pass('Library and album collection');

  await clickText('Главная', '.sidebar .nav-item');
  await wait('Boolean(document.querySelector(".home-page"))', 'home');
  await clickText('Очередь', '.now-playing-tabs button');
  await wait('document.querySelectorAll(".queue-item").length >= 8', 'queue view');
  pass('Queue panel');
  await clickText('Обложка', '.now-playing-tabs button');

  await click('#global-search');
  await send('Input.insertText', { text: 'Frank Ocean' });
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r', unmodifiedText: '\r' });
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
  await wait('Boolean(document.querySelector(".search-top-results")) && document.querySelector(".search-page-heading").innerText.includes("Frank Ocean")', 'search results');
  assert(await evaluate('document.body.innerText.includes("Pink + White")'));
  pass('Search and local results');

  await clickText('Настройки', '.sidebar .nav-item');
  await wait('Boolean(document.querySelector(".settings-page"))', 'settings');
  await clickText('Светлая', '.theme-selector button');
  await wait('document.documentElement.dataset.theme === "light"', 'light theme');
  await clickText('Тёмная', '.theme-selector button');
  await wait('document.documentElement.dataset.theme === "dark"', 'dark theme');
  pass('Theme switching');
  await click('[aria-label="Уменьшить анимации"]');
  await wait('document.documentElement.dataset.motion === "reduced"', 'reduced motion');
  await click('[aria-label="Уменьшить анимации"]');
  pass('Motion preference');

  await click('.player-track-art');
  await wait('Boolean(document.querySelector(".full-player-dialog"))', 'expanded player');
  pass('Expanded player');
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  await wait('document.querySelector(".dialog") === null', 'dialog closes');

  await clickText('Главная', '.sidebar .nav-item');
  await wait('Boolean(document.querySelector(".home-page"))', 'home after settings');
  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  await new Promise(resolve => setTimeout(resolve, 350));
  assert(await evaluate('document.documentElement.scrollWidth <= innerWidth'));
  await click('[aria-label="Открыть меню"]');
  await wait('document.querySelector(".sidebar").classList.contains("is-open")', 'mobile menu');
  await new Promise(resolve => setTimeout(resolve, 350));
  await clickText('Моя коллекция', '.sidebar .nav-item');
  await wait('Boolean(document.querySelector(".library-page"))', 'mobile navigation');
  pass('Mobile layout and navigation');

  assert.deepEqual(exceptions, []);
  pass('No uncaught UI errors');
} finally {
  await evaluate('localStorage.clear()');
  await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  await send('Page.navigate', { url: 'http://localhost:5173' });
  await new Promise(resolve => setTimeout(resolve, 500));
  const shot = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
  await writeFile(`${process.env.TEMP}\\opencode\\smooth-ui-final.png`, Buffer.from(shot.data, 'base64'));
  console.log(JSON.stringify({ passed: results.length, exceptions }, null, 2));
  socket.close();
}
