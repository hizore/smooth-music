const { app, BrowserWindow, dialog } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const dataDir = process.env.SMOOTH_UI_SMOKE_DATA_DIR;
const phase = process.env.SMOOTH_UI_SMOKE_PHASE || 'write';
if (!dataDir || !path.isAbsolute(dataDir)) throw new Error('SMOOTH_UI_SMOKE_DATA_DIR must be an absolute test directory');
fs.mkdirSync(dataDir, { recursive: true });
app.setPath('userData', dataDir);
app.commandLine.appendSwitch('disable-gpu');
process.env.SMOOTH_DISCORD_RPC_ENABLED = 'false';
process.env.SMOOTH_STARTUP_SMOKE_TEST = '0';
BrowserWindow.prototype.show = function () {};
dialog.showErrorBox = (_title, message) => console.error(`SMOOTH_UI_TEST_ERROR: ${message}`);
const VIDEO_ID = 'AAAAAAAAAAA';
const ITEM_ID = 'storage-remap-fixture';
const EXTERNAL_URL = 'https://example.test/keep-this-audio.m4a';
const OLD_FIRST = `http://127.0.0.1:1/api/downloads/file/${ITEM_ID}`;
const OLD_SECOND = `http://localhost:1/api/downloads/${ITEM_ID}/file`;
const result = { phase, ok: false };
let started = false;
const watchdog = setTimeout(() => { console.error('SMOOTH_UI_TEST_ERROR: process did not exit'); app.exit(3); }, 90000);
watchdog.unref();

function fixtureItem() {
  const directory = path.join(dataDir, 'downloads');
  fs.mkdirSync(directory, { recursive: true });
  const wav = path.join(directory, 'fixture.wav');
  const mp3 = path.join(directory, 'storage-fixture.mp3');
  const samples = 1600;
  const pcm = Buffer.alloc(samples * 2);
  const header = Buffer.alloc(44);
  header.write('RIFF', 0); header.writeUInt32LE(36 + pcm.length, 4); header.write('WAVE', 8);
  header.write('fmt ', 12); header.writeUInt32LE(16, 16); header.writeUInt16LE(1, 20); header.writeUInt16LE(1, 22);
  header.writeUInt32LE(8000, 24); header.writeUInt32LE(16000, 28); header.writeUInt16LE(2, 32); header.writeUInt16LE(16, 34);
  header.write('data', 36); header.writeUInt32LE(pcm.length, 40);
  fs.writeFileSync(wav, Buffer.concat([header, pcm]));
  const conversion = spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-i', wav, '-c:a', 'libmp3lame', '-q:a', '9', mp3], { windowsHide: true, encoding: 'utf8' });
  if (conversion.status !== 0) throw new Error('Could not prepare the real local test audio fixture.');
  fs.rmSync(wav, { force: true });
  return { id: ITEM_ID, trackId: 'storage-fixture', sourceVideoId: VIDEO_ID, title: 'Storage fixture', artist: 'Storage test', cover: '', progress: 100, status: 'completed', createdAt: Date.now(), format: 'mp3', isPreview: true, duration: 0.2, filePath: mp3 };
}

function stateValues(item) {
  const track = { id: 'storage-fixture', videoId: VIDEO_ID, title: 'Storage fixture', artist: 'Storage test', album: 'Storage test', cover: '', duration: item.duration, audioUrl: OLD_FIRST, isPreview: true };
  return {
    playlists: [{ id: 'stable-playlist', title: 'Сохранённый плейлист', description: 'Storage test fixture', trackIds: ['storage-fixture'], isCustom: true }],
    liked: ['storage-fixture'], history: ['storage-fixture'], 'saved-albums': [], 'library-tracks': [{ ...track, audioUrl: '/audio/keep-relative.m4a' }],
    settings: { theme: 'light', rpcEnabled: false, rpcClientId: '', showPaused: false, downloadFormat: 'mp3', reduceMotion: false, playbackSource: 'preview' },
    downloads: [{ ...item, url: OLD_FIRST }], 'current-track-id': 'storage-fixture', 'current-track': track,
    queue: ['storage-fixture', 'wrong-track', 'external-track'],
    'queue-tracks': [{ ...track, audioUrl: OLD_SECOND }, { ...track, id: 'wrong-track', videoId: 'BBBBBBBBBBB', audioUrl: OLD_SECOND }, { ...track, id: 'external-track', audioUrl: EXTERNAL_URL }],
    volume: 0.42, 'has-played': false,
  };
}

