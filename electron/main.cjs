const { app, BrowserWindow, ipcMain, dialog, shell, screen } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const { fileURLToPath } = require('node:url');
const { YouTubeSession } = require('./youtube-session.cjs');
const { NativePlayback } = require('./playback.cjs');
const {
  ServiceError, friendlyError, validateTrack, validateFormat, validateDownloadId, validateQuery, validateLibraryKind, httpsUrl, validateDownloadKind, validatePlaylistId,
} = require('./validation.cjs');

const projectDir = path.resolve(__dirname, '..');
const DEV = process.argv.includes('--dev');
const STARTUP_SMOKE = process.env.SMOOTH_STARTUP_SMOKE_TEST === '1';
// Public default used by Pear Desktop; configurable, not an official Google/Discord-owned app.
const DEFAULT_DISCORD_CLIENT_ID = '1177081335727267940';
let mainWindow;
let youtube;
let playback;
let services;
let uiStorage;
let backend;
let ipcRegistered = false;
let quitting = false;
let quittingReady = false;
let allowedRendererOrigin;
let moduleApi;

app.setName('Smooth Music');
if (process.env.SMOOTH_DATA_DIR) app.setPath('userData', path.resolve(process.env.SMOOTH_DATA_DIR));

function startupSmokeResult(ok, result, error) {
  const payload = { ok, ...(result ? { result } : {}), ...(error ? { error } : {}) };
  const filename = process.env.SMOOTH_STARTUP_SMOKE_RESULT_FILE;
  if (filename && path.isAbsolute(filename)) {
    try {
      fs.mkdirSync(path.dirname(filename), { recursive: true, mode: 0o700 });
      fs.writeFileSync(filename, JSON.stringify(payload), { mode: 0o600 });
    } catch { console.error('SMOOTH_STARTUP_SMOKE_ERROR: не удалось записать результат'); }
  }
  return payload;
}
if (process.platform === 'win32' && app.isPackaged) app.setAppUserModelId('app.smooth.music');
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
// Audio timing must survive minimized windows, but do NOT force continuous GPU presentation
// while the window is fully occluded by another window or an exclusive-fullscreen game.
app.commandLine.appendSwitch('disable-background-timer-throttling');
// Compose every layer into one framebuffer instead of separate DirectComposition visuals.
// Keeps GPU acceleration while preventing layer offsets after Alt+Tab/fullscreen occlusion.
if (process.platform === 'win32' && process.env.SMOOTH_DIRECT_COMPOSITION !== 'true') {
  app.commandLine.appendSwitch('disable-direct-composition');
}

function loadEnvironment() {
  const candidates = [path.join(app.getPath('userData'), '.env'), path.join(projectDir, '.env')];
  for (const filename of candidates) {
    try { if (fs.existsSync(filename)) process.loadEnvFile(filename); } catch { console.warn('Smooth Music: не удалось прочитать .env. Используются настройки окружения.'); }
  }
}

function trustedHttps(value) {
  const safe = httpsUrl(value);
  if (!safe) throw new ServiceError('Разрешены только безопасные HTTPS-ссылки.');
  return safe;
}

function focusMainWindow() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
}

if (!app.requestSingleInstanceLock()) app.quit();
app.on('second-instance', focusMainWindow);

