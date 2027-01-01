import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { searchYouTubeMusic, fetchPublicPlaylist, fetchWaveBatch } from './youtube.mjs';
import { Downloader, audioMimeForFile } from './downloader.mjs';
import { PresenceService, VERIFIED_YOUTUBE_MUSIC_CLIENT_ID } from './presence.mjs';
import { SettingsStore, defaultDataDir } from './settings.mjs';
import { StreamResolver } from './streams.mjs';
import { LocalAudioConverter } from './local-audio.mjs';
import {
  ServiceError, asMessage, publicError, validateVideoId, validateLibraryKind, validateDownloadKind, validatePlaylistId,
} from './common.mjs';

const projectDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const version = (() => {
  try { return JSON.parse(fs.readFileSync(path.join(projectDir, 'package.json'), 'utf8')).version; } catch { return '1.0.0'; }
})();

export function isLocalOrigin(value, allowedOrigins = []) {
  if (!value) return true;
  try {
    const url = new URL(value);
    if (allowedOrigins.includes(url.origin) && ['http:', 'https:'].includes(url.protocol)) return true;
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return false;
    const hostname = url.hostname.toLowerCase();
    return hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '[::1]' || hostname === '::1' || hostname === '0.0.0.0';
  } catch { return false; }
}

function validatedHost(host) {
  if (!['127.0.0.1', 'localhost', '::1', '0.0.0.0'].includes(host)) throw new Error('SMOOTH_API_HOST must be 127.0.0.1, localhost, ::1 or 0.0.0.0.');
  return host;
}

export function createServices({ dataDir, settingsDefaults, cookieProvider, fileUrl, presenceFactory, previewSourceProvider, previewLocalOrigin, publicDir, desktop = false, production = false } = {}) {
  dataDir ||= desktop ? defaultDataDir() : path.join(defaultDataDir(), 'web');
  const defaults = { playbackSource: desktop ? 'youtube' : 'preview', showPaused: false, ...settingsDefaults };
  const settings = new SettingsStore(dataDir, defaults);
  const rpcClientId = settings.get().rpcClientId || process.env.DISCORD_CLIENT_ID?.trim() || VERIFIED_YOUTUBE_MUSIC_CLIENT_ID;
  const rpcEnabled = settings.get().rpcEnabled || process.env.SMOOTH_DISCORD_RPC_ENABLED === 'true';
  const presence = presenceFactory ? presenceFactory({ clientId: rpcClientId, enabled: rpcEnabled, showPaused: settings.get().showPaused })
    : new PresenceService({ clientId: rpcClientId, enabled: rpcEnabled, showPaused: settings.get().showPaused });
  const downloads = new Downloader({ dataDir, downloadDirectory: settings.get().downloadDirectory, cookieProvider, fileUrl, previewSourceProvider, previewLocalOrigin, publicDir: publicDir || path.join(projectDir, production ? 'dist' : 'public') });
  if (settings.get().downloadDirectory) downloads.setDownloadDirectory(settings.get().downloadDirectory).catch(() => {});
  const streams = new StreamResolver(dataDir);
  const localAudio = new LocalAudioConverter({ dataDir });
  return {
    settings, presence, downloads, streams, localAudio,
    async close() { await Promise.allSettled([downloads.destroy(), presence.destroy(), localAudio.close()]); },
  };
}