if (phase === 'write') {
  const item = fixtureItem();
  fs.writeFileSync(path.join(dataDir, 'downloads.json'), JSON.stringify({ version: 1, allowedDirectories: [path.dirname(item.filePath)], downloads: [item] }));
}

app.on('web-contents-created', (_event, contents) => {
  contents.on('did-finish-load', () => {
    const url = contents.getURL();
    if (started || !url.startsWith('http://127.0.0.1:')) return;
    started = true;
    (async () => {
      const call = code => contents.executeJavaScript(code, true);
      await new Promise(resolve => setTimeout(resolve, 400));
      const origin = new URL(url).origin;
      result.origin = origin;
      result.bridgeMethods = await call('typeof window.smoothDesktop?.getUiState === "function" && typeof window.smoothDesktop?.setUiState === "function"');
      if (!result.bridgeMethods) throw new Error('Native UI storage methods are unavailable.');
      const actualItem = JSON.parse(fs.readFileSync(path.join(dataDir, 'downloads.json'))).downloads[0];
      const expected = stateValues(actualItem);
      if (phase === 'write') {
        for (const [key, value] of Object.entries(expected)) await call(`window.smoothDesktop.setUiState(${JSON.stringify(key)}, ${JSON.stringify(value)})`);
        const state = await call('window.smoothDesktop.getUiState()');
        if (state['current-track'].audioUrl !== `${origin}/api/downloads/file/${ITEM_ID}`) throw new Error('The saved loopback URL was not remapped.');
        fs.writeFileSync(path.join(dataDir, 'ui-smoke-origin.txt'), origin);
        const filename = path.join(dataDir, 'ui-storage.json');
        result.ok = true;
        result.persistedKeys = Object.keys(state).sort();
        result.fileBytes = fs.statSync(filename).size;
        console.log(`SMOOTH_UI_PERSISTENCE_RESULT:${JSON.stringify(result)}`);
        // Exercise the real main-window close path, not a direct process exit.
        await call('window.smoothDesktop.closeWindow(); true');
      } else {
        const previousOrigin = fs.readFileSync(path.join(dataDir, 'ui-smoke-origin.txt'), 'utf8');
        const state = await call('window.smoothDesktop.getUiState()');
        result.previousOrigin = previousOrigin;
        result.differentOrigin = previousOrigin !== origin;
        result.volumePersisted = state.volume === 0.42;
        result.playlistsPersisted = state.playlists?.[0]?.id === 'stable-playlist';
        result.settingsPersisted = state.settings?.theme === 'light' && state.settings?.playbackSource === 'preview';
        result.queuePersisted = state['queue-tracks']?.length === 3;
        result.currentTrackRemapped = state['current-track']?.audioUrl === `${origin}/api/downloads/file/${ITEM_ID}`;
        result.queueTrackRemapped = state['queue-tracks']?.[0]?.audioUrl === `${origin}/api/downloads/file/${ITEM_ID}`;
        result.mismatchedTrackNotRemapped = state['queue-tracks']?.[1]?.audioUrl === OLD_SECOND;
        result.externalUrlUnchanged = state['queue-tracks']?.[2]?.audioUrl === EXTERNAL_URL;
        result.downloadUrlRemapped = state.downloads?.[0]?.url === `${origin}/api/downloads/file/${ITEM_ID}`;
        const range = await fetch(state['current-track'].audioUrl, { headers: { Range: 'bytes=0-127' } });
        result.rangeStatus = range.status;
        result.rangeBytes = (await range.arrayBuffer()).byteLength;
        let cookieRejected = false;
        try { await call('window.smoothDesktop.setUiState("cookies", { SID: "not-stored" })'); } catch { cookieRejected = true; }
        result.cookiesRejected = cookieRejected && !Object.hasOwn(await call('window.smoothDesktop.getUiState()'), 'cookies');
        result.ok = result.differentOrigin && result.volumePersisted && result.playlistsPersisted && result.settingsPersisted && result.queuePersisted && result.currentTrackRemapped && result.queueTrackRemapped && result.mismatchedTrackNotRemapped && result.externalUrlUnchanged && result.downloadUrlRemapped && result.rangeStatus === 206 && result.rangeBytes === 128 && result.cookiesRejected;
        console.log(`SMOOTH_UI_PERSISTENCE_RESULT:${JSON.stringify(result)}`);
        await call('window.smoothDesktop.closeWindow(); true');
      }
    })().catch(error => { console.error(`SMOOTH_UI_TEST_ERROR:${error.stack || error.message}`); app.exit(2); });
  });
});
require('../../electron/main.cjs');
