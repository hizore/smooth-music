const { app, BrowserWindow, session } = require('electron');
const { evaluate } = require('./evaluate.cjs');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');
const { friendlyError } = require('./validation.cjs');

const MUSIC_ORIGIN = 'https://music.youtube.com';
const MUSIC_PARTITION = 'persist:youtube-music';
const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;
const AUTH_HOST = /^(?:accounts\.google(?:\.[a-z]{2,3}){1,2}|accounts\.youtube\.com|music\.youtube\.com|www\.youtube\.com|youtube\.com|myaccount\.google\.com)$/i;

function safeHttps(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password ? url.href : '';
  } catch { return ''; }
}

function standardUserAgent(value) {
  return String(value || '').replace(/\sElectron\/[^\s]+/g, '').replace(/\sSmooth Music\/[^\s]+/g, '').replace(/\sSmooth-Music\/[^\s]+/g, '').trim();
}

function hostIsMusic(value) {
  try { return new URL(value).hostname === 'music.youtube.com'; } catch { return false; }
}

function authCookie(cookie) {
  return /^(SID|SAPISID|LOGIN_INFO|SIDCC|__Secure-[13]PSID|__Secure-[13]PAPISID)$/.test(cookie.name);
}

function cleanHeader(value) { return typeof value === 'string' && !/[\r\n]/.test(value) ? value : ''; }

function timeoutPromise(promise, milliseconds, message) {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(message)), milliseconds); }),
  ]).finally(() => clearTimeout(timer));
}

function normalWindowOptions() {
  const iconPath = path.join(__dirname, '..', app.isPackaged ? 'dist' : 'public', process.platform === 'win32' ? 'icon.ico' : 'icon.png');
  return {
    width: 1080, height: 820, minWidth: 420, minHeight: 540,
    title: 'YouTube Music — официальный вход', autoHideMenuBar: true,
    backgroundColor: '#10141c',
    ...(fs.existsSync(iconPath) ? { icon: iconPath } : {}),
    webPreferences: {
      partition: MUSIC_PARTITION,
      nodeIntegration: false, contextIsolation: true, sandbox: true,
      webSecurity: true, allowRunningInsecureContent: false,
      backgroundThrottling: false,
    },
  };
}

function installOfficialNavigation(window, { allowLogin = false } = {}) {
  window.webContents.setWindowOpenHandler(({ url }) => {
    const safe = safeHttps(url);
    if (safe && allowLogin && AUTH_HOST.test(new URL(safe).hostname)) window.loadURL(safe).catch(() => {});
    return { action: 'deny' };
  });
  window.webContents.on('will-navigate', (event, url) => {
    let allowed = false;
    try {
      const parsed = new URL(url);
      allowed = parsed.protocol === 'https:' && (parsed.hostname === 'music.youtube.com' || allowLogin && AUTH_HOST.test(parsed.hostname));
    } catch { /* Invalid URL. */ }
    if (!allowed) event.preventDefault();
  });
  window.webContents.on('will-redirect', (event, url) => {
    try {
      if (new URL(url).protocol !== 'https:') event.preventDefault();
    } catch { event.preventDefault(); }
  });
}