function createMainWindow() {
  const workArea = screen.getPrimaryDisplay().workAreaSize;
  const minWidth = Math.max(320, Math.min(1200, workArea.width - 16));
  const minHeight = Math.max(500, Math.min(760, workArea.height - 36));
  const iconPath = path.join(projectDir, app.isPackaged ? 'dist' : 'public', process.platform === 'win32' ? 'icon.ico' : 'icon.png');
  const options = {
    width: Math.max(minWidth, Math.min(1440, workArea.width - 48)),
    height: Math.max(minHeight, Math.min(920, workArea.height - 64)),
    minWidth, minHeight,
    title: 'Smooth Music', show: false, backgroundColor: '#10141c', autoHideMenuBar: true,
    icon: fs.existsSync(iconPath) ? iconPath : undefined,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      nodeIntegration: false, contextIsolation: true, sandbox: true,
      webSecurity: true, allowRunningInsecureContent: false,
      spellcheck: false,
      backgroundThrottling: true,
    },
  };
  options.frame = process.platform !== 'win32';
  // On Windows the frontend provides a compact 30px drag bar and accessible window controls.
  mainWindow = new BrowserWindow(options);
  mainWindow.setTitle('Smooth Music');
  mainWindow.on('page-title-updated', event => event.preventDefault());
  // Recover cleanly from DirectComposition/DWM stale surfaces after occlusion, Alt+Tab and restore.
  let lastInvalidate = 0;
  const refreshSurface = () => {
    if (STARTUP_SMOKE || !mainWindow || mainWindow.isDestroyed() || mainWindow.isMinimized()) return;
    const now = Date.now();
    if (now - lastInvalidate < 350) return;
    lastInvalidate = now;
    setTimeout(() => {
      if (mainWindow && !mainWindow.isDestroyed() && !mainWindow.isMinimized()) mainWindow.webContents.invalidate();
    }, 50);
  };
  mainWindow.on('show', refreshSurface);
  mainWindow.on('restore', refreshSurface);
  mainWindow.on('focus', refreshSurface);
  mainWindow.on('unmaximize', refreshSurface);
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    try { shell.openExternal(trustedHttps(url)).catch(() => {}); } catch { /* Non-HTTPS popups are denied. */ }
    return { action: 'deny' };
  });
  mainWindow.webContents.on('will-navigate', (event, url) => {
    try {
      if (new URL(url).origin === allowedRendererOrigin) return;
      event.preventDefault();
      shell.openExternal(trustedHttps(url)).catch(() => {});
    } catch { event.preventDefault(); }
  });
  mainWindow.webContents.on('will-attach-webview', event => event.preventDefault());
  mainWindow.webContents.on('render-process-gone', (_event, details) => {
    if (STARTUP_SMOKE) { console.error('SMOOTH_STARTUP_SMOKE_ERROR: renderer stopped'); startupSmokeResult(false, undefined, 'renderer stopped'); app.exit(2); return; }
    console.error('Smooth Music: окно приложения было остановлено и будет открыто снова.');
    if (!quitting && mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.reload();
  });
  mainWindow.once('ready-to-show', () => { if (!STARTUP_SMOKE) mainWindow.show(); });
  mainWindow.on('maximize', sendWindowState);
  mainWindow.on('unmaximize', sendWindowState);
  mainWindow.on('closed', () => { mainWindow = null; if (!quittingReady) app.quit(); });
  return mainWindow;
}

function trustedIpc(event) {
  if (!mainWindow || mainWindow.isDestroyed() || event.sender !== mainWindow.webContents || event.senderFrame !== mainWindow.webContents.mainFrame || !event.senderFrame) {
    throw new ServiceError('Недопустимый источник запроса.');
  }
  try {
    if (new URL(event.senderFrame.url).origin !== allowedRendererOrigin) throw new Error('Origin mismatch');
  } catch { throw new ServiceError('Недопустимый источник запроса.'); }
}

function handle(channel, handler) {
  ipcMain.handle(channel, async (event, ...args) => {
    try {
      trustedIpc(event);
      const result = await handler(...args);
      if (result && typeof result === 'object' && !Array.isArray(result) && typeof result.error === 'string') result.error = friendlyError(result.error);
      return result;
    } catch (error) {
      const message = friendlyError(error);
      if (channel === 'local:state') {
        return playback ? { ...playback.state } : undefined;
      }
      if (['playback:pause', 'playback:resume', 'playback:seek', 'playback:volume'].includes(channel)) {
        playback?.change({ error: message }, true);
        return undefined;
      }
      return { __smoothIpcError: message };
    }
  });
}

function send(channel, payload) {
  if (mainWindow && !mainWindow.isDestroyed() && !mainWindow.webContents.isDestroyed()) mainWindow.webContents.send(channel, payload);
}

