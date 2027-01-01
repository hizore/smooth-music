import net from 'node:net';
import path from 'node:path';
import os from 'node:os';
import { EventEmitter } from 'node:events';
import { randomUUID } from 'node:crypto';
import { ServiceError, text, validateClientId, validateTrack, finiteNumber, asMessage } from './common.mjs';

// Public application ID used by the maintained, MIT-licensed Pear Desktop integration.
// This is not a Google-owned/official app. Its Discord metadata is public, but explicit
// permission to reuse the third-party application in a separate product was not verified.
export const VERIFIED_YOUTUBE_MUSIC_CLIENT_ID = '1177081335727267940';
export const VERIFIED_YOUTUBE_MUSIC_ASSET = '';

export function discordPipePaths() {
  if (process.platform === 'win32') return Array.from({ length: 10 }, (_, index) => `\\\\?\\pipe\\discord-ipc-${index}`);
  const runtime = process.env.XDG_RUNTIME_DIR || process.env.TMPDIR || os.tmpdir();
  return [
    ...[0, 1, 2, 3, 4].map(index => path.join(runtime, `discord-ipc-${index}`)),
    ...[0, 1, 2].map(index => path.join(runtime, 'app', 'com.discordapp.Discord', `discord-ipc-${index}`)),
    ...[0, 1, 2].map(index => path.join(runtime, 'snap.discord', `discord-ipc-${index}`)),
  ];
}

export function validatePlayback(value) {
  if (value === null || value === undefined) return { track: null, isPlaying: false, position: 0, duration: 0, volume: 0.72 };
  if (typeof value !== 'object' || Array.isArray(value)) throw new ServiceError('Некорректное состояние воспроизведения.');
  const track = value.track ? validateTrack(value.track, { allowLocal: true }) : null;
  const duration = Math.min(86_400, Math.max(0, finiteNumber(value.duration, track?.duration || 0)));
  return {
    track,
    isPlaying: value.isPlaying === true && Boolean(track),
    position: Math.min(duration || 86_400, Math.max(0, finiteNumber(value.position))),
    duration,
    volume: Math.max(0, Math.min(1, finiteNumber(value.volume, 0.72))),
    ...(typeof value.error === 'string' ? { error: text(value.error, 600) } : {}),
  };
}

export class DiscordIpcClient extends EventEmitter {
  constructor(clientId, { pipePaths = discordPipePaths() } = {}) {
    super();
    this.clientId = validateClientId(clientId);
    this.pipePaths = pipePaths;
    this.socket = null;
    this.buffer = Buffer.alloc(0);
    this.pending = new Map();
    this.ready = false;
    this.closed = false;
    this.user = null;
    this.connectPromise = null;
  }

  frame(opcode, payload) {
    const body = Buffer.from(JSON.stringify(payload), 'utf8');
    const header = Buffer.alloc(8);
    header.writeInt32LE(opcode, 0);
    header.writeUInt32LE(body.length, 4);
    return Buffer.concat([header, body]);
  }

  write(opcode, payload) {
    if (!this.socket || this.socket.destroyed) throw new ServiceError('Discord IPC не подключён.', 503);
    const body = Buffer.isBuffer(payload) ? payload : JSON.stringify(payload);
    const bytes = Buffer.isBuffer(body) ? body : Buffer.from(body, 'utf8');
    const header = Buffer.alloc(8);
    header.writeInt32LE(opcode, 0);
    header.writeUInt32LE(bytes.length, 4);
    this.socket.write(Buffer.concat([header, bytes]));
  }

  async connect() {
    if (this.ready) return this.user;
    if (this.connectPromise) return this.connectPromise;
    this.connectPromise = this.openAndHandshake();
    try { return await this.connectPromise; } finally { this.connectPromise = null; }
  }

  async openAndHandshake() {
    if (this.closed) throw new ServiceError('Discord RPC отключён.', 503);
    let lastError;
    for (const pipePath of this.pipePaths) {
      try {
        const socket = await this.connectPipe(pipePath);
        if (this.closed) { socket.destroy(); throw new ServiceError('Discord RPC отключён.', 503); }
        this.socket = socket;
        this.buffer = Buffer.alloc(0);
        socket.on('data', chunk => this.receive(chunk));
        socket.on('error', error => this.disconnected(error));
        socket.on('close', () => this.disconnected());
        this.write(0, { v: 1, client_id: this.clientId });
        const user = await this.waitForReady();
        return user;
      } catch (error) {
        lastError = error;
        this.socket?.destroy();
        this.socket = null;
        if (this.closed) throw error;
        if (error.rpcReadyError) throw new ServiceError('Discord отклонил Client ID. Проверьте Application ID в настройках Rich Presence.', 503);
      }
    }
    throw new ServiceError(`Discord не запущен или локальный IPC недоступен. Запустите Discord и попробуйте снова.${lastError?.code ? ` (${lastError.code})` : ''}`, 503, 'DISCORD_UNAVAILABLE');
  }