async function pageConfigurationScript() {
  const cfg = window.ytcfg;
  const get = key => typeof cfg?.get === 'function' ? cfg.get(key) : undefined;
  const avatar = document.querySelector('#avatar-btn img, ytmusic-nav-bar #right-content img, ytmusic-settings-button img');
  const signInLinks = [...document.querySelectorAll('ytmusic-nav-bar a[href], ytmusic-nav-bar button, ytmusic-nav-bar yt-button-shape')];
  const signInVisible = signInLinks.some(element => {
    const text = (element.innerText || element.getAttribute('aria-label') || '').trim();
    const rect = element.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0 && /^(Войти|Вход|Sign in|Log in)$/i.test(text);
  });
  const rawName = avatar?.getAttribute('alt') || '';
  const visibleName = rawName.replace(/^Photo image of\s+/i, '').trim();
  const nameIsGeneric = /^(?:аватар(?: пользователя)?|ваш аватар|фото профиля|profile (?:photo|picture)|account (?:photo|picture))$/i.test(visibleName);
  const sessionIndex = get('SESSION_INDEX');
  let officialAuth = null;
  try {
    const helper = window.default_yt_music_web?.jh;
    if (typeof helper === 'function') officialAuth = await helper([]);
  } catch { /* The official page has no authenticated helper yet. */ }
  const authAvailable = typeof officialAuth === 'string' ? officialAuth.length > 0 : Boolean(officialAuth?.Authorization || officialAuth?.authorization || officialAuth?.headers?.Authorization);
  return {
    authAvailable,
    isMusic: location.hostname === 'music.youtube.com',
    loggedIn: get('LOGGED_IN') === true,
    loggedInKnown: typeof get('LOGGED_IN') === 'boolean',
    sessionIndex: Number.isFinite(Number(sessionIndex)) ? Number(sessionIndex) : null,
    delegatedSessionId: typeof get('DELEGATED_SESSION_ID') === 'string' ? get('DELEGATED_SESSION_ID') : '',
    apiKey: typeof get('INNERTUBE_API_KEY') === 'string' ? get('INNERTUBE_API_KEY') : '',
    clientVersion: typeof get('INNERTUBE_CLIENT_VERSION') === 'string' ? get('INNERTUBE_CLIENT_VERSION') : '',
    clientName: Number(get('INNERTUBE_CLIENT_NAME')) || 67,
    visitorData: typeof get('VISITOR_DATA') === 'string' ? get('VISITOR_DATA') : '',
    hl: typeof get('HL') === 'string' ? get('HL') : 'ru',
    gl: typeof get('GL') === 'string' ? get('GL') : 'US',
    signInVisible,
    visibleProfile: {
      name: visibleName && !nameIsGeneric && visibleName.length <= 150 ? visibleName : '',
      avatar: avatar?.src || '',
    },
  };
}

class YouTubeSession extends EventEmitter {
  constructor({ helpers }) {
    super();
    this.helpers = helpers;
    this.session = session.fromPartition(MUSIC_PARTITION, { cache: true });
    this.userAgent = standardUserAgent(this.session.getUserAgent());
    this.session.setUserAgent(this.userAgent, 'ru-RU,ru;q=0.9,en-US;q=0.8,en;q=0.7');
    this.proxyReady = this.session.setProxy({ mode: 'system', proxyBypassRules: '<local>' }).catch(() => {});
    this.playerWindow = null;
    this.loginWindow = null;
    this.loadedPromise = null;
    this.playerNeedsReload = false;
    this.authPromise = null;
    this.authTimer = null;
    this.lastAuth = { loggedIn: false, user: null, native: true };
    this.destroyed = false;
    this.cookieListener = (_cookie, cause, removed) => {
      if (!authCookie(_cookie) || this.destroyed) return;
      // Playback can rotate session cookies; only explicit changes/removal should cause an auth check.
      if (removed || cause === 'explicit' || cause === 'overwrite') this.scheduleAuthCheck();
    };
    this.session.cookies.on('changed', this.cookieListener);
  }

  createPlayerWindow() {
    if (this.playerWindow && !this.playerWindow.isDestroyed()) return this.playerWindow;
    this.playerWindow = new BrowserWindow({
      ...normalWindowOptions(), show: false, skipTaskbar: true, focusable: false,
      title: 'Smooth Music — официальный проигрыватель YouTube Music',
      webPreferences: { ...normalWindowOptions().webPreferences, autoplayPolicy: 'no-user-gesture-required' },
    });
    this.playerWindow.webContents.setUserAgent(this.userAgent, 'ru-RU,ru;q=0.9,en-US;q=0.8,en;q=0.7');
    this.playerWindow.webContents.setAudioMuted(false);
    this.playerWindow.webContents.setBackgroundThrottling(false);
    installOfficialNavigation(this.playerWindow);
    this.playerWindow.webContents.session.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
    this.playerWindow.webContents.on('did-finish-load', () => this.scheduleAuthCheck());
    this.playerWindow.webContents.on('render-process-gone', () => this.emit('playerError', 'Проигрыватель YouTube Music остановился. Повторите воспроизведение.'));
    this.playerWindow.on('closed', () => { this.playerWindow = null; this.loadedPromise = null; });
    return this.playerWindow;
  }

  getPlayerWindow() { return this.createPlayerWindow(); }