function sendWindowState() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  send('window:changed', { maximized: mainWindow.isMaximized(), minimized: mainWindow.isMinimized(), focused: mainWindow.isFocused() });
}

function effectiveRpcClientId(value) {
  if (typeof value !== 'string' || value.length > 30) throw new ServiceError('Некорректный Discord Client ID.');
  return value.trim() || process.env.DISCORD_CLIENT_ID?.trim() || DEFAULT_DISCORD_CLIENT_ID;
}

async function configureRpc(enabled, clientId, showPaused, state) {
  if (typeof enabled !== 'boolean' || typeof clientId !== 'string' || typeof showPaused !== 'boolean') throw new ServiceError('Некорректные настройки Rich Presence.');
  const actualClientId = effectiveRpcClientId(clientId);
  const nextSettings = await services.settings.set({ rpcEnabled: enabled, rpcClientId: clientId.trim(), showPaused });
  const status = await services.presence.setSettings(enabled, actualClientId, showPaused);
  if (state !== undefined) await services.presence.update(moduleApi.validatePlayback(state));
  else await services.presence.update(playback ? await playback.getPlayback() : null);
  return { status: services.presence.status(), settings: nextSettings };
}

function authorizeLocalTrack(track) {
  if (!track.audioUrl) return track;
  if (track.audioUrl.startsWith('/') && /^\/audio\/[A-Za-z0-9_./-]+$/.test(track.audioUrl) && !track.audioUrl.split('/').includes('..')) {
    return { ...track, audioUrl: new URL(track.audioUrl, playback.publicBaseUrl).href };
  }
  let audioUrl;
  try { audioUrl = new URL(track.audioUrl); } catch { throw new ServiceError('Некорректная ссылка на аудиофайл.'); }
  const local = audioUrl.protocol === 'file:';
  const ownDownload = backend && audioUrl.origin === backend.url && /^\/api\/downloads\/[a-zA-Z0-9_-]+\/file$/.test(audioUrl.pathname);
  if (!local && !ownDownload) return track;
  let filename;
  if (local) {
    try { filename = path.resolve(fileURLToPath(track.audioUrl)); } catch { throw new ServiceError('Некорректная ссылка на локальный аудиофайл.'); }
  }
  const pathnameId = ownDownload ? decodeURIComponent(audioUrl.pathname.split('/')[3] || '') : '';
  const actual = services.downloads.list().find(item => item.status === 'completed' && item.filePath && (
    ownDownload
      ? item.id === pathnameId
      : (item.sourceVideoId === track.videoId || item.discovered || !track.videoId) && path.resolve(item.filePath).toLowerCase() === filename.toLowerCase()
  ));
  if (!actual || !services.downloads.isAllowedPath(actual.filePath)) throw new ServiceError('Локальный файл должен быть одним из файлов в папке загрузок Smooth Music.');
  return { ...track, audioUrl: `${backend.url}/api/downloads/${encodeURIComponent(actual.id)}/file` };
}

async function revealFile(value) {
  if (typeof value !== 'string' || !path.isAbsolute(value) || value.length > 1500) throw new ServiceError('Файл должен находиться в папке загрузок.');
  const filename = path.resolve(value);
  const completed = services.downloads.list().find(item => item.status === 'completed' && item.filePath && path.resolve(item.filePath).toLowerCase() === filename.toLowerCase());
  let stat;
  try { stat = await fs.promises.stat(filename); } catch { throw new ServiceError('Скачанный файл был перемещён или удалён.', 404); }
  if (stat.isDirectory() && services.downloads.allowedDirectories.has(filename)) {
    const error = await shell.openPath(filename);
    if (error) throw new ServiceError(`Не удалось открыть папку загрузок: ${error}`, 500);
    return;
  }
  if (!completed || !stat.isFile() || !services.downloads.isAllowedPath(filename)) throw new ServiceError('Можно открывать только файлы и папку загрузок Smooth Music.', 403);
  shell.showItemInFolder(filename);
}

