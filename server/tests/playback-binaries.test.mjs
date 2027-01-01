import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { randomUUID } from 'node:crypto';
import { findYtDlp, firefoxCookiesAvailable, findJsRuntime } from '../binaries.mjs';
import { normalizeSettings, DEFAULT_SETTINGS } from '../settings.mjs';
import { PresenceService, presenceActivity, validatePlayback, VERIFIED_YOUTUBE_MUSIC_CLIENT_ID } from '../presence.mjs';

const require = createRequire(import.meta.url);
const { NativePlayback } = require('../../electron/playback.cjs');

function makePlayback() {
  const fakeYoutube = {
    currentPlaybackActive: false,
    ensureLoaded: async () => null,
    getPlayerWindow: () => ({ isDestroyed: () => true }),
  };
  return new NativePlayback(fakeYoutube, { validatePlayback });
}

const trackA = { id: 'a', videoId: 'AAAAAAAAAAA', title: 'Track A', artist: 'Artist A', album: '', cover: 'https://i.ytimg.com/vi/AAAAAAAAAAA/hqdefault.jpg', duration: 30, audioUrl: 'https://example.test/a.m4a' };
const trackB = { id: 'b', videoId: 'BBBBBBBBBBB', title: 'Track B', artist: 'Artist B', album: '', cover: 'https://i.ytimg.com/vi/BBBBBBBBBBB/hqdefault.jpg', duration: 30, audioUrl: 'https://example.test/b.m4a' };

describe('Playback auto-advance and local state ownership', () => {
  it('accepts the next local track from renderer and ignores late state from the previous track', async () => {
    const playback = makePlayback();
    try {
      await playback.useLocal(trackA);
      playback.updateLocalPlayback({ track: trackA, isPlaying: true, position: 29.8, duration: 30, volume: 0.5, revision: 1 });
      expect(playback.state.track.id).toBe('a');

      const events = [];
      playback.on('change', state => events.push(state.track?.id));
      playback.updateLocalPlayback({ track: trackB, isPlaying: true, position: 0, duration: 30, volume: 0.5, revision: 2 });
      expect(playback.state.track.id).toBe('b');

      // A late timeupdate/pause from the old <audio> source arrives after B has started.
      playback.updateLocalPlayback({ track: trackA, isPlaying: false, position: 30, duration: 30, volume: 0.5, revision: 1 });
      expect(playback.state.track.id).toBe('b');
      expect(playback.state.isPlaying).toBe(true);
      expect(events.every(id => id === 'b')).toBe(true);

      const activity = presenceActivity({ ...playback.state, isPlaying: true }, {});
      expect(activity.details).toBe('Track B');
    } finally { playback.destroy(); }
  });

  it('updates track metadata for local files that have no YouTube videoId', async () => {
    const playback = makePlayback();
    try {
      const localA = { ...trackA, id: 'local-a', videoId: '', audioUrl: 'blob:http://127.0.0.1/1' };
      const localB = { ...trackB, id: 'local-b', videoId: '', audioUrl: 'blob:http://127.0.0.1/2' };
      playback.mode = 'local';
      playback.state = { track: localA, isPlaying: true, position: 10, duration: 12, volume: 0.5 };
      playback.updateLocalPlayback({ track: localB, isPlaying: true, position: 0, duration: 12, volume: 0.5, revision: 2 });
      expect(playback.state.track.id).toBe('local-b');
      expect(playback.state.track.title).toBe('Track B');
      expect(validatePlayback({ track: localB, isPlaying: true }).track.id).toBe('local-b');
      // Downloads never accept a track without an 11-character YouTube id:
      const { validateTrack } = await import('../common.mjs');
      expect(() => validateTrack(localB)).toThrow();
    } finally { playback.destroy(); }
  });

  it('hands playback from hidden native YouTube to local HTMLAudio and silences the old player window', async () => {
    const scripts = [];
    const fakeWindow = {
      isDestroyed: () => false,
      webContents: {
        isDestroyed: () => false,
        getURL: () => 'https://music.youtube.com/watch?v=BBBBBBBBBBB',
        executeJavaScript: async script => { scripts.push(script); return true; },
      },
    };
    const playback = new NativePlayback({ currentPlaybackActive: true, getPlayerWindow: () => fakeWindow, ensureLoaded: async () => fakeWindow }, { validatePlayback });
    try {
      playback.mode = 'youtube';
      playback.state = { track: trackB, isPlaying: true, position: 95, duration: 200, volume: 0.6 };
      playback.loading = false;
      // Renderer starts local audio track A (e.g. Niko B) at position 0.2s while hidden YouTube still plays B.
      playback.updateLocalPlayback({ track: trackA, isPlaying: true, position: 0.2, duration: 30, volume: 0.6, revision: 4 });
      await new Promise(r => setTimeout(r, 30));
      expect(playback.mode).toBe('local');
      expect(playback.state.track.id).toBe('a');
      expect(playback.state.isPlaying).toBe(true);
      expect(playback.requestId).toBeGreaterThan(0);
      expect(scripts.some(code => code.includes('stopVideo'))).toBe(true);

      // Snapshots from the hidden YouTube window must no longer mutate state in local mode.
      playback.applySnapshot({ currentVideoId: 'ZZZZZZZZZZZ', hasVideo: true, sourceLoaded: true, readyState: 4, videoPaused: false, position: 1, duration: 180, volume: 0.6, ended: false, apiState: 1 });
      expect(playback.state.track.id).toBe('a');
      expect(presenceActivity(playback.state, {}).details).toBe('Track A');
    } finally { playback.destroy(); }
  });

  it('emits trackEnded exactly once when native YouTube ends or auto-advances its own radio queue', () => {
    const playback = makePlayback();
    try {
      playback.mode = 'youtube';
      playback.state = { track: trackA, isPlaying: true, position: 10, duration: 30, volume: 0.5 };
      playback.loading = false;
      playback.endedNotified = false;
      const ended = [];
      playback.on('trackEnded', state => ended.push(state.track.id));

      // YouTube's internal queue skipped straight to another video between two polls.
      playback.applySnapshot({ currentVideoId: 'ZZZZZZZZZZZ', hasVideo: true, sourceLoaded: true, readyState: 4, videoPaused: false, position: 1, duration: 180, volume: 0.5, ended: false, apiState: 1 });
      playback.applySnapshot({ currentVideoId: 'ZZZZZZZZZZZ', hasVideo: true, sourceLoaded: true, readyState: 4, videoPaused: false, position: 2, duration: 180, volume: 0.5, ended: false, apiState: 1 });
      expect(ended).toEqual(['a']);
      expect(playback.state.ended).toBe(true);
      expect(playback.state.track.id).toBe('a');
    } finally { playback.destroy(); }
  });
});