  async ensureLoaded({ reload = false } = {}) {
    const window = this.createPlayerWindow();
    if (this.playerNeedsReload) reload = true;
    if (this.loadedPromise && !reload) return this.loadedPromise;
    await this.proxyReady;
    if (hostIsMusic(window.webContents.getURL()) && !window.webContents.isLoadingMainFrame() && !reload) {
      const config = await this.readConfig(window);
      if (config.apiKey) return window;
    }
    const promise = (async () => {
      try {
        await timeoutPromise(reload && hostIsMusic(window.webContents.getURL()) ? window.webContents.reload() : window.loadURL(`${MUSIC_ORIGIN}/`), 25_000, 'YouTube Music не ответил вовремя. Проверьте подключение к интернету.');
        const config = await this.readConfig(window);
        if (!config.isMusic || !config.apiKey) throw new Error('YouTube Music не инициализировал официальный клиент.');
        this.playerNeedsReload = false;
        return window;
      } catch (error) {
        throw new Error(`Не удалось открыть официальный YouTube Music: ${error.message}`);
      }
    })();
    this.loadedPromise = promise;
    try { return await promise; } finally { if (this.loadedPromise === promise) this.loadedPromise = null; }
  }

  authWindow() {
    if (this.loginWindow && !this.loginWindow.isDestroyed() && hostIsMusic(this.loginWindow.webContents.getURL()) && !this.loginWindow.webContents.isLoadingMainFrame()) return this.loginWindow;
    return this.getPlayerWindow();
  }

  async readConfig(window) {
    if (!window || window.isDestroyed()) throw new Error('Окно YouTube Music закрыто.');
    return evaluate(window, `(${pageConfigurationScript.toString()})()`, false, 4000);
  }

  buildContext(config, loggedIn = false) {
    return {
      client: {
        clientName: 'WEB_REMIX', clientVersion: config.clientVersion,
        hl: config.hl || 'ru', gl: config.gl || 'US',
        ...(config.visitorData ? { visitorData: config.visitorData } : {}),
        originalUrl: `${MUSIC_ORIGIN}/`,
        platform: 'DESKTOP',
        clientFormFactor: 'UNKNOWN_FORM_FACTOR',
      },
      user: { lockedSafetyMode: false },
      request: { useSsl: true, internalExperimentFlags: [] },
      ...(loggedIn ? { user: { lockedSafetyMode: false } } : {}),
    };
  }

  async authorizationHeader() {
    const cookies = await this.session.cookies.get({ url: MUSIC_ORIGIN });
    const timestamp = Math.floor(Date.now() / 1000);
    const originV2 = `${MUSIC_ORIGIN}|v2|`;
    const parts = [];
    for (const [name, prefix] of [['SAPISID', 'SAPISIDHASH'], ['APISID', 'SAPISIDHASH'], ['__Secure-1PAPISID', 'SAPISID1PHASH'], ['__Secure-3PAPISID', 'SAPISID3PHASH']]) {
      const value = cookies.find(cookie => cookie.name === name)?.value;
      if (value) {
        const digest = createHash('sha1').update(`${timestamp} ${value} ${originV2}`).digest('hex');
        if (!parts.some(part => part.startsWith(`${prefix} `))) parts.push(`${prefix} ${timestamp}_${digest}`);
      }
    }
    return parts.join(' ');
  }

  async fetchJson(window, endpoint, body) {
    if (!['browse', 'account/account_menu', 'search'].includes(endpoint)) throw new Error('Недопустимый запрос YouTube Music.');
    const config = await this.readConfig(window);
    if (!config.isMusic || !/^[A-Za-z0-9_-]{20,200}$/.test(config.apiKey) || !/^[0-9.]{8,40}$/.test(config.clientVersion)) throw new Error('Официальный клиент YouTube Music ещё не готов.');
    const authorization = await this.authorizationHeader();
    const headers = {
      'Content-Type': 'application/json',
      'X-YouTube-Client-Name': '67',
      'X-YouTube-Client-Version': config.clientVersion,
      'X-Origin': MUSIC_ORIGIN,
    };
    if (authorization) headers.Authorization = authorization;
    if (config.visitorData) headers['X-Goog-Visitor-Id'] = cleanHeader(config.visitorData);
    if (Number.isFinite(config.sessionIndex)) headers['X-Goog-AuthUser'] = String(config.sessionIndex);
    if (config.delegatedSessionId) headers['X-Goog-PageId'] = cleanHeader(config.delegatedSessionId);
    const request = {
      endpoint, apiKey: config.apiKey, headers,
      body: { ...body, context: { ...body.context, client: { ...body.context.client, clientVersion: config.clientVersion, ...(config.visitorData ? { visitorData: config.visitorData } : {}) } } },
      origin: MUSIC_ORIGIN,
    };
    return evaluate(window, `(async (request) => {
      try {
        let authorization = request.headers.Authorization;
        let officialAuth = null;
        try {
          const helper = window.default_yt_music_web?.jh;
          if (typeof helper === 'function') officialAuth = await helper([]);
        } catch {}
        if (typeof officialAuth === 'string' && officialAuth) authorization = officialAuth;
        else if (officialAuth?.Authorization || officialAuth?.authorization) authorization = officialAuth.Authorization || officialAuth.authorization;
        else if (officialAuth?.headers?.Authorization) authorization = officialAuth.headers.Authorization;
        if (authorization) request.headers.Authorization = authorization;
        else delete request.headers.Authorization;
        const response = await fetch('/youtubei/v1/' + request.endpoint + '?key=' + encodeURIComponent(request.apiKey) + '&prettyPrint=false', {
          method: 'POST', credentials: 'include', headers: request.headers,
          body: JSON.stringify(request.body), signal: AbortSignal.timeout(20000),
        });
        const text = await response.text();
        let data = null;
        try { data = JSON.parse(text); } catch {}
        return { ok: response.ok, status: response.status, data };
      } catch (error) { return { ok: false, status: 0, error: String(error.message || error) }; }
    })(${JSON.stringify(request)})`, false, 22000);
  }