async function saveSettings(patch) {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) throw new ServiceError('Некорректные настройки.');
  if ('downloadDirectory' in patch) await services.downloads.setDownloadDirectory(patch.downloadDirectory);
  const saved = await services.settings.set(patch);
  if ('rpcEnabled' in patch || 'rpcClientId' in patch || 'showPaused' in patch) {
    const current = services.settings.get();
    await configureRpc(current.rpcEnabled, current.rpcClientId || services.presence.clientId, current.showPaused);
  }
  return saved;
}

function remapSavedDownloadUrl(value, videoId) {
  if (typeof value !== 'string' || !backend?.url || !services?.downloads) return value;
  try {
    const url = new URL(value);
    const hostname = url.hostname.toLowerCase();
    const loopback = hostname === '127.0.0.1' || hostname === 'localhost' || hostname === '[::1]' || hostname === '::1';
    if (url.protocol !== 'http:' || !loopback || url.username || url.password || url.search || url.hash) return value;
    const first = url.pathname.match(/^\/api\/downloads\/file\/([A-Za-z0-9_-]{1,100})$/);
    const second = url.pathname.match(/^\/api\/downloads\/([A-Za-z0-9_-]{1,100})\/file$/);
    const id = first?.[1] || second?.[1];
    if (!id) return value;
    const actual = services.downloads.list().find(item => item.id === id && item.status === 'completed');
    if (!actual || typeof actual.filePath !== 'string' || !services.downloads.isAllowedPath(actual.filePath)) return value;
    const sourceVideoId = services.downloads.items.get(actual.id)?.sourceVideoId;
    if (videoId !== undefined && !actual.discovered && sourceVideoId !== videoId && !(videoId === '' && !sourceVideoId)) return value;
    services.downloads.getFile(actual.id);
    return `${backend.url}/api/downloads/file/${encodeURIComponent(actual.id)}`;
  } catch { return value; }
}

function restoredUiState() {
  const state = uiStorage.getState();
  if (!backend?.url) return state;
  if (state['current-track'] && typeof state['current-track'] === 'object' && !Array.isArray(state['current-track'])) {
    const track = state['current-track'];
    track.audioUrl = remapSavedDownloadUrl(track.audioUrl, track.videoId);
  }
  if (Array.isArray(state['queue-tracks'])) {
    for (const track of state['queue-tracks']) {
      if (track && typeof track === 'object' && !Array.isArray(track)) track.audioUrl = remapSavedDownloadUrl(track.audioUrl, track.videoId);
    }
  }
  if (Array.isArray(state.downloads)) {
    for (const item of state.downloads) {
      if (item && typeof item === 'object' && !Array.isArray(item)) item.url = remapSavedDownloadUrl(item.url);
    }
  }
  return state;
}

function persistedUiSettings() {
  const value = uiStorage?.getState().settings;
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  const result = {};
  if (['dark', 'light', 'system'].includes(value.theme)) result.theme = value.theme;
  for (const key of ['rpcEnabled', 'showPaused', 'reduceMotion', 'sidebarCollapsed']) if (typeof value[key] === 'boolean') result[key] = value[key];
  if (typeof value.rpcClientId === 'string' && value.rpcClientId.length <= 30) result.rpcClientId = value.rpcClientId;
  if (['auto', 'mp3', 'm4a'].includes(value.downloadFormat)) result.downloadFormat = value.downloadFormat;
  if (['preview', 'youtube'].includes(value.playbackSource)) result.playbackSource = value.playbackSource;
  if (['lavender', 'ocean', 'mint', 'rose', 'amber', 'sunset', 'crimson', 'mono'].includes(value.palette)) result.palette = value.palette;
  return result;
}