export function createApp({ services = createServices(), production = false, distDir = path.join(projectDir, 'dist'), allowedOrigins = [], desktop = false, libraryProvider, authProvider, playlistProvider = fetchPublicPlaylist, searchProvider = searchYouTubeMusic } = {}) {
  const app = express();
  app.disable('x-powered-by');
  const configuredOrigins = (process.env.SMOOTH_ALLOWED_ORIGINS || '').split(',').map(value => value.trim()).filter(Boolean);
  const origins = [...allowedOrigins, ...configuredOrigins];
  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    const origin = req.headers.origin;
    if (origin && !isLocalOrigin(origin, origins)) {
      res.status(403).json({ error: 'Доступ к локальному API с этого сайта запрещён.' });
      return;
    }
    if (origin) {
      res.setHeader('Access-Control-Allow-Origin', new URL(origin).origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
      res.setHeader('Access-Control-Max-Age', '600');
    }
    if (req.method === 'OPTIONS') { res.status(204).end(); return; }
    if (['POST', 'DELETE', 'PUT', 'PATCH'].includes(req.method) && req.headers['sec-fetch-site'] === 'cross-site' && !origin) {
      res.status(403).json({ error: 'Межсайтовый запрос к локальному API запрещён.' });
      return;
    }
    next();
  });
  // Only this app's public audio directory is exposed; no arbitrary filesystem route exists.
  const audioDir = path.join(production ? distDir : path.join(projectDir, 'public'), 'audio');
  app.use('/audio', express.static(audioDir, { dotfiles: 'deny', index: false, fallthrough: true }));
  app.use('/api', express.json({ limit: '64kb', strict: true }));
  app.use('/api', (req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });

  app.get('/api/health', async (_req, res, next) => {
    try {
      const dependencies = await services.downloads.dependencyStatus();
      res.json({
        ok: true, status: 'ok', name: 'Smooth Music', version,
        native: desktop, youtube: 'YouTube Music Innertube',
        features: { search: true, downloads: true, officialLogin: desktop, library: desktop },
        ytDlp: { available: dependencies.ytDlp, version: dependencies.ytDlpVersion || null },
        ffmpeg: { available: dependencies.ffmpeg },
        rpc: services.presence.status(),
      });
    } catch (error) { next(error); }
  });

  app.get('/api/search', async (req, res, next) => {
    try {
      const result = await searchProvider(req.query.q);
      res.json({ tracks: Array.isArray(result) ? result : result.tracks || [], playlists: Array.isArray(result?.playlists) ? result.playlists : [], source: 'youtube-music' });
    } catch (error) {
      const status = error instanceof ServiceError ? error.status : 502;
      res.status(status).json({ tracks: [], error: publicError(error, 'YouTube Music временно недоступен. Попробуйте позже.').error });
    }
  });

  app.get('/api/auth', async (_req, res, next) => {
    try {
      if (authProvider) res.json(await authProvider());
      else res.json({ loggedIn: false, user: null, native: false, error: 'Официальный вход через Google доступен в настольном приложении. В веб-версии OAuth не настроен.' });
    } catch (error) { next(error); }
  });

  app.get('/api/library/:kind', async (req, res, next) => {
    try {
      const kind = validateLibraryKind(req.params.kind);
      if (!libraryProvider) {
        res.json({ tracks: [], playlists: [], native: false, error: 'Библиотека YouTube Music доступна после официального входа в настольном приложении. В веб-версии OAuth не настроен.' });
        return;
      }
      res.json(await libraryProvider(kind));
    } catch (error) { next(error); }
  });

  app.get('/api/playlist/:id', async (req, res) => {
    try { res.json(await playlistProvider(validatePlaylistId(req.params.id))); }
    catch (error) { res.status(error instanceof ServiceError ? error.status : 502).json({ tracks: [], error: publicError(error, 'Не удалось загрузить публичный плейлист YouTube Music.').error }); }
  });

  app.post('/api/wave', async (req, res, next) => {
    try {
      const body = req.body && typeof req.body === 'object' ? req.body : {};
      const payload = {
        videoId: typeof body.videoId === 'string' ? body.videoId : '',
        title: typeof body.title === 'string' ? body.title.slice(0, 300) : '',
        artist: typeof body.artist === 'string' ? body.artist.slice(0, 200) : '',
        continuation: typeof body.continuation === 'string' ? body.continuation.slice(0, 10_000) : '',
        excludeIds: Array.isArray(body.excludeIds) ? body.excludeIds.filter(item => typeof item === 'string').slice(0, 600) : [],
      };
      res.json(await fetchWaveBatch(payload));
    } catch (error) { next(error); }
  });

  app.get('/api/downloads', (_req, res) => { res.json(services.downloads.list()); });
  app.post('/api/downloads', async (req, res, next) => {
    try {
      const { track, format = 'auto', kind = 'full' } = req.body || {};
      const download = await services.downloads.add(track, format, validateDownloadKind(kind));
      res.status(download.status === 'completed' ? 200 : 202).json(download);
    } catch (error) { next(error); }
  });
  app.delete('/api/downloads/:id', async (req, res, next) => {
    try {
      await services.downloads.cancel(req.params.id);
      res.json({ ok: true, downloads: services.downloads.list() });
    } catch (error) { next(error); }
  });
  const sendDownloadedFile = (req, res, next) => {
    try {
      const { item, filename } = services.downloads.getFile(req.params.id);
      res.type(audioMimeForFile(filename));
      res.sendFile(filename, { dotfiles: 'deny', acceptRanges: true });
    } catch (error) { next(error); }
  };
  app.get('/api/downloads/file/:id', sendDownloadedFile);
  app.get('/api/downloads/:id/file', sendDownloadedFile);

  const sendDownloadedCover = async (req, res, next) => {
    try {
      const cover = await services.downloads.getCoverFile(req.params.id);
      if (!cover) { res.status(404).end(); return; }
      res.type('image/jpeg');
      res.sendFile(cover, { dotfiles: 'deny', maxAge: '1h' });
    } catch (error) { next(error); }
  };
  app.get('/api/downloads/file/:id/cover', sendDownloadedCover);
  app.get('/api/downloads/:id/cover', sendDownloadedCover);

  app.get('/api/downloads-folder', (_req, res) => {
    res.json({ directory: services.downloads.getDownloadDirectory(), downloads: services.downloads.list() });
  });
  app.post('/api/downloads-scan', async (_req, res, next) => {
    try {
      const downloads = await services.downloads.scanDownloadDirectory({ waitForMetadata: true });
      res.json({ directory: services.downloads.getDownloadDirectory(), downloads });
    } catch (error) { next(error); }
  });
  app.post('/api/local-audio/convert-item', async (req, res, next) => {
    try {
      const { filename } = services.downloads.getFile(req.body?.id);
      const converted = await services.localAudio.convertFilePath(filename);
      const origin = `${req.protocol}://${req.get('host')}`;
      res.json({ url: `${origin}${converted.url}`, duration: converted.duration });
    } catch (error) { next(error); }
  });

  // Local-only binary body converter for audio formats Chromium cannot decode by itself.
  app.post('/api/local-audio/convert', express.raw({ type: () => true, limit: '512mb' }), async (req, res, next) => {
    try {
      if (!Buffer.isBuffer(req.body)) throw new ServiceError('Ожидался аудиофайл.', 400);
      const name = typeof req.query.name === 'string' ? req.query.name.slice(0, 300) : '';
      const result = await services.localAudio.convert(req.body, name);
      res.json(result);
    } catch (error) { next(error); }
  });
  app.get('/api/local-audio/file/:id', (req, res, next) => {
    try {
      const item = services.localAudio.getFile(req.params.id);
      res.type('audio/mp4');
      res.sendFile(item.filePath, { dotfiles: 'deny', acceptRanges: true });
    } catch (error) { next(error); }
  });

  app.get('/api/stream/:videoId', async (req, res, next) => {
    try {
      validateVideoId(req.params.videoId);
      const resolved = await services.streams.resolve(req.params.videoId);
      if (req.query.redirect === '1') res.redirect(302, resolved.url);
      else res.json(resolved);
    } catch (error) { next(error); }
  });

  app.get('/api/rpc', (_req, res) => { res.json(services.presence.status()); });
  app.post('/api/rpc', async (req, res, next) => {
    try {
      const body = req.body || {};
      if (typeof body.enabled !== 'boolean' || typeof body.clientId !== 'string' || typeof body.showPaused !== 'boolean') {
        throw new ServiceError('Укажите enabled, clientId и showPaused.');
      }
      if (body.enabled && body.clientId.trim() && !/^\d{17,20}$/.test(body.clientId.trim())) {
        throw new ServiceError('Discord Client ID — число из 17–20 цифр.');
      }
      const state = Object.hasOwn(body, 'state') ? body.state : undefined;
      const next = await services.presence.setSettings(body.enabled, body.clientId, body.showPaused);
      if (state !== undefined) await services.presence.update(state);
      services.settings.set({ rpcEnabled: body.enabled, rpcClientId: body.clientId, showPaused: body.showPaused }).catch(() => {});
      res.json(services.presence.status());
    } catch (error) { next(error); }
  });

  app.use('/api', (_req, res) => { res.status(404).json({ error: 'API-метод не найден.' }); });
  // Native dev and packaged builds must serve the same local preview assets.
  app.use('/audio', express.static(path.join(projectDir, 'public', 'audio'), { dotfiles: 'deny', index: false, fallthrough: false, maxAge: '1h' }));
  if (production) {
    const root = path.resolve(distDir);
    app.use(express.static(root, { dotfiles: 'deny', index: false, fallthrough: true }));
    app.get('/{*path}', (req, res, next) => {
      if (path.extname(req.path)) { res.status(404).type('text/plain').send('Файл не найден.'); return; }
      res.sendFile(path.join(root, 'index.html'), { dotfiles: 'deny' }, error => {
        if (error) res.status(503).type('text/plain').send('Сначала выполните npm run build. Собранное приложение не найдено.');
      });
    });
  } else {
    app.get('/', (_req, res) => { res.json({ name: 'Smooth Music API', status: 'ok', frontend: 'http://localhost:5173' }); });
  }
  app.use((error, _req, res, _next) => {
    if (res.headersSent) return;
    const status = error instanceof ServiceError ? error.status : error.type === 'entity.too.large' ? 413 : error.status || 500;
    const message = error instanceof ServiceError ? error.message : error.type === 'entity.parse.failed' ? 'Некорректный JSON.' : status === 404 ? 'Файл не найден.' : 'Не удалось выполнить запрос.';
    res.status(status).json({ error: message });
  });
  return app;
}