  async checkAuth({ window, allowMenu = true } = {}) {
    if (this.authPromise) return this.authPromise;
    const promise = (async () => {
      try {
        if (!window || window.isDestroyed()) window = this.authWindow();
        if (!hostIsMusic(window.webContents.getURL())) window = await this.ensureLoaded();
        const config = await this.readConfig(window);
        if (!config.isMusic) throw new Error('Официальная страница YouTube Music не открыта.');
        let account = null;
        let menuError = '';
        if (allowMenu && config.apiKey) {
          const response = await this.fetchJson(window, 'account/account_menu', { context: this.buildContext(config, config.loggedIn) });
          if (response.ok && response.data) account = this.helpers.parseAccountHeader(response.data);
          else menuError = response.status ? `YouTube Music ответил HTTP ${response.status} при проверке аккаунта.` : 'Не удалось проверить данные аккаунта.';
        }
        const profileName = config.visibleProfile?.name || '';
        const profileAvatar = safeHttps(config.visibleProfile?.avatar);
        const visibleUser = profileName || profileAvatar ? { name: profileName || 'Аккаунт Google', ...(profileAvatar ? { avatar: profileAvatar } : {}) } : null;
        const authenticatedSession = config.loggedIn && !config.signInVisible && (config.authAvailable || config.sessionIndex !== null || Boolean(config.delegatedSessionId));
        const loggedIn = Boolean(account) || Boolean(config.loggedIn && !config.signInVisible && (visibleUser || authenticatedSession));
        const user = account || visibleUser || (loggedIn ? { name: 'Аккаунт Google' } : null);
        const status = {
          loggedIn, user: loggedIn ? user : null, native: true,
          ...(!loggedIn && !config.loggedInKnown && !account ? { error: menuError || 'YouTube Music не сообщил состояние входа.' } : {}),
        };
        this.publishAuth(status);
        return status;
      } catch (error) {
        const status = { loggedIn: false, user: null, native: true, error: error.message.slice(0, 500) };
        this.publishAuth(status);
        return status;
      }
    })();
    this.authPromise = promise;
    try { return await promise; } finally { if (this.authPromise === promise) this.authPromise = null; }
  }

  publishAuth(status) {
    if (status.error) status = { ...status, error: friendlyError(status.error, 'Не удалось проверить вход в YouTube Music.') };
    if (status.loggedIn && !this.lastAuth.loggedIn) this.playerNeedsReload = true;
    const changed = JSON.stringify(this.lastAuth) !== JSON.stringify(status);
    this.lastAuth = status;
    if (changed) this.emit('authChanged', { ...status, user: status.user ? { ...status.user } : null });
  }

  scheduleAuthCheck() {
    clearTimeout(this.authTimer);
    if (this.destroyed) return;
    this.authTimer = setTimeout(() => { this.checkAuth().catch(() => {}); }, 900);
    this.authTimer.unref?.();
  }

  async getAuthStatus() {
    await this.ensureLoaded();
    return this.checkAuth();
  }