describe('Resilient yt-dlp lookup and palette settings', () => {
  it('skips a broken candidate and finds a working one instead of giving up after the first file', async () => {
    const broken = { command: process.execPath, prefix: ['-e', 'process.exit(1)', '--'] };
    const working = { command: process.execPath, prefix: ['-e', 'console.log("2026.12.12")', '--'] };
    const found = await findYtDlp('unused-data-dir', { extraCandidates: [broken, working] });
    expect(found).not.toBeNull();
    expect(found.command).toBe(process.execPath);
    expect(found.version).toBe('2026.12.12');
  });

  it('sends the NEW track (not the previous one) to Discord SET_ACTIVITY on auto-advance', async () => {
    const encode = (op, data) => {
      const bytes = Buffer.isBuffer(data) ? data : Buffer.from(JSON.stringify(data));
      const header = Buffer.alloc(8); header.writeInt32LE(op, 0); header.writeUInt32LE(bytes.length, 4);
      return Buffer.concat([header, bytes]);
    };
    const pipe = process.platform === 'win32' ? `\\\\?\\pipe\\smooth-advance-${randomUUID()}` : path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'rpc-')), 'ipc');
    const requests = [];
    const sockets = new Set();
    const server = net.createServer(socket => {
      sockets.add(socket);
      let buffer = Buffer.alloc(0);
      socket.on('data', chunk => {
        buffer = Buffer.concat([buffer, chunk]);
        while (buffer.length >= 8) {
          const op = buffer.readInt32LE(0), length = buffer.readUInt32LE(4);
          if (buffer.length < length + 8) return;
          const raw = buffer.subarray(8, 8 + length); buffer = buffer.subarray(8 + length);
          if (op === 0) socket.write(encode(1, { cmd: 'DISPATCH', evt: 'READY', data: { user: { username: 'tester' } } }));
          if (op === 1) {
            const req = JSON.parse(raw.toString('utf8'));
            requests.push(req);
            socket.write(encode(1, { cmd: req.cmd, nonce: req.nonce, data: req.args?.activity || {} }));
          }
        }
      });
    });
    await new Promise(resolve => server.listen(pipe, resolve));
    const presence = new PresenceService({ enabled: true, clientId: VERIFIED_YOUTUBE_MUSIC_CLIENT_ID, showPaused: false, pipePaths: [pipe] });
    try {
      await presence.update({ track: trackA, isPlaying: true, position: 0, duration: 30, volume: 0.5 });
      // Track A ends, then track B immediately starts (auto-advance sequence from playback bridge).
      await presence.update({ track: trackA, isPlaying: false, position: 30, duration: 30, volume: 0.5 });
      await presence.update({ track: trackB, isPlaying: true, position: 0, duration: 30, volume: 0.5 });
      const activities = requests.filter(item => item.cmd === 'SET_ACTIVITY' && item.args?.activity).map(item => item.args.activity);
      expect(activities.length).toBeGreaterThanOrEqual(2);
      expect(activities.at(-1).details).toBe('Track B');
      expect(activities.at(-1).state).toBe('Artist B');
      expect(activities.at(-1).assets.large_image).toContain('BBBBBBBBBBB');
    } finally {
      await presence.destroy();
      sockets.forEach(socket => socket.destroy());
      await new Promise(resolve => server.close(resolve));
    }
  });

  it('validates and persists palette selection in settings', () => {
    const next = normalizeSettings({ palette: 'ocean' });
    expect(next.palette).toBe('ocean');
    expect(normalizeSettings({ reduceMotion: true }, next).palette).toBe('ocean');
    expect(DEFAULT_SETTINGS.palette).toBe('lavender');
    expect(() => normalizeSettings({ palette: 'neon-unknown' })).toThrow();
  });

  it('finds a Node.js runtime and respects explicit Firefox profile path for cookies', async () => {
    const runtime = await findJsRuntime({ force: true });
    expect(runtime).toBeTruthy();
    expect(runtime.arg.startsWith('node:')).toBe(true);
    const previous = process.env.SMOOTH_FIREFOX_PROFILES;
    try {
      process.env.SMOOTH_FIREFOX_PROFILES = path.join(os.tmpdir(), `no-such-firefox-${randomUUID()}`);
      expect(await firefoxCookiesAvailable({ force: true })).toBe(false);
    } finally {
      if (previous === undefined) delete process.env.SMOOTH_FIREFOX_PROFILES;
      else process.env.SMOOTH_FIREFOX_PROFILES = previous;
      await firefoxCookiesAvailable({ force: true });
    }
  });
});
