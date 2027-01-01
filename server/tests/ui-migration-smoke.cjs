const { app, BrowserWindow, dialog, session } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const directory = process.env.SMOOTH_UI_MIGRATION_DATA_DIR;
if (!directory || !path.isAbsolute(directory)) throw new Error('An absolute isolated test directory is required');
fs.mkdirSync(directory, { recursive: true });
app.setPath('userData', directory);
app.commandLine.appendSwitch('disable-gpu');
process.env.SMOOTH_DISCORD_RPC_ENABLED = 'false';
process.env.SMOOTH_STARTUP_SMOKE_TEST = '0';
BrowserWindow.prototype.show = function () {};
dialog.showErrorBox = (_title, message) => console.error(`SMOOTH_UI_MIGRATION_ERROR: ${message}`);
const timeout = setTimeout(() => app.exit(3), 60000); timeout.unref();
let started = false;
app.on('web-contents-created', (_event, contents) => {
  if (contents.session === session.defaultSession) contents.session.setPreloads([path.join(__dirname, 'ui-migration-seed.cjs')]);
  contents.on('did-finish-load', () => {
  if (started || !contents.getURL().startsWith('http://127.0.0.1:')) return;
  started = true;
  (async () => {
    await new Promise(resolve => setTimeout(resolve, 300));
    const result = await contents.executeJavaScript(`(async () => {
      const state = await window.smoothDesktop.getUiState();
      return { playlistMigrated:state.playlists?.[0]?.id === 'legacy', volumeMigrated:state.volume === 0.33, cookiesAbsent:!Object.hasOwn(state,'cookies') };
    })()`, false);
    result.ok = result.playlistMigrated && result.volumeMigrated && result.cookiesAbsent;
    console.log(`SMOOTH_UI_MIGRATION_RESULT:${JSON.stringify(result)}`);
    if (!result.ok) { app.exit(2); return; }
    await contents.executeJavaScript('window.smoothDesktop.closeWindow(); true', false);
  })().catch(() => app.exit(2));
  });
});
require('../../electron/main.cjs');