  async login() {
    if (this.loginPromise) { this.loginWindow?.show(); this.loginWindow?.focus(); return this.loginPromise; }
    const status = await this.getAuthStatus();
    if (status.loggedIn) return status;
    let resolveLogin;
    this.loginPromise = new Promise(resolve => { resolveLogin = resolve; });
    const window = new BrowserWindow({ ...normalWindowOptions(), show: true });
    this.loginWindow = window;
    window.webContents.setUserAgent(this.userAgent, 'ru-RU,ru;q=0.9,en-US;q=0.8,en;q=0.7');
    installOfficialNavigation(window, { allowLogin: true });
    let finished = false;
    let pollTimer;
    let timeout;
    let signInClicked = false;
    let checking = false;
    const finish = result => {
      if (finished) return;
      finished = true;
      clearInterval(pollTimer);
      clearTimeout(timeout);
      if (!window.isDestroyed()) window.close();
      this.loginWindow = null;
      this.loginPromise = null;
      if (result.loggedIn) this.publishAuth(result);
      resolveLogin(result);
    };
    window.on('closed', async () => {
      if (finished) return;
      clearInterval(pollTimer);
      clearTimeout(timeout);
      this.loginWindow = null;
      const current = await this.checkAuth().catch(() => ({ loggedIn: false, user: null, native: true }));
      finish(current.loggedIn ? current : { ...current, error: 'Окно входа закрыто. Аккаунт YouTube Music не подключён.' });
    });
    window.webContents.on('did-finish-load', () => this.scheduleAuthCheck());
    const poll = async () => {
      if (finished || checking || window.isDestroyed() || !hostIsMusic(window.webContents.getURL())) return;
      checking = true;
      try {
        if (!signInClicked) {
          signInClicked = await evaluate(window, `(() => {
            const elements = [...document.querySelectorAll('ytmusic-nav-bar a[href], ytmusic-nav-bar button, ytmusic-nav-bar yt-button-shape')];
            for (const element of elements) {
              const text = (element.innerText || element.getAttribute('aria-label') || '').trim();
              const rect = element.getBoundingClientRect();
              if (rect.width > 0 && rect.height > 0 && /^(Войти|Вход|Sign in|Log in)$/i.test(text)) { element.click(); return true; }
            }
            return false;
          })()`, true, 2500);
        }
        const result = await this.checkAuth({ window });
        if (result.loggedIn) {
          this.publishAuth(result);
          finish(result);
          if (!this.currentPlaybackActive) this.ensureLoaded({ reload: true }).catch(() => {});
        }
      } finally { checking = false; }
    };
    timeout = setTimeout(() => finish({ loggedIn: false, user: null, native: true, error: 'Вход не был завершён за 10 минут. Откройте окно входа ещё раз.' }), 10 * 60_000);
    pollTimer = setInterval(() => poll().catch(() => {}), 1800);
    window.loadURL(`${MUSIC_ORIGIN}/`).then(() => {
      if (!finished) {
        window.show(); window.focus();
        setTimeout(() => poll().catch(() => {}), 900);
      }
    }).catch(error => {
      if (!finished && !/ERR_ABORTED/.test(error.message)) finish({ loggedIn: false, user: null, native: true, error: `Не удалось открыть официальную страницу входа: ${error.message}` });
    });
    return this.loginPromise;
  }

  async logout() {
    this.emit('stopPlayback');
    if (this.loginWindow && !this.loginWindow.isDestroyed()) this.loginWindow.close();
    const window = this.getPlayerWindow();
    await this.ensureLoaded();
    const cookies = await this.session.cookies.get({});
    const relevant = cookies.filter(cookie => {
      const domain = String(cookie.domain || '').replace(/^\./, '');
      return domain === 'youtube.com' || domain.endsWith('.youtube.com') || domain === 'youtu.be' || domain.endsWith('.youtu.be') || domain === 'google.com' || domain.endsWith('.google.com');
    });
    for (const cookie of relevant) {
      const domain = String(cookie.domain || '').replace(/^\./, '');
      const origin = `${cookie.secure === false ? 'http:' : 'https:'}//${domain}${cookie.path || '/'}`;
      await this.session.cookies.remove(origin, cookie.name);
    }
    // No app session, saved playlists, settings, cookies or user data from another partition are cleared.
    await this.ensureLoaded({ reload: true });
    const status = await this.checkAuth({ window });
    if (status.loggedIn) return { loggedIn: true, user: status.user, native: true, error: 'YouTube Music всё ещё сообщает активный вход. Локальные cookie удалены; попробуйте выйти ещё раз.' };
    return { loggedIn: false, user: null, native: true };
  }

