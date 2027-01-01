const { contextBridge, ipcRenderer } = require('electron');

function listen(channel, callback) {
  if (typeof callback !== 'function') throw new TypeError('Callback must be a function.');
  const listener = (_event, value) => callback(value);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
}

async function invoke(channel, ...args) {
  const result = await ipcRenderer.invoke(channel, ...args);
  if (result && typeof result === 'object' && typeof result.__smoothIpcError === 'string') throw new Error(result.__smoothIpcError);
  return result;
}

const uiKeys = ['playlists', 'liked', 'history', 'saved-albums', 'library-tracks', 'settings', 'downloads', 'current-track-id', 'current-track', 'queue', 'queue-tracks', 'volume', 'has-played'];

async function getUiState() {
  const state = await invoke('ui:get-state');
  if (!state || typeof state !== 'object' || Array.isArray(state)) return state;
  let migrated = false;
  // On the first native-storage use, preserve valid legacy localStorage data from
  // this renderer's existing origin. Native values always win; only missing allowed
  // keys are imported, and every value still passes the main-process storage checks.
  for (const key of uiKeys) {
    if (Object.hasOwn(state, key)) continue;
    try {
      const raw = window.localStorage.getItem(`smooth:${key}`);
      if (raw === null) continue;
      const value = JSON.parse(raw);
      await invoke('ui:set-state', key, value);
      state[key] = value;
      migrated = true;
    } catch { /* A malformed, oversized or sensitive legacy item must not block startup. */ }
  }
  return migrated ? invoke('ui:get-state') : state;
}

const bridge = {
  isDesktop: true,
  platform: process.platform,
  login: () => invoke('auth:login'),
  logout: () => invoke('auth:logout'),
  getAuthStatus: () => invoke('auth:status'),
  search: query => invoke('search:query', query),
  getRecommendations: () => invoke('recommendations:get'),
  getLibrary: kind => invoke('library:get', kind),
  getPlaylist: id => invoke('playlist:get', id),
  getWaveBatch: payload => invoke('wave:fetch', payload),
  play: track => invoke('playback:play', track),
  pause: () => invoke('playback:pause'),
  resume: () => invoke('playback:resume'),
  seek: position => invoke('playback:seek', position),
  setVolume: volume => invoke('playback:volume', volume),
  getPlayback: () => invoke('playback:get'),
  getRpcStatus: () => invoke('rpc:status'),
  setRpcSettings: (enabled, clientId, showPaused) => invoke('rpc:settings', enabled, clientId, showPaused),
  updatePresence: (state, enabled, clientId, showPaused) => invoke('rpc:update', state, enabled, clientId, showPaused),
  download: (track, format = 'auto', kind = 'full') => invoke('download:add', track, format, kind),
  getDownloads: () => invoke('download:get'),
  cancelDownload: id => invoke('download:cancel', id),
  scanDownloadsFolder: () => invoke('download:scan'),
  openDownloadFolder: () => invoke('download:open-folder'),
  convertLocalDownload: id => invoke('download:convert-local', id),
  onDownloadLibraryChanged: callback => listen('download:library-changed', callback),
  getUiState,
  setUiState: (key, value) => invoke('ui:set-state', key, value),
  getSettings: () => invoke('settings:get'),
  setSettings: settings => invoke('settings:set', settings),
  chooseDownloadDirectory: () => invoke('settings:download-directory'),
  revealFile: filename => invoke('file:reveal', filename),
  openExternal: url => invoke('external:open', url),
  onAuthChanged: callback => listen('auth:changed', callback),
  onPlaybackChanged: callback => listen('playback:changed', callback),
  onPlaybackTrackEnded: callback => listen('playback:track-ended', callback),
  onDownloadChanged: callback => listen('download:changed', callback),
  // Optional desktop helpers; these do not expose Electron, IPC, cookies or website internals.
  syncLocalPlayback: state => invoke('local:state', state),
  onLocalPlaybackCommand: callback => listen('local:command', callback),
  onRpcChanged: callback => listen('rpc:changed', callback),
  minimizeWindow: () => invoke('window:minimize'),
  toggleMaximizeWindow: () => invoke('window:maximize'),
  closeWindow: () => invoke('window:close'),
  getWindowState: () => invoke('window:state'),
  onWindowStateChanged: callback => listen('window:changed', callback),
};

contextBridge.exposeInMainWorld('smoothDesktop', Object.freeze(bridge));