export async function startServer(options = {}) {
  const host = validatedHost(options.host || process.env.SMOOTH_API_HOST || '127.0.0.1');
  const port = options.port ?? (Number(process.env.SMOOTH_API_PORT || 3001));
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error('SMOOTH_API_PORT must be between 0 and 65535.');
  const services = options.services || createServices({ ...options, desktop: options.desktop === true });
  const app = createApp({ ...options, services });
  const server = http.createServer(app);
  server.requestTimeout = 30_000;
  server.headersTimeout = 15_000;
  server.keepAliveTimeout = 5000;
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => { server.removeListener('error', reject); resolve(); });
  });
  const address = server.address();
  const publicHost = host === '::1' ? '[::1]' : host === '0.0.0.0' ? '127.0.0.1' : host;
  const url = `http://${publicHost}:${address.port}`;
  services.downloads.startFolderWatch?.();
  return {
    app, server, services, url,
    async close() {
      await Promise.allSettled([
        new Promise(resolve => { server.close(resolve); server.closeIdleConnections?.(); }),
        services.close(),
      ]);
    },
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const production = process.argv.includes('--production');
  startServer({ production }).then(result => {
    console.log(`Smooth Music API: ${result.url}${production ? ' (production)' : ' (development)'}`);
    let closing = false;
    const close = async () => {
      if (closing) return;
      closing = true;
      await result.close();
      process.exit(0);
    };
    process.once('SIGINT', close);
    process.once('SIGTERM', close);
  }).catch(error => {
    console.error(`Smooth Music: ${asMessage(error, 'Не удалось запустить локальный API.')}`);
    process.exitCode = 1;
  });
}