  connectPipe(pipePath) {
    return new Promise((resolve, reject) => {
      const socket = net.createConnection({ path: pipePath });
      let settled = false;
      const timer = setTimeout(() => {
        socket.destroy();
        if (!settled) { settled = true; reject(Object.assign(new Error('IPC timeout'), { code: 'TIMEOUT' })); }
      }, 600);
      socket.once('connect', () => {
        clearTimeout(timer);
        if (!settled) { settled = true; resolve(socket); }
      });
      socket.once('error', error => {
        clearTimeout(timer);
        if (!settled) { settled = true; socket.destroy(); reject(error); }
      });
    });
  }

  waitForReady() {
    return new Promise((resolve, reject) => {
      this.readyResolve = resolve;
      this.readyReject = reject;
      this.readyTimer = setTimeout(() => {
        const error = new Error('Discord READY timeout');
        this.readyReject = null;
        this.readyResolve = null;
        this.socket?.destroy();
        reject(error);
      }, 4000);
    });
  }

  receive(chunk) {
    if (this.closed) return;
    this.buffer = Buffer.concat([this.buffer, chunk]);
    if (this.buffer.length > 2_000_000) { this.disconnected(new Error('Discord IPC response is too large')); return; }
    while (this.buffer.length >= 8) {
      const opcode = this.buffer.readInt32LE(0);
      const length = this.buffer.readUInt32LE(4);
      if (length > 1_000_000) { this.disconnected(new Error('Invalid Discord IPC frame')); return; }
      if (this.buffer.length < 8 + length) return;
      const raw = this.buffer.subarray(8, 8 + length);
      this.buffer = this.buffer.subarray(8 + length);
      let data;
      try { data = JSON.parse(raw.toString('utf8')); } catch { this.disconnected(new Error('Invalid Discord IPC JSON')); return; }
      if (opcode === 3) { this.write(4, raw); continue; }
      if (opcode === 2) { this.disconnected(new Error(data?.message || 'Discord closed IPC')); return; }
      if (data?.evt === 'ERROR' || data?.event === 'ERROR' || data?.message && !data?.cmd && opcode === 1) {
        const error = new Error(data?.data?.message || data?.message || 'Discord RPC error');
        error.rpcReadyError = !this.ready;
        if (!this.ready && this.readyReject) {
          clearTimeout(this.readyTimer);
          this.readyReject(error);
          this.readyReject = null;
          this.readyResolve = null;
        } else {
          const pending = this.pending.get(data.nonce);
          if (pending) { clearTimeout(pending.timer); pending.reject(error); this.pending.delete(data.nonce); }
          this.emit('protocolError', error);
        }
        continue;
      }
      if (data?.cmd === 'DISPATCH' && data?.evt === 'READY' && data?.data?.user) {
        this.ready = true;
        this.user = data.data.user;
        clearTimeout(this.readyTimer);
        if (this.readyResolve) {
          this.readyResolve(this.user);
          this.readyResolve = null;
          this.readyReject = null;
        }
        this.emit('ready', this.user);
      }
      if (data?.nonce && this.pending.has(data.nonce)) {
        const pending = this.pending.get(data.nonce);
        clearTimeout(pending.timer);
        this.pending.delete(data.nonce);
        if (data?.evt === 'ERROR' || data?.data?.code && data?.data?.message) pending.reject(new Error(data.data.message));
        else pending.resolve(data.data);
      }
    }
  }

  setActivity(activity) {
    const nonce = randomUUID();
    return new Promise((resolve, reject) => {
      if (!this.ready) { reject(new ServiceError('Discord ещё не подключён.', 503)); return; }
      const timer = setTimeout(() => {
        this.pending.delete(nonce);
        reject(new ServiceError('Discord не подтвердил обновление Rich Presence.', 504));
      }, 5000);
      this.pending.set(nonce, { resolve, reject, timer });
      try { this.write(1, { cmd: 'SET_ACTIVITY', args: activity ? { pid: process.pid, activity } : { pid: process.pid }, nonce }); }
      catch (error) { clearTimeout(timer); this.pending.delete(nonce); reject(error); }
    });
  }