function registerIpc() {
  if (ipcRegistered) return;
  ipcRegistered = true;
  handle('ui:get-state', () => restoredUiState());
  handle('ui:set-state', async (key, value) => {
    await uiStorage.set(key, value);
    if (key === 'settings') await services.settings.set(persistedUiSettings()).catch(() => {});
  });
  handle('auth:login', () => youtube.login());
  handle('auth:logout', async () => { await playback.clear(); return youtube.logout(); });
  handle('auth:status', () => youtube.getAuthStatus());
  handle('search:query', query => youtube.search(validateQuery(query)).catch(() => moduleApi.searchYouTubeMusic(query)));
  handle('wave:fetch', payload => {
    const body = payload && typeof payload === 'object' ? payload : {};
    return moduleApi.fetchWaveBatch({
      videoId: typeof body.videoId === 'string' && /^[A-Za-z0-9_-]{11}$/.test(body.videoId) ? body.videoId : '',
      title: typeof body.title === 'string' ? body.title.slice(0, 300) : '',
      artist: typeof body.artist === 'string' ? body.artist.slice(0, 200) : '',
      continuation: typeof body.continuation === 'string' ? body.continuation.slice(0, 10_000) : '',
      excludeIds: Array.isArray(body.excludeIds) ? body.excludeIds.filter(item => typeof item === 'string').slice(0, 600) : [],
    });
  });
  handle('recommendations:get', () => youtube.getRecommendations());
  handle('library:get', kind => youtube.getLibrary(validateLibraryKind(kind)));
  handle('playlist:get', id => youtube.getPlaylist(validatePlaylistId(id)));
  handle('playback:play', track => playback.play(authorizeLocalTrack(validateTrack(track))));
  handle('playback:pause', () => playback.pause());
  handle('playback:resume', () => playback.resume());
  handle('playback:seek', position => playback.seek(position));
  handle('playback:volume', volume => playback.setVolume(volume));
  handle('playback:get', () => playback.getPlayback());
  handle('local:state', state => playback.updateLocalPlayback(state));
  handle('rpc:status', () => services.presence.status());
  handle('rpc:settings', async (enabled, clientId, showPaused) => (await configureRpc(enabled, clientId, showPaused)).status);
  handle('rpc:update', async (state, enabled, clientId, showPaused) => (await configureRpc(enabled, clientId, showPaused, state)).status);
  handle('download:add', (track, format, kind) => services.downloads.add(validateTrack(track), validateFormat(format), validateDownloadKind(kind)));
  handle('download:get', () => services.downloads.list());
  handle('download:cancel', id => services.downloads.cancel(validateDownloadId(id)));
  handle('download:scan', async () => ({ directory: services.downloads.getDownloadDirectory(), downloads: await services.downloads.scanDownloadDirectory({ waitForMetadata: true }) }));
  handle('download:open-folder', async () => {
    const directory = services.downloads.getDownloadDirectory();
    await fs.promises.mkdir(directory, { recursive: true });
    const error = await shell.openPath(directory);
    if (error) throw new ServiceError(`Не удалось открыть папку загрузок: ${error}`, 500);
    return true;
  });
  handle('download:convert-local', async id => {
    const { filename } = services.downloads.getFile(validateDownloadId(id));
    const converted = await services.localAudio.convertFilePath(filename);
    return { url: `${backend.url}${converted.url}`, duration: converted.duration };
  });
  handle('settings:get', () => ({
    ...services.settings.get(),
    ...persistedUiSettings(),
    downloadDirectory: services.downloads.getDownloadDirectory(),
    rpcClientId: (persistedUiSettings().rpcClientId ?? services.settings.get().rpcClientId) || services.presence.clientId,
  }));
  handle('settings:set', patch => saveSettings(patch));
  handle('settings:download-directory', async () => {
    const result = await dialog.showOpenDialog(mainWindow, {
      title: 'Папка для загрузок Smooth Music',
      defaultPath: services.downloads.getDownloadDirectory(),
      buttonLabel: 'Выбрать папку',
      properties: ['openDirectory', 'createDirectory'],
    });
    if (result.canceled || !result.filePaths[0]) return null;
    const directory = await services.downloads.setDownloadDirectory(result.filePaths[0]);
    await services.settings.set({ downloadDirectory: directory });
    return directory;
  });
  handle('file:reveal', filename => revealFile(filename));
  handle('external:open', url => shell.openExternal(trustedHttps(url)));
  handle('window:minimize', () => mainWindow.minimize());
  handle('window:maximize', () => { if (mainWindow.isMaximized()) mainWindow.unmaximize(); else mainWindow.maximize(); });
  handle('window:close', () => mainWindow.close());
  handle('window:state', () => ({ maximized: mainWindow.isMaximized(), minimized: mainWindow.isMinimized(), focused: mainWindow.isFocused() }));
}