  async search(query) {
    if (typeof query !== 'string' || !query.trim() || query.trim().length > 200 || /[\u0000-\u001f]/.test(query)) throw new Error('Поисковый запрос должен содержать от 1 до 200 символов.');
    const window = await this.ensureLoaded();
    const config = await this.readConfig(window);
    const context = this.buildContext(config, this.lastAuth.loggedIn);
    const tracks = [];
    const seenTracks = new Set();
    const playlists = [];
    const seenPlaylists = new Set();
    const seenTokens = new Set();
    let tokens = [];
    for (let page = 0; page < 8; page += 1) {
      const request = page === 0
        ? { context, query: query.trim() }
        : { context, continuation: tokens.shift() };
      const response = await this.fetchJson(window, 'search', request);
      if (!response.ok || !response.data) {
        if (page === 0) throw new Error(response.status === 403 ? 'YouTube Music временно ограничил поиск. Попробуйте позже.' : 'YouTube Music не ответил на поисковый запрос.');
        break;
      }
      const authError = this.helpers.libraryAuthError(response.data);
      if (authError) throw new Error(authError);
      const parsed = this.helpers.collectRenderers(response.data);
      for (const track of parsed.tracks) {
        if (!seenTracks.has(track.videoId)) { seenTracks.add(track.videoId); tracks.push(track); }
      }
      for (const playlist of parsed.playlists) {
        if (!seenPlaylists.has(playlist.id)) { seenPlaylists.add(playlist.id); playlists.push(playlist); }
      }
      tokens = this.helpers.continuationTokens(response.data).filter(token => !seenTokens.has(token));
      if (!tokens.length || tracks.length >= 800) break;
      seenTokens.add(tokens[0]);
    }
    return { tracks: tracks.slice(0, 800), playlists };
  }

  async getRecommendations() {
    try {
      const auth = await this.getAuthStatus();
      if (!auth.loggedIn) return { tracks: [], error: 'Войдите в YouTube Music, чтобы загрузить персональные рекомендации.' };
      const window = await this.ensureLoaded();
      const config = await this.readConfig(window);
      const first = await this.fetchJson(window, 'browse', { context: this.buildContext(config, true), browseId: 'FEmusic_home' });
      if (!first.ok || !first.data) throw new Error('Не удалось загрузить главную страницу YouTube Music.');
      const tracks = [];
      const seenTracks = new Set();
      const seenTokens = new Set();
      let tokens = [];
      const addTracks = data => {
        for (const track of this.helpers.collectRenderers(data).tracks) {
          if (!seenTracks.has(track.videoId)) { seenTracks.add(track.videoId); tracks.push(track); }
        }
      };
      addTracks(first.data);
      tokens = this.helpers.continuationTokens(first.data);
      for (let page = 0; tokens.length && page < 3 && tracks.length < 120; page += 1) {
        const token = tokens.shift();
        if (!token || seenTokens.has(token)) continue;
        seenTokens.add(token);
        const response = await this.fetchJson(window, 'browse', { context: this.buildContext(config, true), continuation: token });
        if (!response.ok || !response.data) break;
        addTracks(response.data);
        for (const next of this.helpers.continuationTokens(response.data)) if (!seenTokens.has(next) && !tokens.includes(next)) tokens.push(next);
      }
      return { tracks: tracks.slice(0, 120) };
    } catch (error) {
      return { tracks: [], error: friendlyError(error, 'Не удалось получить рекомендации YouTube Music.') };
    }
  }

  async createCookieFile(dataDir) {
    if (!this.lastAuth.loggedIn) return null;
    const cookies = await this.session.cookies.get({});
    const googleAuthNames = /^(SID|HSID|SSID|SAPISID|APISID|__Secure-[13]PSID|__Secure-[13]PAPISID)$/;
    const relevant = cookies.filter(cookie => {
      const domain = String(cookie.domain || '').replace(/^\./, '');
      if (domain === 'youtube.com' || domain.endsWith('.youtube.com') || domain === 'youtu.be' || domain.endsWith('.youtu.be')) return true;
      return (domain === 'google.com' || domain.endsWith('.google.com')) && googleAuthNames.test(cookie.name);
    });
    if (!relevant.length) return null;
    const filename = path.join(dataDir, `.youtube-download-${randomUUID()}.cookies`);
    const lines = ['# Netscape HTTP Cookie File', '# Local YouTube Music session; deleted after this download.'];
    for (const cookie of relevant) {
      if (/[\r\n\t]/.test(`${cookie.domain}${cookie.path}${cookie.name}${cookie.value}`)) continue;
      const domain = String(cookie.domain || '');
      const prefix = cookie.httpOnly ? '#HttpOnly_' : '';
      const expires = cookie.session ? 0 : Math.floor(Number(cookie.expirationDate) || 0);
      lines.push(`${prefix}${domain}\t${domain.startsWith('.') ? 'TRUE' : 'FALSE'}\t${cookie.path || '/'}\t${cookie.secure ? 'TRUE' : 'FALSE'}\t${expires}\t${cookie.name}\t${cookie.value}`);
    }
    await fs.promises.mkdir(dataDir, { recursive: true, mode: 0o700 });
    await fs.promises.writeFile(filename, `${lines.join('\n')}\n`, { mode: 0o600 });
    return { file: filename, cleanup: () => fs.promises.rm(filename, { force: true }) };
  }