  disconnected(error) {
    clearTimeout(this.readyTimer);
    if (this.readyReject) { this.readyReject(error || new Error('Discord closed IPC')); this.readyReject = null; this.readyResolve = null; }
    const wasReady = this.ready;
    this.ready = false;
    this.buffer = Buffer.alloc(0);
    for (const pending of this.pending.values()) { clearTimeout(pending.timer); pending.reject(new Error('Discord IPC disconnected')); }
    this.pending.clear();
    this.emit('disconnected', error, wasReady);
  }

  async close() {
    if (this.closed) return;
    if (this.socket && !this.socket.destroyed && this.ready) await this.setActivity(undefined).catch(() => {});
    this.closed = true;
    if (this.socket && !this.socket.destroyed) {
      try { this.write(2, { code: 1000, message: 'Closing' }); } catch { /* Discord already closed. */ }
      this.socket.destroy();
    }
    this.disconnected();
  }
}

export function trackCoverUrl(track) {
  const cleanHttp = value => {
    if (typeof value !== 'string' || !/^https:\/\//i.test(value) || value.length > 2048) return '';
    try {
      const url = new URL(value);
      // Signed YouTube thumbnail query strings expire and break Discord's external media proxy.
      if (url.hostname === 'i.ytimg.com' || url.hostname.endsWith('.ytimg.com')) return `${url.origin}${url.pathname}`;
      return url.href;
    } catch { return ''; }
  };
  return cleanHttp(track?.cover)
    || (/^[A-Za-z0-9_-]{11}$/.test(track?.videoId || '') ? `https://i.ytimg.com/vi/${track.videoId}/hqdefault.jpg` : '')
    || cleanHttp(track?.previewCover);
}

export function presenceActivity(state, { asset, imageUrl } = {}) {
  if (!state.track || !state.isPlaying) return null;
  const now = Math.floor(Date.now() / 1000);
  const title = text(state.track.title, 128);
  const artist = text(state.track.artist, 128);
  const position = Math.max(0, finiteNumber(state.position));
  const duration = Math.max(0, finiteNumber(state.duration));
  const timestamps = { start: now - Math.floor(position) };
  if (duration > position && duration <= 86_400) timestamps.end = now + Math.ceil(duration - position);
  const activity = {
    type: 2,
    details: title,
    state: `${artist || 'YouTube Music'}${state.track.isPreview ? ' · Предпросмотр' : ''}`.slice(0, 128),
    timestamps,
    instance: false,
  };
  if (asset === 'youtube' || asset === 'youtube-music') {
    activity.assets = { large_image: asset, large_text: 'YouTube Music' };
  } else {
    const cover = typeof imageUrl === 'string' && /^https:\/\//.test(imageUrl) && imageUrl.length <= 2048
      ? imageUrl
      : trackCoverUrl(state.track);
    if (cover) activity.assets = { large_image: cover, large_text: title };
  }
  return activity;
}

export class PresenceService extends EventEmitter {
  constructor({ clientId = '', enabled = false, showPaused = true, asset = process.env.DISCORD_LARGE_IMAGE, pipePaths = undefined } = {}) {
    super();
    this.clientId = clientId;
    this.pipePaths = pipePaths;
    this.enabled = enabled === true;
    this.showPaused = showPaused !== false;
    this.asset = ['youtube', 'youtube-music'].includes(asset) || typeof asset === 'string' && /^https:\/\//.test(asset) && asset.length <= 512 ? asset : undefined;
    this.client = null;
    this.username = undefined;
    this.error = undefined;
    this.state = null;
    this.retryTimer = null;
    this.operation = Promise.resolve();
    this.closed = false;
  }

  status() {
    return {
      enabled: this.enabled,
      connected: Boolean(this.enabled && this.client?.ready),
      clientIdConfigured: /^\d{17,20}$/.test(this.clientId || ''),
      ...(this.error ? { error: this.error } : {}),
      ...(this.username ? { username: this.username } : {}),
    };
  }

  changed() { this.emit('change', this.status()); }

  configure({ enabled, clientId, showPaused }) {
    if (this.closed) throw new ServiceError('Discord RPC отключён.', 503);
    const nextEnabled = enabled === true;
    const nextClientId = typeof clientId === 'string' && clientId.trim() ? clientId.trim().slice(0, 30)
      : this.clientId || process.env.DISCORD_CLIENT_ID?.trim() || VERIFIED_YOUTUBE_MUSIC_CLIENT_ID;
    const nextShowPaused = showPaused !== false;
    const sameClient = nextClientId === this.clientId;
    this.enabled = nextEnabled;
    this.clientId = nextClientId;
    this.showPaused = nextShowPaused;
    this.error = undefined;
    if (!nextEnabled || !sameClient) {
      clearTimeout(this.retryTimer);
      this.retryTimer = null;
      const previous = this.client;
      this.client = null;
      this.username = undefined;
      if (previous) {
        this.operation = this.operation.then(async () => {
          if (previous.ready) await previous.setActivity(undefined).catch(() => {});
          await previous.close();
        });
      }
    }
    this.changed();
  }

  setSettings(enabled, clientId, showPaused) {
    this.configure({ enabled, clientId, showPaused });
    return this.update(this.state);
  }

  update(state) {
    if (state !== null && state !== undefined) this.state = validatePlayback(state);
    this.operation = this.operation.then(() => this.apply()).catch(error => {
      this.error = asMessage(error, 'Discord Rich Presence недоступен.');
      this.changed();
    });
    return this.operation.then(() => this.status());
  }

  async apply() {
    if (this.closed) return;
    if (!this.enabled) { this.changed(); return; }
    try {
      const clientId = validateClientId(this.clientId);
      if (!this.client || this.client.clientId !== clientId || this.client.closed) {
        this.client = new DiscordIpcClient(clientId, this.pipePaths ? { pipePaths: this.pipePaths } : {});
        this.client.on('ready', user => {
          this.username = text(user.global_name || user.username, 100) || undefined;
          this.error = undefined;
          this.changed();
        });
        this.client.on('disconnected', (error, wasReady) => {
          if (this.client?.ready) return;
          this.username = undefined;
          if (wasReady && this.enabled && !this.closed) {
            this.error = 'Соединение с Discord закрыто. Ожидаем повторного подключения.';
            this.changed();
            this.scheduleRetry();
          }
        });
        this.client.on('protocolError', error => { this.error = asMessage(error); this.changed(); });
      }
      await this.client.connect();
      this.username = text(this.client.user?.global_name || this.client.user?.username, 100) || undefined;
      if (!this.state?.track || !this.state.isPlaying && !this.showPaused) {
        await this.client.setActivity(undefined);
        this.error = undefined;
      } else if (this.state?.track && !this.state.isPlaying && this.showPaused) {
        const title = text(this.state.track.title, 128);
        const activity = { type: 2, details: title, state: `${text(this.state.track.artist, 110) || 'YouTube Music'} · Пауза`, instance: false };
        const cover = (typeof this.asset === 'string' && /^https:\/\//.test(this.asset) ? this.asset : '') || trackCoverUrl(this.state.track);
        if (cover) activity.assets = { large_image: cover, large_text: title };
        await this.client.setActivity(activity);
        this.error = undefined;
      } else {
        // A user-owned application does not necessarily publish an image asset. Never claim cover assets exist.
        const asset = this.asset && ['youtube', 'youtube-music'].includes(this.asset) ? this.asset : undefined;
        const imageUrl = typeof this.asset === 'string' && /^https:\/\//.test(this.asset) ? this.asset : undefined;
        await this.client.setActivity(presenceActivity(this.state, { asset, imageUrl }));
        this.error = undefined;
      }
      clearTimeout(this.retryTimer);
      this.retryTimer = null;
    } catch (error) {
      this.error = asMessage(error, 'Не удалось подключиться к Discord.');
      this.username = undefined;
      this.scheduleRetry();
    }
    this.changed();
  }

  scheduleRetry() {
    if (!this.enabled || this.closed || this.retryTimer) return;
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      this.update();
    }, 20_000);
    this.retryTimer.unref?.();
  }

  async destroy() {
    this.closed = true;
    clearTimeout(this.retryTimer);
    if (this.client?.ready) await this.client.setActivity(undefined).catch(() => {});
    if (this.client) await this.client.close();
    this.enabled = false;
    this.changed();
  }
}