async function bootstrap() {
  const userData = app.getPath('userData');
  await fs.promises.mkdir(userData, { recursive: true, mode: 0o700 });
  loadEnvironment();
  const { UiStorage } = await import('../server/ui-storage.mjs');
  uiStorage = new UiStorage({ dataDir: userData });
  await uiStorage.load();
  if (uiStorage.loadError) console.warn(`Smooth Music: ${uiStorage.loadError}`);
  const serverApi = await import('../server/index.mjs');
  const youtubeModule = await import('../server/youtube.mjs');
  moduleApi = {
    searchYouTubeMusic: youtubeModule.searchYouTubeMusic,
    fetchWaveBatch: youtubeModule.fetchWaveBatch,
    ...(await import('../server/presence.mjs')),
  };
  youtube = new YouTubeSession({
    helpers: await import('../server/youtube.mjs'),
  });
  services = serverApi.createServices({
    dataDir: userData,
    settingsDefaults: { playbackSource: 'youtube', showPaused: false, rpcClientId: process.env.DISCORD_CLIENT_ID?.trim() || DEFAULT_DISCORD_CLIENT_ID, rpcEnabled: process.env.SMOOTH_DISCORD_RPC_ENABLED !== 'false' },
    cookieProvider: () => youtube.createCookieFile(userData),
    previewSourceProvider: (_track, audioPath) => new URL(audioPath, backend.url).href,
    previewLocalOrigin: backend?.url,
    // Chromium does not allow a file:// media element on a localhost application page.
    // Range-capable audio is served by this app's own API after a download-ID lookup.
    fileUrl: item => `${backend?.url || ''}/api/downloads/${encodeURIComponent(item.id)}/file`,
    coverUrl: item => `${backend?.url || ''}/api/downloads/${encodeURIComponent(item.id)}/cover`,
  });
  await services.settings.set(persistedUiSettings()).catch(() => {});
  playback = new NativePlayback(youtube, { validatePlayback: moduleApi.validatePlayback, getPlaybackSource: () => services.settings.get().playbackSource });
  youtube.on('authChanged', status => send('auth:changed', status));
  youtube.on('stopPlayback', () => playback.clear().catch(() => {}));
  youtube.on('playerError', error => playback.change({ isPlaying: false, error }, true));
  playback.on('change', state => {
    send('playback:changed', state);
    services.presence.update(state).catch(() => {});
  });
  playback.on('localCommand', command => send('local:command', command));
  playback.on('trackEnded', state => send('playback:track-ended', state));
  services.downloads.on('change', item => send('download:changed', item));
  services.downloads.on('library-changed', items => send('download:library-changed', items));
  services.downloads.startFolderWatch();
  services.downloads.on('warning', message => console.warn(`Smooth Music: ${friendlyError(message, 'Не удалось сохранить историю загрузок.')}`));
  services.presence.on('change', status => send('rpc:changed', status));
  backend = await serverApi.startServer({
    services,
    host: '127.0.0.1',
    port: 0,
    production: !DEV,
    desktop: true,
    authProvider: () => youtube.getAuthStatus(),
    libraryProvider: kind => youtube.getLibrary(kind),
    allowedOrigins: ['http://localhost:5173', 'http://127.0.0.1:5173'],
  });
  const appUrl = DEV ? 'http://localhost:5173' : backend.url;
  services.downloads.previewLocalOrigin = backend.url;
  playback.publicBaseUrl = backend.url;
  allowedRendererOrigin = new URL(appUrl).origin;
  registerIpc();
  const window = createMainWindow();
  if (STARTUP_SMOKE) {
    let smokeFinished = false;
    const finish = (ok, result, error) => {
      if (smokeFinished) return;
      smokeFinished = true;
      clearTimeout(smokeTimeout);
      if (ok) console.log(`SMOOTH_STARTUP_SMOKE_RESULT:${JSON.stringify(result)}`);
      else console.error(`SMOOTH_STARTUP_SMOKE_ERROR: ${error}`);
      startupSmokeResult(ok, result, error);
      app.exit(ok ? 0 : 2);
    };
    const smokeTimeout = setTimeout(() => finish(false, undefined, 'время ожидания истекло'), 60000);
    smokeTimeout.unref();
    window.webContents.once('did-finish-load', async () => {
      try {
        const result = await window.webContents.executeJavaScript(`new Promise(resolve => {
          const deadline = Date.now() + 10000;
          const check = () => {
            const result = {
              appShell: Boolean(document.querySelector('.app-shell')),
              titlebar: ${process.platform === 'win32' ? "Boolean(document.querySelector('.desktop-titlebar'))" : 'true'},
              platform: navigator.platform,
              bridge: Boolean(window.smoothDesktop),
              body: document.body.innerText.slice(0, 200),
            };
            if (result.appShell && result.titlebar || Date.now() >= deadline) resolve(result);
            else setTimeout(check, 100);
          };
          check();
        })`, false);
        const ok = Boolean(result.appShell && result.titlebar && result.bridge);
        finish(ok, result, ok ? undefined : result.bridge ? 'интерфейс не готов' : 'мост приложения не готов');
      } catch { finish(false, undefined, 'интерфейс не готов'); }
    });
  }
  window.loadURL(appUrl).catch(() => {
    if (STARTUP_SMOKE) { console.error('SMOOTH_STARTUP_SMOKE_ERROR: не удалось открыть интерфейс'); startupSmokeResult(false, undefined, 'не удалось открыть интерфейс'); app.exit(2); return; }
    dialog.showErrorBox('Smooth Music — не удалось открыть приложение', DEV
      ? 'Запустите npm run dev в другом терминале, затем повторите npm run desktop:dev.'
      : 'Не удалось открыть Smooth Music. Попробуйте запустить приложение ещё раз.');
  });
}

