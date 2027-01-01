const { app, BrowserWindow, dialog } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const root = fs.mkdtempSync(path.join(process.env.SMOOTH_TEST_DATA_DIR || os.tmpdir(), 'smooth-main-test-'));
app.setPath('userData', root);
app.commandLine.appendSwitch('disable-gpu');
process.env.SMOOTH_DISCORD_RPC_ENABLED = 'false';
process.argv.push('--dev');
// Test actual startup and IPC without stealing focus from the user's running apps.
BrowserWindow.prototype.show = function () {};
dialog.showErrorBox = (_title, message) => console.error(`SMOOTH_MAIN_STARTUP_ERROR:${message}`);
setTimeout(() => { console.error('SMOOTH_MAIN_TEST_TIMEOUT'); app.exit(3); }, 90000).unref();
let started = false;
const result = { electron: process.versions.electron, tests: {} };
app.on('web-contents-created', (_event, contents) => {
  contents.on('did-finish-load', () => {
    if (started || !contents.getURL().startsWith('http://localhost:5173')) return;
    started = true;
    (async () => {
      const call = (code) => contents.executeJavaScript(code, true);
      result.tests.bridgePresent = await call('window.smoothDesktop?.isDesktop === true');
      result.tests.settings = await call('window.smoothDesktop.getSettings()');
      result.tests.auth = await call('window.smoothDesktop.getAuthStatus()');
      result.tests.rpc = await call('window.smoothDesktop.setRpcSettings(false, "", false)');
      result.tests.libraryWithoutAccount = await call('window.smoothDesktop.getLibrary("liked")');
      result.tests.search = await call('window.smoothDesktop.search("Кино Группа крови")');
      const media = JSON.parse(fs.readFileSync(path.join(__dirname, '../../src/data/media.json'), 'utf8'));
      const track = media.find(track => track.id === 'show-me-how');
      await call(`window.smoothDesktop.download(${JSON.stringify(track)}, "m4a", "preview")`);
      let item;
      const deadline = Date.now() + 60000;
      while (Date.now() < deadline) {
        const downloads = await call('window.smoothDesktop.getDownloads()');
        item = downloads.find(item => item.trackId === track.id);
        if (item && ['completed', 'error', 'cancelled'].includes(item.status)) break;
        await new Promise(resolve => setTimeout(resolve, 150));
      }
      result.tests.previewDownload = item;
      if (item?.status === 'completed') {
        const range = await fetch(item.url, { headers: { Range: 'bytes=0-127' } });
        result.tests.previewFile = { rangeStatus: range.status, bytes: (await range.arrayBuffer()).byteLength, actualDuration: item.duration, isPreview: item.isPreview };
      }
      console.log(`SMOOTH_MAIN_TEST_RESULT:${JSON.stringify(result, null, 2)}`);
      app.exit(result.tests.bridgePresent && result.tests.auth.native && !result.tests.auth.loggedIn && result.tests.search.tracks.length > 0 && item?.status === 'completed' && item.isPreview ? 0 : 2);
    })().catch(error => { console.error(`SMOOTH_MAIN_TEST_ERROR:${error.stack || error.message}`); app.exit(1); });
  });
});
require('../../electron/main.cjs');
