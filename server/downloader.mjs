import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { EventEmitter } from 'node:events';
import { randomUUID, createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import {
  ServiceError, text, validateDownloadId, validateFormat, validateTrack, validateDownloadKind,
  sanitizeFilename, isWithinDirectory, asMessage,
} from './common.mjs';
import { ensureYtDlp, ensureFfmpeg, findYtDlp, findFfmpeg, findJsRuntime, findExecutable, runCapture, firefoxCookiesAvailable } from './binaries.mjs';
import { getSystemProxy, proxyFetch } from './network.mjs';
import { resolvePreviewSource, probeAudioDuration, convertPreview, trustedPreviewUrl } from './previews.mjs';
import { fileURLToPath } from 'node:url';

const projectDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const ALLOWED_AUDIO_EXTS = new Set(['.mp3', '.m4a', '.ogg', '.oga', '.opus', '.flac', '.wav', '.webm', '.aac']);
// Every audio extension the folder scanner recognizes. Formats Chromium cannot decode natively
// (WMA, APE, AC-3, AIFF, WV, MKA) are converted on-the-fly by FFmpeg on first play.
export const SCANNABLE_AUDIO_EXTS = new Set([
  ...ALLOWED_AUDIO_EXTS, '.m4b', '.mp4', '.weba', '.wma', '.aiff', '.aif', '.ape', '.ac3', '.wv', '.mka', '.alac', '.amr',
]);
export const CHROMIUM_DIRECT_FORMATS = new Set(['mp3', 'm4a', 'm4b', 'mp4', 'aac', 'ogg', 'oga', 'opus', 'flac', 'wav', 'webm', 'weba']);

export function audioMimeForFile(filename) {
  const ext = path.extname(filename || '').toLowerCase();
  const map = {
    '.mp3': 'audio/mpeg', '.m4a': 'audio/mp4', '.m4b': 'audio/mp4', '.mp4': 'audio/mp4', '.aac': 'audio/aac',
    '.ogg': 'audio/ogg', '.oga': 'audio/ogg', '.opus': 'audio/ogg', '.flac': 'audio/flac', '.wav': 'audio/wav',
    '.webm': 'audio/webm', '.weba': 'audio/webm', '.wma': 'audio/x-ms-wma', '.aiff': 'audio/aiff', '.aif': 'audio/aiff',
    '.ape': 'audio/x-ape', '.ac3': 'audio/ac3', '.wv': 'audio/x-wavpack', '.mka': 'audio/x-matroska', '.alac': 'audio/mp4', '.amr': 'audio/amr',
  };
  return map[ext] || 'audio/mp4';
}

export function parseAudioFilename(filename) {
  let base = path.basename(filename || '', path.extname(filename || '')).trim();
  // Strip leading track numbers such as "01. ", "01 - ", "01_".
  base = base.replace(/^\s*\d{1,3}\s*[.\-_)\]]+\s*/, '').trim() || base;
  const split = base.split(/\s+[-–—]\s+/);
  if (split.length >= 2) {
    const artist = text(split.shift(), 200);
    const title = text(split.join(' - '), 280);
    if (artist && title) return { title, artist };
  }
  return { title: text(base, 280) || 'Локальный аудиофайл', artist: '' };
}

const pathKeyOf = value => process.platform === 'win32' ? path.resolve(value).toLowerCase() : path.resolve(value);
const localIdForPath = key => `local-${createHash('sha1').update(key).digest('hex').slice(0, 20)}`;

export function defaultDownloadDirectory(dataDir) {
  return path.join(dataDir || path.join(os.homedir(), 'Music', 'Smooth Music'), 'downloads');
}

function restoredItem(value) {
  if (!value || typeof value !== 'object' || typeof value.id !== 'string' || typeof value.title !== 'string') return null;
  try {
    const format = typeof value.format === 'string' && /^[a-z0-9]{2,5}$/.test(value.format) ? value.format : 'auto';
    return {
      id: validateDownloadId(value.id),
      trackId: text(value.trackId, 100),
      title: text(value.title, 300),
      artist: text(value.artist, 300),
      cover: typeof value.cover === 'string' && value.cover.startsWith('https://') ? value.cover.slice(0, 2048) : '',
      progress: Math.max(0, Math.min(100, Number(value.progress) || 0)),
      status: ['queued', 'downloading', 'completed', 'error', 'cancelled'].includes(value.status) ? value.status : 'error',
      createdAt: Number.isFinite(value.createdAt) ? value.createdAt : Date.now(),
      sourceVideoId: typeof value.sourceVideoId === 'string' && /^[A-Za-z0-9_-]{11}$/.test(value.sourceVideoId) ? value.sourceVideoId : undefined,
      sourceKind: value.sourceKind === 'preview' || value.isPreview === true ? 'preview' : 'full',
      isPreview: value.sourceKind === 'preview' || value.isPreview === true,
      duration: Number.isFinite(value.duration) && value.duration > 0 ? Math.min(86_400, value.duration) : undefined,
      filePath: typeof value.filePath === 'string' ? path.resolve(value.filePath) : undefined,
      error: text(value.error, 600) || undefined,
      format,
    };
  } catch { return null; }
}