app.whenReady().then(bootstrap).catch(() => {
  if (STARTUP_SMOKE) { console.error('SMOOTH_STARTUP_SMOKE_ERROR: приложение не запущено'); startupSmokeResult(false, undefined, 'приложение не запущено'); app.exit(2); return; }
  console.error('Smooth Music: не удалось запустить приложение.');
  dialog.showErrorBox('Smooth Music', 'Не удалось открыть Smooth Music. Попробуйте запустить приложение ещё раз.');
  app.quit();
});

app.on('window-all-closed', () => app.quit());
app.on('activate', focusMainWindow);
app.on('before-quit', event => {
  if (quittingReady) return;
  event.preventDefault();
  if (quitting) return;
  quitting = true;
  const shutdownDeadline = setTimeout(() => {
    if (STARTUP_SMOKE) startupSmokeResult(false, undefined, 'время завершения истекло');
    quittingReady = true;
    app.exit(0);
  }, 4000);
  (async () => {
    playback?.destroy();
    if (playback) await playback.clear().catch(() => {});
    youtube?.destroy();
    await uiStorage?.flush().catch(() => {});
    if (backend) await backend.close().catch(() => {});
    clearTimeout(shutdownDeadline);
    quittingReady = true;
    app.quit();
  })().catch(() => {
    clearTimeout(shutdownDeadline);
    console.error('Smooth Music: не удалось корректно завершить приложение.');
    quittingReady = true;
    app.quit();
  });
});