  async getLibrary(kind) {
    if (!['liked', 'playlists', 'history'].includes(kind)) return { tracks: [], playlists: [], error: 'Неизвестный раздел библиотеки.' };
    const empty = { tracks: [], playlists: [] };
    try {
      const auth = await this.getAuthStatus();
      if (!auth.loggedIn) return { ...empty, error: auth.error || 'Войдите в официальный аккаунт YouTube Music, чтобы загрузить свою библиотеку.' };
      const window = await this.ensureLoaded();
      const config = await this.readConfig(window);
      const browseId = kind === 'liked' ? 'VLLM' : kind === 'playlists' ? 'FEmusic_liked_playlists' : 'FEmusic_history';
      const initial = await this.fetchJson(window, 'browse', { context: this.buildContext(config, true), browseId });
      if (!initial.ok || !initial.data) throw new Error(initial.status === 401 || initial.status === 403 ? 'YouTube Music отклонил доступ к библиотеке. Войдите в аккаунт ещё раз.' : `YouTube Music не загрузил библиотеку${initial.status ? ` (HTTP ${initial.status})` : ''}.`);
      if (initial.data.logged_in === '0') throw new Error('YouTube Music не подтвердил активный вход. Войдите в аккаунт ещё раз.');
      const authError = this.helpers.libraryAuthError(initial.data);
      if (authError) throw new Error(authError);
      const parsed = this.helpers.collectRenderers(initial.data);
      const tracks = [...parsed.tracks];
      const playlists = [...parsed.playlists];
      const seenTracks = new Set(tracks.map(track => track.videoId));
      const seenPlaylists = new Set(playlists.map(playlist => playlist.id));
      const tokens = this.helpers.continuationTokens(initial.data);
      const seenTokens = new Set();
      let continuationError = '';
      for (let page = 0; tokens.length && page < 12; page += 1) {
        const token = tokens.shift();
        if (!token || seenTokens.has(token)) continue;
        seenTokens.add(token);
        const response = await this.fetchJson(window, 'browse', { context: this.buildContext(config, true), continuation: token });
        if (!response.ok || !response.data) { continuationError = 'YouTube Music не загрузил продолжение библиотеки.'; break; }
        const extra = this.helpers.collectRenderers(response.data);
        for (const track of extra.tracks) if (!seenTracks.has(track.videoId)) { tracks.push(track); seenTracks.add(track.videoId); }
        for (const playlist of extra.playlists) if (!seenPlaylists.has(playlist.id)) { playlists.push(playlist); seenPlaylists.add(playlist.id); }
        for (const nextToken of this.helpers.continuationTokens(response.data)) if (!seenTokens.has(nextToken) && !tokens.includes(nextToken)) tokens.push(nextToken);
        if (tracks.length >= 2000 || playlists.length >= 100 || tokens.length > 100) { continuationError = 'Библиотека очень большая: загружена её начальная часть.'; break; }
      }
      if (kind === 'playlists') {
        let failed = 0;
        let index = 0;
        const details = playlists.slice(0, 40);
        const worker = async () => {
          while (index < details.length) {
            const playlist = details[index++];
            try {
              const id = playlist.id.startsWith('VL') ? playlist.id : `VL${playlist.id}`;
              const response = await this.fetchJson(window, 'browse', { context: this.buildContext(config, true), browseId: id });
              if (!response.ok || !response.data) throw new Error('Playlist browse failed');
              const detail = this.helpers.collectRenderers(response.data);
              playlist.trackIds = [...new Set([...playlist.trackIds, ...detail.tracks.map(track => track.videoId)])];
              for (const track of detail.tracks) if (!seenTracks.has(track.videoId)) { tracks.push(track); seenTracks.add(track.videoId); }
            } catch { failed += 1; }
          }
        };
        await Promise.all(Array.from({ length: Math.min(3, details.length) }, worker));
        if (failed) continuationError ||= `Не удалось загрузить треки для ${failed} плейлистов. Остальные плейлисты получены от YouTube Music.`;
        if (playlists.length > details.length) continuationError ||= `Загружены треки первых ${details.length} плейлистов. Остальные плейлисты показаны без развёрнутых треков.`;
        if (tracks.length > 4000) { tracks.length = 4000; continuationError ||= 'Библиотека очень большая: показаны первые 4000 треков.'; }
      }
      if (kind === 'history') continuationError ||= this.helpers.libraryHistoryNotice(initial.data) || '';
      return { tracks, playlists: kind === 'playlists' ? playlists : [], ...(continuationError ? { error: continuationError } : {}) };
    } catch (error) {
      return { ...empty, error: `Не удалось загрузить библиотеку YouTube Music: ${error.message}` };
    }
  }