export function downloadErrorMessage(stderr) {
  const message = String(stderr || '');
  if (/ffmpeg|ffprobe/i.test(message) && /not installed|not found|unavailable/i.test(message)) return 'Для обработки аудио нужен ffmpeg. Установите его и повторите загрузку.';
  if (/sign in|login|log in|confirm your age|age.restricted|private video|members.only|members-only|join this channel/i.test(message)) return 'YouTube требует вход для этого видео. Войдите в официальный аккаунт в приложении и попробуйте снова.';
  if (/confirm you(?:'|’)re not a bot|not a bot|automated requests/i.test(message)) return 'YouTube временно просит подтвердить вход или ограничил автоматические запросы. Откройте YouTube Music в приложении и попробуйте позже.';
  if (/not available in your country|geo.restricted|geo restriction/i.test(message)) return 'Видео недоступно в вашем регионе.';
  if (/video unavailable|video is unavailable|has been removed|does not exist/i.test(message)) return 'Это видео удалено или недоступно на YouTube.';
  if (/http error 429|too many requests/i.test(message)) return 'YouTube временно ограничил запросы. Попробуйте позже.';
  if (/timed out|timeout|network is unreachable|unable to download webpage|unable to connect|getaddrinfo/i.test(message)) return 'Не удалось связаться с YouTube. Проверьте подключение к интернету.';
  if (/file is larger than max-filesize|larger than max|max.filesize/i.test(message)) return 'Аудиофайл слишком большой (более 512 МБ).';
  if (/no supported javascript runtime|javascript runtime.*deprecated|unable to find.*deno/i.test(message)) return 'Для расшифровки форматов YouTube нужен Node.js. Установите Node.js (nodejs.org) и повторите попытку.';
  if (/unsupported url/i.test(message)) return 'Эта ссылка не поддерживается загрузчиком.';
  if (/no video formats|requested format is not available|formats are missing|only images are available/i.test(message)) return 'YouTube не отдал аудиоформаты без проверки сессии. Войдите в Google в приложении (или в YouTube Music в Firefox) и повторите загрузку.';
  const lastLine = message.split(/\r?\n/).map(line => line.trim()).filter(Boolean).pop();
  return lastLine && /[А-Яа-яЁё]/.test(lastLine) && !/cookie|authorization|token|password|(?:[A-Za-z]:[\\/]|\/(?:Users|home|tmp)\/)/i.test(lastLine) ? lastLine.replace(/^ERROR:\s*/i, '').slice(0, 450) : 'yt-dlp не смог скачать этот трек. Попробуйте ещё раз позже.';
}

export class Downloader extends EventEmitter {
  constructor({ dataDir, downloadDirectory, fileUrl, coverUrl, cookieProvider, sourceUrlProvider, publicDir, previewSourceProvider, previewLocalOrigin } = {}) {
    super();
    if (!dataDir) throw new Error('Downloader requires a private data directory.');
    this.dataDir = path.resolve(dataDir);
    this.downloadDirectory = path.resolve(downloadDirectory || defaultDownloadDirectory(this.dataDir));
    this.historyFile = path.join(this.dataDir, 'downloads.json');
    this.fileUrl = fileUrl || (item => `/api/downloads/file/${encodeURIComponent(item.id)}`);
    this.coverUrlFn = coverUrl || (item => `/api/downloads/${encodeURIComponent(item.id)}/cover`);
    this.cookieProvider = cookieProvider;
    // Trusted internal test/configuration hook. HTTP callers can only supply a validated YouTube videoId.
    this.sourceUrlProvider = sourceUrlProvider || (track => `https://www.youtube.com/watch?v=${track.videoId}`);
    this.publicDir = path.resolve(publicDir || path.join(projectDir, 'public'));
    this.previewSourceProvider = previewSourceProvider;
    this.previewLocalOrigin = previewLocalOrigin;
    this.items = new Map();
    this.allowedDirectories = new Set([this.downloadDirectory]);
    this.queue = [];
    this.current = null;
    this.persistChain = Promise.resolve();
    this.destroyed = false;
    this.dependencyCache = null;
    // Folder auto-discovery state
    this.metaCacheFile = path.join(this.dataDir, 'local-library-meta.json');
    this.metaCache = new Map();
    this.fileSignatures = new Map();
    this.coverInFlight = new Map();
    this.watcher = null;
    this.watchTimer = null;
    this.watchPollTimer = null;
    this.metaSaveTimer = null;
    this.libraryEmitTimer = null;
    this.scanPromise = null;
    this.scanAgain = false;
    this.folderWatchStarted = false;
    this.loadMetaCache();
    this.restore();
  }

  loadMetaCache() {
    try {
      const parsed = JSON.parse(fs.readFileSync(this.metaCacheFile, 'utf8'));
      if (parsed && typeof parsed === 'object' && parsed.files && typeof parsed.files === 'object') {
        for (const [key, value] of Object.entries(parsed.files).slice(0, 6000)) {
          if (value && typeof value === 'object') this.metaCache.set(key, value);
        }
      }
    } catch { /* First run or unreadable cache — probe on demand. */ }
  }

  scheduleMetaSave() {
    if (this.metaSaveTimer || this.destroyed) return;
    this.metaSaveTimer = setTimeout(async () => {
      this.metaSaveTimer = null;
      if (this.destroyed) return;
      try {
        while (this.metaCache.size > 8000) this.metaCache.delete(this.metaCache.keys().next().value);
        await fs.promises.mkdir(this.dataDir, { recursive: true, mode: 0o700 });
        const entries = {};
        for (const [key, value] of this.metaCache) entries[key] = value;
        const tmp = `${this.metaCacheFile}.${process.pid}.tmp`;
        await fs.promises.writeFile(tmp, JSON.stringify({ version: 1, files: entries }), { mode: 0o600 });
        await fs.promises.rename(tmp, this.metaCacheFile);
      } catch { /* Metadata cache is an optimization only. */ }
    }, 1500);
    this.metaSaveTimer.unref?.();
  }

  emitLibraryChanged() {
    if (this.destroyed) return;
    if (this.libraryEmitTimer) clearTimeout(this.libraryEmitTimer);
    this.libraryEmitTimer = setTimeout(() => {
      this.libraryEmitTimer = null;
      if (!this.destroyed) this.emit('library-changed', this.list());
    }, 180);
    this.libraryEmitTimer.unref?.();
  }

  restore() {
    let parsed;
    try { parsed = JSON.parse(fs.readFileSync(this.historyFile, 'utf8')); } catch { return; }
    if (!parsed || typeof parsed !== 'object') return;
    if (Array.isArray(parsed.allowedDirectories)) {
      for (const directory of parsed.allowedDirectories.slice(0, 100)) {
        if (typeof directory === 'string' && directory.length <= 1000 && path.isAbsolute(directory)) this.allowedDirectories.add(path.resolve(directory));
      }
    }
    for (const raw of (Array.isArray(parsed.downloads) ? parsed.downloads : []).slice(0, 2000)) {
      if (raw && raw.discovered === true) continue;
      const item = restoredItem(raw);
      if (!item || this.items.has(item.id)) continue;
      if (item.filePath && !this.allowedDirectories.has(path.dirname(item.filePath))) {
        item.filePath = undefined;
        if (item.status === 'completed') { item.status = 'error'; item.error = 'Сохранённый файл находится вне папки загрузок.'; }
      }
      if (item.status === 'completed' && (!item.filePath || !fs.existsSync(item.filePath))) {
        item.status = 'error';
        item.error = 'Скачанный файл был перемещён или удалён.';
      }
      if (item.status === 'queued' || item.status === 'downloading') {
        item.status = 'cancelled';
        item.error = 'Приложение было закрыто. Запустите загрузку снова.';
        item.progress = 0;
      }
      this.items.set(item.id, item);
    }
  }

  serialize(item) {
    const result = { ...item };
    if (item.status === 'completed' && item.filePath) result.url = this.fileUrl(item);
    if (item.hasEmbeddedCover) result.cover = this.coverUrlFn(item);
    return result;
  }

  list() {
    return [...this.items.values()].sort((a, b) => b.createdAt - a.createdAt).map(item => this.serialize(item));
  }

  async persist() {
    // Folder-discovered files are re-scanned from disk on startup and never bloat downloads.json.
    const persisted = [...this.items.values()].filter(item => !item.discovered);
    const snapshot = JSON.stringify({ version: 1, allowedDirectories: [...this.allowedDirectories], downloads: persisted }, null, 2);
    const task = async () => {
      await fs.promises.mkdir(this.dataDir, { recursive: true, mode: 0o700 });
      const temporary = `${this.historyFile}.${process.pid}.tmp`;
      try {
        await fs.promises.writeFile(temporary, `${snapshot}\n`, { mode: 0o600 });
        await fs.promises.rename(temporary, this.historyFile);
      } catch (error) {
        await fs.promises.rm(temporary, { force: true }).catch(() => {});
        // A failed history write must not turn a real saved audio file into a fake failed download.
        this.emit('warning', `Не удалось сохранить историю загрузок: ${error.message}`);
      }
    };
    this.persistChain = this.persistChain.then(task, task);
    return this.persistChain;
  }

  change(item, patch) {
    if (patch.error) patch = { ...patch, error: asMessage(patch.error, 'Не удалось скачать трек.') };
    Object.assign(item, patch);
    this.persist();
    this.emit('change', this.serialize(item));
  }

  getDownloadDirectory() { return this.downloadDirectory; }

  async setDownloadDirectory(directory) {
    if (typeof directory !== 'string' || !path.isAbsolute(directory) || directory.length > 1000 || /[\u0000-\u001f]/.test(directory)) {
      throw new ServiceError('Выберите корректную папку загрузок.');
    }
    const resolved = path.resolve(directory);
    try {
      await fs.promises.mkdir(resolved, { recursive: true });
      await fs.promises.access(resolved, fs.constants.W_OK);
    } catch { throw new ServiceError('В выбранную папку нельзя сохранять файлы.', 400); }
    this.downloadDirectory = resolved;
    this.allowedDirectories.add(resolved);
    // Purge discovered entries from the previous folder and scan the new bound directory immediately.
    for (const item of [...this.items.values()]) {
      if (item.discovered && !isWithinDirectory(item.filePath, resolved)) {
        this.items.delete(item.id);
        this.fileSignatures.delete(item.id);
      }
    }
    await this.persist();
    if (this.folderWatchStarted) {
      this.watchDirectory(resolved);
      void this.scanDownloadDirectory().catch(() => {});
    }
    this.emitLibraryChanged();
    return resolved;
  }

  async add(trackValue, formatValue = 'auto', kindValue = 'full') {
    if (this.destroyed) throw new ServiceError('Сервис загрузок остановлен.', 503);
    const track = validateTrack(trackValue);
    const format = validateFormat(formatValue);
    const sourceKind = validateDownloadKind(kindValue);
    if (sourceKind === 'preview' && !trustedPreviewUrl(track.previewUrl)) throw new ServiceError('Для этого трека нет разрешённого короткого предпросмотра.');
    const existing = this.list().find(item => item.format === format && Boolean(item.isPreview) === (sourceKind === 'preview') && this.items.get(item.id)?.sourceVideoId === track.videoId && item.status === 'completed' && item.filePath && fs.existsSync(item.filePath));
    if (existing) return existing;
    const active = [...this.items.values()].find(item => ['queued', 'downloading'].includes(item.status) && item.sourceVideoId === track.videoId && item.format === format && item.sourceKind === sourceKind);
    if (active) return this.serialize(active);
    if (this.list().filter(item => ['queued', 'downloading'].includes(item.status)).length >= 50) {
      throw new ServiceError('Очередь заполнена. Дождитесь завершения текущих загрузок.', 429);
    }
    const id = randomUUID();
    const item = {
      id,
      trackId: track.id,
      sourceVideoId: track.videoId,
      title: track.title,
      artist: track.artist,
      cover: track.cover,
      progress: 0,
      status: 'queued',
      createdAt: Date.now(),
      format,
      sourceKind,
      isPreview: sourceKind === 'preview',
    };
    this.items.set(id, item);
    this.queue.push({ id, track });
    this.change(item, {});
    setImmediate(() => this.pump());
    return this.serialize(item);
  }

  async cancel(idValue) {
    const id = validateDownloadId(idValue);
    const item = this.items.get(id);
    if (!item) throw new ServiceError('Загрузка не найдена.', 404);
    if (item.status === 'completed' || item.status === 'cancelled') return;
    item.status = 'cancelled';
    item.error = undefined;
    item.progress = 0;
    this.queue = this.queue.filter(job => job.id !== id);
    if (this.current?.id === id) {
      this.current.controller.abort();
      this.current.child?.kill();
    }
    this.change(item, {});
  }

  getFile(idValue) {
    const id = validateDownloadId(idValue);
    const item = this.items.get(id);
    if (!item || item.status !== 'completed' || !item.filePath) throw new ServiceError('Скачанный файл пока недоступен.', 404);
    if (!this.isAllowedPath(item.filePath)) throw new ServiceError('Файл находится вне папки загрузок.', 403);
    if (!fs.existsSync(item.filePath)) throw new ServiceError('Скачанный файл был перемещён или удалён.', 404);
    return { item, filename: item.filePath };
  }

  // --- Automatic discovery of ANY audio files placed in the client's download directory ---

  startFolderWatch() {
    if (this.folderWatchStarted || this.destroyed) return;
    this.folderWatchStarted = true;
    this.watchDirectory(this.downloadDirectory);
    this.watchPollTimer = setInterval(() => {
      if (this.destroyed) return;
      if (!this.watcher) this.watchDirectory(this.downloadDirectory);
      void this.scanDownloadDirectory().catch(() => {});
    }, 20_000);
    this.watchPollTimer.unref?.();
    const initial = setTimeout(() => { void this.scanDownloadDirectory().catch(() => {}); }, 50);
    initial.unref?.();
  }

  watchDirectory(directory) {
    if (this.watcher) { try { this.watcher.close(); } catch { /* ignore */ } this.watcher = null; }
    if (this.destroyed) return;
    try {
      fs.mkdirSync(directory, { recursive: true });
      const watcher = fs.watch(directory, { recursive: true }, (_eventType, filename) => {
        if (this.destroyed) return;
        // Only schedule a rescan when an audio-looking path changed (or unknown name from OS).
        if (filename) {
          const base = path.basename(String(filename));
          if (base.startsWith('.')) return;
          const ext = path.extname(base).toLowerCase();
          if (ext && !SCANNABLE_AUDIO_EXTS.has(ext)) return;
        }
        this.scheduleFolderScan();
      });
      watcher.on('error', () => { if (this.watcher === watcher) { try { watcher.close(); } catch { /* ignore */ } this.watcher = null; } });
      this.watcher = watcher;
    } catch { this.watcher = null; }
  }

  scheduleFolderScan() {
    if (this.watchTimer) clearTimeout(this.watchTimer);
    this.watchTimer = setTimeout(() => {
      this.watchTimer = null;
      void this.scanDownloadDirectory().catch(() => {});
    }, 650);
    this.watchTimer.unref?.();
  }

  async collectAudioFiles(rootDirectory, { maxDepth = 5, maxFiles = 6000 } = {}) {
    const found = new Map();
    const walk = async (directory, depth) => {
      if (found.size >= maxFiles) return;
      let entries;
      try { entries = await fs.promises.readdir(directory, { withFileTypes: true }); } catch { return; }
      for (const entry of entries) {
        if (found.size >= maxFiles) break;
        if (!entry.name || entry.name.startsWith('.')) continue;
        const full = path.join(directory, entry.name);
        if (entry.isDirectory()) {
          if (depth < maxDepth && entry.name.toLowerCase() !== 'node_modules') await walk(full, depth + 1);
        } else if (entry.isFile() || entry.isSymbolicLink()) {
          const ext = path.extname(entry.name).toLowerCase();
          if (!SCANNABLE_AUDIO_EXTS.has(ext)) continue;
          try {
            const stat = await fs.promises.stat(full);
            if (!stat.isFile() || stat.size === 0) continue;
            const resolved = path.resolve(full);
            found.set(pathKeyOf(resolved), { filePath: resolved, size: stat.size, mtimeMs: Math.round(stat.mtimeMs), birthMs: stat.birthtimeMs || stat.mtimeMs, ext });
          } catch { /* File disappeared between listing and stat. */ }
        }
      }
    };
    await walk(path.resolve(rootDirectory), 0);
    return found;
  }

  async probeAudioTags(filePath) {
    let ffmpeg = null;
    try { ffmpeg = await findFfmpeg(this.dataDir); } catch { /* optional */ }
    const names = process.platform === 'win32' ? ['ffprobe.exe', 'ffprobe'] : ['ffprobe'];
    let ffprobe = null;
    try {
      ffprobe = await findExecutable(names, {
        configured: process.env.SMOOTH_FFPROBE,
        extraPaths: ffmpeg ? [path.join(path.dirname(ffmpeg), 'ffprobe.exe'), path.join(path.dirname(ffmpeg), 'ffprobe')] : [],
      });
    } catch { ffprobe = null; }
    if (ffprobe) {
      try {
        const result = await runCapture(ffprobe, ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', filePath], { timeout: 20_000, maxOutput: 2_000_000 });
        if (result.code === 0) {
          const info = JSON.parse(result.stdout);
          const tags = {};
          const rawTags = info?.format?.tags || {};
          for (const [k, v] of Object.entries(rawTags)) tags[k.toLowerCase()] = typeof v === 'string' ? v.trim() : '';
          const duration = Number(info?.format?.duration) || 0;
          const hasEmbeddedCover = Array.isArray(info?.streams) && info.streams.some(s => s?.codec_type === 'video' || s?.disposition?.attached_pic === 1);
          return {
            title: text(tags.title, 280), artist: text(tags.artist || tags.album_artist || tags.performer, 200),
            album: text(tags.album, 200), duration: duration > 0 && Number.isFinite(duration) ? Math.min(86_400, duration) : 0,
            hasEmbeddedCover,
          };
        }
      } catch { /* Fall back to duration-only probe. */ }
    }
    let duration = 0;
    if (ffmpeg) duration = await probeAudioDuration(filePath, ffmpeg).catch(() => 0);
    return { title: '', artist: '', album: '', duration: Number(duration) || 0, hasEmbeddedCover: false };
  }

  scanDownloadDirectory({ waitForMetadata = false } = {}) {
    if (this.destroyed) return Promise.resolve(this.list());
    if (!this.scanPromise) {
      this.scanPromise = this.runFolderScan()
        .catch(() => {})
        .finally(() => {
          this.scanPromise = null;
          if (this.scanAgain && !this.destroyed) { this.scanAgain = false; this.scanDownloadDirectory().catch(() => {}); }
        });
    } else if (!waitForMetadata) {
      this.scanAgain = true;
    }
    if (waitForMetadata) return this.waitForScansSettled();
    return Promise.resolve(this.list());
  }

  async waitForScansSettled() {
    while (this.scanPromise && !this.destroyed) {
      const pending = this.scanPromise;
      await pending;
      if (this.destroyed) break;
      if (this.scanAgain && !this.scanPromise) {
        this.scanAgain = false;
        this.scanDownloadDirectory();
      }
    }
    return this.list();
  }

  async runFolderScan() {
    const directory = this.downloadDirectory;
    await fs.promises.mkdir(directory, { recursive: true }).catch(() => {});
    const found = await this.collectAudioFiles(directory);
    if (this.destroyed) return;

    // Files already recorded as client downloads are matched by exact path — never duplicated.
    const ownedPaths = new Set();
    for (const item of this.items.values()) if (!item.discovered && item.filePath) ownedPaths.add(pathKeyOf(item.filePath));

    const seenDiscoveredIds = new Set();
    const toProbe = [];
    let structureChanged = false;

    for (const [key, info] of found) {
      if (ownedPaths.has(key)) continue;
      const id = localIdForPath(key);
      seenDiscoveredIds.add(id);
      const cached = this.metaCache.get(key);
      const cacheFresh = cached && cached.size === info.size && cached.mtimeMs === info.mtimeMs;
      const signature = `${info.size}:${info.mtimeMs}`;
      let item = this.items.get(id);
      if (item && !item.discovered) continue;

      if (item && this.fileSignatures.get(id) === signature) {
        item.filePath = info.filePath;
        if (cacheFresh) this.applyMetaToItem(item, cached);
        continue;
      }

      const parsed = parseAudioFilename(path.basename(info.filePath));
      const parentFolder = path.basename(path.dirname(info.filePath));
      const isRoot = path.resolve(path.dirname(info.filePath)).toLowerCase() === path.resolve(directory).toLowerCase();
      if (!item) {
        item = {
          id,
          trackId: id,
          title: parsed.title,
          artist: parsed.artist || 'Локальный файл',
          cover: '',
          progress: 100,
          status: 'completed',
          createdAt: info.birthMs || info.mtimeMs,
          format: info.ext.slice(1),
          sourceKind: 'full',
          isPreview: false,
          filePath: info.filePath,
          duration: 0,
          album: isRoot ? 'Папка загрузок' : text(parentFolder, 200) || 'Папка загрузок',
          discovered: true,
        };
        this.items.set(id, item);
        structureChanged = true;
      } else {
        Object.assign(item, { filePath: info.filePath, status: 'completed', progress: 100, format: info.ext.slice(1), error: undefined });
      }
      this.fileSignatures.set(id, signature);

      if (cacheFresh) {
        this.applyMetaToItem(item, cached);
        if (!item.duration) item.duration = 0;
      } else if (toProbe.length < 500) {
        toProbe.push({ id, key, info, fallback: parsed });
      }
    }

    // Remove discovered files that were deleted or moved out of the folder.
    for (const item of [...this.items.values()]) {
      if (item.discovered && !seenDiscoveredIds.has(item.id)) {
        this.items.delete(item.id);
        this.fileSignatures.delete(item.id);
        structureChanged = true;
      }
    }

    if (structureChanged) this.emitLibraryChanged();

    if (toProbe.length) {
      // Enrich titles, artists, durations and cover flags in parallel batches of 4 without blocking the UI.
      let cursor = 0;
      let settledSinceEmit = 0;
      const worker = async () => {
        while (cursor < toProbe.length) {
          if (this.destroyed) return;
          const job = toProbe[cursor++];
          const meta = await this.probeAudioTags(job.info.filePath).catch(() => null);
          const item = this.items.get(job.id);
          if (!item || !item.discovered || this.fileSignatures.get(job.id) !== `${job.info.size}:${job.info.mtimeMs}`) continue;
          const resolved = meta || {};
          const merged = {
            title: resolved.title || job.fallback.title,
            artist: resolved.artist || job.fallback.artist || item.artist,
            album: resolved.album || item.album,
            duration: resolved.duration || 0,
            hasEmbeddedCover: Boolean(resolved.hasEmbeddedCover),
          };
          this.applyMetaToItem(item, merged);
          this.metaCache.set(job.key, { size: job.info.size, mtimeMs: job.info.mtimeMs, ...merged });
          settledSinceEmit += 1;
          if (settledSinceEmit >= 12) { settledSinceEmit = 0; this.emitLibraryChanged(); }
        }
      };
      await Promise.all(Array.from({ length: Math.min(4, toProbe.length) }, () => worker()));
      this.scheduleMetaSave();
      if (!this.destroyed) this.emitLibraryChanged();
    }
  }

  applyMetaToItem(item, meta) {
    if (meta.title) item.title = text(meta.title, 280);
    if (meta.artist) item.artist = text(meta.artist, 200);
    if (meta.album) item.album = text(meta.album, 200);
    if (Number.isFinite(meta.duration) && meta.duration > 0) item.duration = Math.min(86_400, meta.duration);
    if (typeof meta.hasEmbeddedCover === 'boolean') item.hasEmbeddedCover = meta.hasEmbeddedCover;
  }

  getCoverFile(idValue) {
    const id = validateDownloadId(idValue);
    const item = this.items.get(id);
    if (!item || item.status !== 'completed' || !item.filePath || !this.isAllowedPath(item.filePath)) return Promise.resolve(null);
    return this.resolveCoverPath(id, item.filePath);
  }

  async resolveCoverPath(id, filePath) {
    let stat;
    try { stat = await fs.promises.stat(filePath); } catch { return null; }
    const cacheKey = createHash('sha1').update(`${pathKeyOf(filePath)}:${stat.size}:${Math.round(stat.mtimeMs)}`).digest('hex');
    const dir = path.join(this.dataDir, 'cover-cache');
    const cachedPath = path.join(dir, `${cacheKey}.jpg`);
    const missPath = path.join(dir, `${cacheKey}.none`);
    if (fs.existsSync(cachedPath) && fs.statSync(cachedPath).size > 0) return cachedPath;
    if (fs.existsSync(missPath)) return null;

    if (this.coverInFlight.has(cacheKey)) return this.coverInFlight.get(cacheKey);
    const task = (async () => {
      const ffmpeg = await findFfmpeg(this.dataDir).catch(() => null);
      if (!ffmpeg) return null;
      await fs.promises.mkdir(dir, { recursive: true }).catch(() => {});
      const tmpPath = path.join(dir, `${cacheKey}.${randomUUID()}.tmp.jpg`);
      try {
        const result = await runCapture(ffmpeg, ['-y', '-v', 'error', '-nostdin', '-i', filePath, '-an', '-map', '0:v:0', '-frames:v', '1', '-f', 'image2', '-vcodec', 'mjpeg', tmpPath], { timeout: 25_000, maxOutput: 100_000 });
        if (!this.destroyed && result.code === 0 && fs.existsSync(tmpPath) && fs.statSync(tmpPath).size > 0) {
          await fs.promises.rename(tmpPath, cachedPath);
          return cachedPath;
        }
      } catch { /* Ignore broken cover art. */ } finally {
        await fs.promises.rm(tmpPath, { force: true }).catch(() => {});
      }
      await fs.promises.writeFile(missPath, '', { mode: 0o600 }).catch(() => {});
      return null;
    })().finally(() => this.coverInFlight.delete(cacheKey));
    this.coverInFlight.set(cacheKey, task);
    return task;
  }

  isAllowedPath(value) {
    if (typeof value !== 'string' || !path.isAbsolute(value)) return false;
    const resolved = path.resolve(value);
    return [...this.allowedDirectories].some(directory => isWithinDirectory(resolved, directory));
  }

  async dependencyStatus() {
    if (this.dependencyCache && Date.now() - this.dependencyCache.checkedAt < 60_000) return this.dependencyCache;
    const [ytDlp, ffmpeg] = await Promise.all([findYtDlp(this.dataDir), findFfmpeg(this.dataDir)]);
    this.dependencyCache = {
      ytDlp: Boolean(ytDlp), ytDlpVersion: ytDlp?.version,
      ffmpeg: Boolean(ffmpeg), checkedAt: Date.now(),
    };
    return this.dependencyCache;
  }

  pump() {
    if (this.current || this.destroyed) return;
    const next = this.queue.shift();
    if (!next) return;
    const item = this.items.get(next.id);
    if (!item || item.status !== 'queued') { setImmediate(() => this.pump()); return; }
    this.current = { id: next.id, controller: new AbortController(), child: null };
    this.run(next.track, item, this.current).catch(error => {
      if (item.status !== 'cancelled') this.change(item, { status: 'error', error: asMessage(error, 'Не удалось скачать трек.'), progress: 0 });
    }).finally(() => {
      this.current = null;
      setImmediate(() => this.pump());
    });
  }

  async runPreview(track, item, job) {
    const directory = this.downloadDirectory;
    const stem = path.join(directory, `.smooth-${item.id}`);
    const previewFormat = item.format === 'auto' || item.format === 'm4a' ? 'm4a' : 'mp3';
    try {
      this.change(item, { status: 'downloading', progress: 0, error: undefined });
      await fs.promises.mkdir(directory, { recursive: true });
      this.allowedDirectories.add(directory);
      const ffmpegPath = await ensureFfmpeg(this.dataDir, { signal: job.controller.signal });
      if (job.controller.signal.aborted) return;
      const source = await resolvePreviewSource(track, { publicDir: this.publicDir, sourceProvider: this.previewSourceProvider, localOrigin: this.previewLocalOrigin });
      let input;
      if (source.type === 'file') input = source.value;
      else {
        input = `${stem}.source`;
        const controller = new AbortController();
        const abort = () => controller.abort();
        job.controller.signal.addEventListener('abort', abort, { once: true });
        const timer = setTimeout(abort, 60_000);
        try {
          const response = await proxyFetch(source.value, { signal: controller.signal });
          if (!response.ok || !response.body) throw new ServiceError('Не удалось получить аудиофайл короткого предпросмотра.', 502);
          let bytes = 0;
          const handle = await fs.promises.open(input, 'w', 0o600);
          try {
            for await (const chunk of response.body) {
              if (controller.signal.aborted) throw new ServiceError('Загрузка отменена.', 409, 'CANCELLED');
              bytes += chunk.byteLength;
              if (bytes > 15_000_000) throw new ServiceError('Файл слишком большой для короткого предпросмотра.');
              await handle.write(chunk);
            }
          } finally { await handle.close(); }
        } catch (error) {
          if (job.controller.signal.aborted) throw new ServiceError('Загрузка отменена.', 409, 'CANCELLED');
          if (error instanceof ServiceError) throw error;
          throw new ServiceError('Не удалось скачать короткий предпросмотр. Проверьте интернет и попробуйте ещё раз.', 502);
        } finally { clearTimeout(timer); job.controller.signal.removeEventListener('abort', abort); }
      }
      if (job.controller.signal.aborted) return;
      const duration = await probeAudioDuration(input, ffmpegPath);
      if (duration > 65) throw new ServiceError('Источник слишком длинный для предпросмотра. Для полного трека нужен отдельный вход в YouTube Music.');
      if (job.controller.signal.aborted) return;
      this.change(item, { progress: 5, duration, isPreview: true });
      const temporaryOutput = `${stem}.${previewFormat}`;
      const converted = await convertPreview({
        input, output: temporaryOutput, format: previewFormat, duration, ffmpegPath,
        signal: job.controller.signal,
        onChild: child => { job.child = child; },
        onProgress: progress => { if (item.status !== 'cancelled') this.change(item, { progress: Math.round(progress) }); },
      });
      job.child = null;
      if (job.controller.signal.aborted || item.status === 'cancelled') return;
      const basename = `${sanitizeFilename(`${track.artist || 'YouTube Music'} - ${track.title}`)} [${track.videoId}] [preview]`;
      let destination = path.join(directory, `${basename}.${previewFormat}`);
      let index = 2;
      while (fs.existsSync(destination)) { destination = path.join(directory, `${basename} (${index}).${item.format}`); index += 1; }
      await fs.promises.rename(temporaryOutput, destination);
      this.allowedDirectories.add(directory);
      this.change(item, { status: 'completed', progress: 100, filePath: destination, duration: converted.duration, isPreview: true, error: undefined });
    } catch (error) {
      if (item.status !== 'cancelled') this.change(item, { status: 'error', error: asMessage(error, 'Не удалось скачать короткий предпросмотр.'), progress: 0 });
    } finally {
      try {
        for (const entry of await fs.promises.readdir(directory)) if (entry.startsWith(path.basename(stem))) await fs.promises.rm(path.join(directory, entry), { force: true }).catch(() => {});
      } catch { /* No job directory was created. */ }
      if (item.status === 'cancelled') this.change(item, {});
      await this.persist();
    }
  }

  async run(track, item, job) {
    if (item.sourceKind === 'preview') return this.runPreview(track, item, job);
    const directory = this.downloadDirectory;
    let cookieSession = null;
    let temporaryStem = null;
    try {
      this.change(item, { status: 'downloading', progress: 0, error: undefined });
      await fs.promises.mkdir(directory, { recursive: true });
      this.allowedDirectories.add(directory);
      this.dependencyCache = null;
      const ytdlp = await ensureYtDlp(this.dataDir, { signal: job.controller.signal });
      if (job.controller.signal.aborted) return;
      const ffmpeg = await ensureFfmpeg(this.dataDir, { signal: job.controller.signal });
      if (job.controller.signal.aborted) return;
      const basename = `${sanitizeFilename(`${track.artist || 'YouTube Music'} - ${track.title}`)} [${track.videoId}]`;
      temporaryStem = path.join(directory, `.smooth-${item.id}`);
      const jsRuntime = await findJsRuntime();
      const jsArgs = jsRuntime ? ['--js-runtimes', jsRuntime.arg] : [];
      const proxy = await getSystemProxy();
      const proxyArgs = proxy ? ['--proxy', proxy] : [];
      if (this.cookieProvider) {
        try { cookieSession = await this.cookieProvider(); } catch { cookieSession = null; }
      }
      const strategies = [];
      const hasSession = Boolean(cookieSession?.file && path.isAbsolute(cookieSession.file));
      const hasFirefox = await firefoxCookiesAvailable();
      // Prefer own signed-in session when present; otherwise try the local Firefox YouTube
      // session before falling back to anonymous requests (bot-flagged proxy IPs reject anonymous).
      if (hasSession) strategies.push({ kind: 'session', args: ['--cookies', cookieSession.file] });
      if (hasFirefox) strategies.push({ kind: 'firefox', args: ['--cookies-from-browser', 'firefox'] });
      if (!strategies.length) strategies.push({ kind: 'anonymous', args: [] });

      const sourceUrl = new URL(this.sourceUrlProvider(track));
      if (sourceUrl.protocol !== 'https:' || sourceUrl.username || sourceUrl.password) throw new ServiceError('Недопустимый источник загрузки.');

      const cleanupPartialFiles = async () => {
        try {
          for (const entry of await fs.promises.readdir(directory)) {
            if (entry.startsWith(path.basename(temporaryStem))) await fs.promises.rm(path.join(directory, entry), { force: true }).catch(() => {});
          }
        } catch { /* Directory not created yet */ }
      };

      let lastErrorMessage = '';
      let lastRawTail = '';
      let succeeded = false;
      let reportedFile = null;

      for (let attempt = 0; attempt < strategies.length; attempt += 1) {
        const strategy = strategies[attempt];
        if (job.controller.signal.aborted || item.status === 'cancelled') return;
        await cleanupPartialFiles();
        const formatArgs = item.format === 'auto'
          ? ['--format', 'bestaudio', '--extract-audio']
          : ['--format', 'bestaudio/best', '--extract-audio', '--audio-format', item.format, '--audio-quality', '0'];
        const args = [
          ...ytdlp.prefix, '--ignore-config', '--no-cache-dir', '--no-playlist', '--no-color',
          ...jsArgs, ...proxyArgs, ...strategy.args,
          '--socket-timeout', '20', '--retries', '2', '--fragment-retries', '2',
          '--max-filesize', '512M', '--newline', '--progress',
          '--progress-template', 'download:SMOOTH_PROGRESS:%(progress._percent_str)s',
          ...formatArgs,
          '--ffmpeg-location', ffmpeg, '--output', `${temporaryStem}.%(ext)s`,
          '--print', 'after_move:SMOOTH_FILE:%(filepath)s', '--no-simulate',
        ];
        if (sourceUrl.hostname === 'www.youtube.com') args.push('--match-filter', 'duration <= 14400');
        args.push(sourceUrl.href);
        if (attempt > 0) this.change(item, { status: 'downloading', progress: 0 });

        let stdout = '';
        let stderr = '';
        reportedFile = null;
        let lastProgress = 0;
        const actualProgress = percent => {
          if (job.controller.signal.aborted || item.status === 'cancelled') return;
          const progress = Math.max(lastProgress, Math.min(99, percent));
          if (progress >= lastProgress + 1) {
            lastProgress = progress;
            this.change(item, { progress: Math.round(progress) });
          }
        };
        let spawnError = null;
        const child = spawn(ytdlp.command, args, { shell: false, windowsHide: true, cwd: directory, stdio: ['ignore', 'pipe', 'pipe'] });
        job.child = child;
        child.stdout.setEncoding('utf8');
        child.stderr.setEncoding('utf8');
        const timer = setTimeout(() => {
          job.controller.abort();
          child.kill();
          stderr += '\nERROR: timeout';
        }, 30 * 60_000);
        const onAbort = () => child.kill();
        job.controller.signal.addEventListener('abort', onAbort, { once: true });
        const output = chunk => {
          for (const line of String(chunk).split(/\r?\n/)) {
            if (line.startsWith('SMOOTH_FILE:')) reportedFile = line.slice('SMOOTH_FILE:'.length).trim();
            const template = line.match(/SMOOTH_PROGRESS:\s*([\d.]+)%/);
            const standard = line.match(/\[download\]\s+([\d.]+)%/);
            if (template || standard) actualProgress(Number((template || standard)[1]));
            if (/\[ExtractAudio\]|Destination:.*\.(mp3|m4a)/i.test(line)) actualProgress(99);
          }
        };
        child.stdout.on('data', chunk => {
          stdout += chunk;
          if (stdout.length > 2_000_000) stdout = stdout.slice(-1_000_000);
          output(chunk);
        });
        child.stderr.on('data', chunk => {
          stderr += chunk;
          if (stderr.length > 2_000_000) stderr = stderr.slice(-1_000_000);
          output(chunk);
        });
        const code = await new Promise(resolve => {
          child.once('error', error => { spawnError = error; resolve(-1); });
          child.once('close', codeValue => resolve(codeValue));
        }).finally(() => { clearTimeout(timer); job.controller.signal.removeEventListener('abort', onAbort); });
        job.child = null;
        if (job.controller.signal.aborted || item.status === 'cancelled') return;

        if (code === 0 && !spawnError) { succeeded = true; break; }

        lastRawTail = (stderr || stdout).slice(-1500);
        lastErrorMessage = spawnError ? 'Не удалось запустить yt-dlp в системе.' : downloadErrorMessage(stderr || stdout);
        const retryableSessionOrFormat = /sign in|not a bot|cookie|requested format is not available|no video formats|javascript runtime|http error 403|nsig|signature/i.test(`${stderr} ${stdout}`);
        if (!retryableSessionOrFormat || attempt === strategies.length - 1) break;
      }

      if (!succeeded) {
        if (lastRawTail) console.warn(`[downloader] yt-dlp failed for ${track.videoId}: ${lastRawTail.replace(/\s+/g, ' ').slice(-700)}`);
        throw new ServiceError(lastErrorMessage || 'Не удалось скачать трек.', 502, 'DOWNLOAD_FAILED');
      }

      let actualFile = reportedFile && path.isAbsolute(reportedFile) && fs.existsSync(reportedFile) ? reportedFile : '';
      if (!actualFile) {
        // In auto mode ffmpeg remuxes/extracts into the source container (.opus/.m4a/etc.) — find its real name.
        const candidates = fs.readdirSync(directory).filter(entry => entry.startsWith(path.basename(temporaryStem)) && ALLOWED_AUDIO_EXTS.has(path.extname(entry).toLowerCase()));
        if (candidates.length) actualFile = path.join(directory, candidates[0]);
      }
      if (!actualFile) actualFile = `${temporaryStem}.${item.format === 'auto' ? 'm4a' : item.format}`;
      const actualExt = path.extname(actualFile).toLowerCase();
      const expectedOk = item.format === 'auto' ? ALLOWED_AUDIO_EXTS.has(actualExt) : actualExt === `.${item.format}`;
      if (!path.isAbsolute(actualFile) || !expectedOk || !isWithinDirectory(actualFile, directory)) {
        throw new ServiceError('yt-dlp не вернул корректный аудиофайл в выбранную папку.', 502);
      }
      if (!fs.existsSync(actualFile)) throw new ServiceError('yt-dlp не вернул готовый аудиофайл. Видео может быть слишком длинным или недоступным.', 502);
      const stat = await fs.promises.stat(actualFile);
      if (!stat.isFile() || stat.size === 0) throw new ServiceError('YouTube не вернул аудиофайл.', 502);
      let destination = path.join(directory, `${basename}${actualExt}`);
      if (path.resolve(destination).toLowerCase() !== path.resolve(actualFile).toLowerCase()) {
        let index = 2;
        while (fs.existsSync(destination)) {
          destination = path.join(directory, `${basename} (${index})${actualExt}`);
          index += 1;
        }
        await fs.promises.rename(actualFile, destination);
      }
      const actualDuration = await probeAudioDuration(destination, ffmpeg);
      this.allowedDirectories.add(directory);
      this.change(item, { status: 'completed', progress: 100, filePath: path.resolve(destination), duration: actualDuration, format: actualExt.slice(1), isPreview: false, error: undefined });
    } catch (error) {
      if (item.status !== 'cancelled') this.change(item, { status: 'error', error: asMessage(error, 'Не удалось скачать трек.'), progress: 0 });
    } finally {
      if (cookieSession?.cleanup) await Promise.resolve(cookieSession.cleanup()).catch(() => {});
      if (temporaryStem) {
        // Only this job's randomly named partial files are removed; completed user files are kept.
        try {
          for (const entry of await fs.promises.readdir(directory)) {
            if (entry.startsWith(path.basename(temporaryStem))) {
              await fs.promises.rm(path.join(directory, entry), { force: true }).catch(() => {});
            }
          }
        } catch { /* The directory may not have been created. */ }
      }
      if (item.status === 'cancelled') this.change(item, {});
      await this.persist();
    }
  }

  async destroy() {
    this.destroyed = true;
    if (this.watcher) { try { this.watcher.close(); } catch { /* ignore */ } this.watcher = null; }
    for (const timer of [this.watchTimer, this.watchPollTimer, this.metaSaveTimer, this.libraryEmitTimer]) if (timer) clearTimeout(timer);
    this.watchTimer = this.watchPollTimer = this.metaSaveTimer = this.libraryEmitTimer = null;
    for (const item of this.items.values()) {
      if (item.status === 'queued' || item.status === 'downloading') {
        item.status = 'cancelled';
        item.error = 'Приложение было закрыто. Запустите загрузку снова.';
      }
    }
    this.current?.controller.abort();
    this.current?.child?.kill();
    await this.persistChain;
  }
}

export function localFileUrl(filename) { return pathToFileURL(filename).href; }