  async getPlaylist(id) {
    if (typeof id !== 'string' || !/^[A-Za-z0-9_-]{1,200}$/.test(id) || id.startsWith('FE')) return { tracks: [], error: 'Некорректный идентификатор плейлиста YouTube.' };
    if (id.startsWith('RD') && this.helpers.fetchPublicPlaylist) {
      try { return await this.helpers.fetchPublicPlaylist(id); }
      catch (error) { return { tracks: [], error: friendlyError(error, 'Не удалось загрузить микс YouTube Music.') }; }
    }
    try {
      const auth = await this.getAuthStatus();
      const window = await this.ensureLoaded();
      const config = await this.readConfig(window);
      const browseId = id.startsWith('VL') ? id : `VL${id}`;
      const initial = await this.fetchJson(window, 'browse', { context: this.buildContext(config, auth.loggedIn), browseId });
      if (!initial.ok || !initial.data) throw new Error('YouTube Music не загрузил этот плейлист.');
      if (this.helpers.libraryAuthError(initial.data)) throw new Error('Для этого плейлиста нужен официальный вход в YouTube Music.');
      const parsed = this.helpers.collectRenderers(initial.data);
      const tracks = [...parsed.tracks];
      const seen = new Set(tracks.map(track => track.videoId));
      const tokens = this.helpers.continuationTokens(initial.data);
      const seenTokens = new Set();
      for (let page = 0; tokens.length && page < 12; page += 1) {
        const continuation = tokens.shift();
        if (!continuation || seenTokens.has(continuation)) continue;
        seenTokens.add(continuation);
        const response = await this.fetchJson(window, 'browse', { context: this.buildContext(config, auth.loggedIn), continuation });
        if (!response.ok || !response.data) throw new Error('YouTube Music не загрузил продолжение плейлиста.');
        const extra = this.helpers.collectRenderers(response.data);
        for (const track of extra.tracks) if (!seen.has(track.videoId)) { tracks.push(track); seen.add(track.videoId); }
        for (const token of this.helpers.continuationTokens(response.data)) if (!seenTokens.has(token) && !tokens.includes(token)) tokens.push(token);
        if (tracks.length >= 2000) return { tracks, error: 'Показаны первые 2000 треков этого плейлиста.' };
      }
      const playlist = this.helpers.parsePlaylistHeader(initial.data, id.startsWith('VL') ? id.slice(2) : id);
      if (!tracks.length && !playlist) throw new Error('Плейлист не найден, закрыт или требует входа.');
      if (playlist) playlist.trackIds = tracks.map(track => track.videoId);
      return { tracks, ...(playlist ? { playlist } : {}) };
    } catch (error) {
      return { tracks: [], error: friendlyError(error, 'Не удалось загрузить плейлист YouTube Music. Войдите в аккаунт и попробуйте ещё раз.') };
    }
  }

  destroy() {
    this.destroyed = true;
    clearTimeout(this.authTimer);
    this.session.cookies.removeListener('changed', this.cookieListener);
    if (this.loginWindow && !this.loginWindow.isDestroyed()) this.loginWindow.destroy();
    if (this.playerWindow && !this.playerWindow.isDestroyed()) this.playerWindow.destroy();
  }
}

module.exports = { YouTubeSession, MUSIC_PARTITION, MUSIC_ORIGIN, standardUserAgent, safeHttps, installOfficialNavigation };
