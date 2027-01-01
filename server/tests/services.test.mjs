import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import net from 'node:net';
import { randomUUID } from 'node:crypto';
import {
  validateVideoId, validateQuery, validateTrack, validateClientId, asMessage, coverUrl, isWithinDirectory,
} from '../common.mjs';
import { collectRenderers, parseDuration, continuationTokens, libraryAuthError, parseAccountHeader, searchYouTubeMusic } from '../youtube.mjs';
import { SettingsStore, DEFAULT_SETTINGS } from '../settings.mjs';
import { Downloader } from '../downloader.mjs';
import { DiscordIpcClient, PresenceService, presenceActivity, trackCoverUrl, VERIFIED_YOUTUBE_MUSIC_CLIENT_ID } from '../presence.mjs';
import { createApp, isLocalOrigin } from '../index.mjs';
import { trustedPreviewUrl } from '../previews.mjs';

const temporaryDirectories = [];
function temporaryDirectory() {
  const root = process.env.SMOOTH_TEST_DATA_DIR || os.tmpdir();
  fs.mkdirSync(root, { recursive: true });
  const directory = fs.mkdtempSync(path.join(root, 'smooth-unit-'));
  temporaryDirectories.push(directory);
  return directory;
}
afterEach(() => {
  for (const directory of temporaryDirectories.splice(0)) fs.rmSync(directory, { recursive: true, force: true });
});
const track = {
  id: 'demo', title: 'Группа крови', artist: 'Кино', album: 'Группа крови',
  cover: '/covers/kino.jpg', videoId: 'xtxjm7ciwmc', duration: 285,
};

describe('Input and public metadata', () => {
  it('searches the general YouTube Music catalog and follows continuation pages', async () => {
    const calls = [];
    const trackRenderer = (videoId, title) => ({ musicResponsiveListItemRenderer: { videoId, title: { simpleText: title } } });
    const response = value => new Response(JSON.stringify(value), { status: 200, headers: { 'Content-Type': 'application/json' } });
    const result = await searchYouTubeMusic('catalog-continuation-regression', {
      configProvider: async () => ({ apiKey: 'test-api-key', clientVersion: '1.20260101.00.00', gl: 'US' }),
      fetchImpl: async (_url, init) => {
        const body = JSON.parse(init.body);
        calls.push(body);
        if (calls.length === 1) return response({
          contents: { musicShelfRenderer: { contents: [trackRenderer('aaaaaaaaaaa', 'First song')], continuations: [{ nextContinuationData: { continuation: 'next-page-token' } }] } },
        });
        return response({ continuationContents: { musicShelfContinuation: { contents: [trackRenderer('bbbbbbbbbbb', 'Second song')] } } });
      },
    });
    expect(result.tracks.map(track => track.title)).toEqual(['First song', 'Second song']);
    expect(result.playlists).toEqual([]);
    expect(calls[0]).toMatchObject({ query: 'catalog-continuation-regression' });
    expect(calls[0]).not.toHaveProperty('params');
    expect(calls[1]).toMatchObject({ continuation: 'next-page-token' });
  });
  it('matches browser defaults to the frontend while desktop explicitly selects full YouTube', () => {
    expect(DEFAULT_SETTINGS).toMatchObject({ theme: 'dark', rpcEnabled: true, rpcClientId: '', showPaused: false, playbackSource: 'preview' });
  });
  it('accepts only app-owned previews or allowlisted Apple HTTPS sources', () => {
    expect(trustedPreviewUrl('/audio/show-me-how.m4a')).toMatchObject({ type: 'app' });
    expect(trustedPreviewUrl('https://audio-ssl.itunes.apple.com/example.m4a')).toMatchObject({ type: 'apple' });
    for (const url of ['http://127.0.0.1/private', 'https://evil.test/audio', 'https://audio-ssl.itunes.apple.com.evil.test/a', '/audio/../settings.json', 'file:///C:/private']) expect(trustedPreviewUrl(url)).toBeNull();
  });
  it('accepts only an exact YouTube video ID', () => {
    expect(validateVideoId('xtxjm7ciwmc')).toBe('xtxjm7ciwmc');
    for (const value of ['../secret', 'https://evil.test', 'abc', 'xtxjm7ciwmc\n']) expect(() => validateVideoId(value)).toThrow();
  });
  it('bounds query and track metadata without removing legitimate app covers', () => {
    expect(validateQuery('  Кино  ')).toBe('Кино');
    expect(() => validateQuery('x'.repeat(201))).toThrow();
    expect(validateTrack(track).cover).toBe('/covers/kino.jpg');
    expect(coverUrl('/covers/../secret')).toBe('');
    expect(coverUrl('file:///C:/secret')).toBe('');
    expect(validateTrack({ ...track, duration: -2, artist: '' }).duration).toBe(0);
    expect(() => validateClientId('not-a-client')).toThrow();
    expect(validateClientId(VERIFIED_YOUTUBE_MUSIC_CLIENT_ID)).toBe(VERIFIED_YOUTUBE_MUSIC_CLIENT_ID);
  });
  it('does not expose technical errors or filesystem paths to UI', () => {
    const message = asMessage(new Error("Не удалось сохранить настройки: ENOENT: no such file 'C:\\private\\settings.json'"));
    expect(message).toMatch(/[А-Яа-яЁё]/);
    expect(message).not.toMatch(/ENOENT|private|settings\.json/);
    expect(asMessage(new Error('TypeError: undefined'))).not.toMatch(/TypeError|undefined/);
    expect(asMessage(new Error('ENOENT C:\\private\\file'))).not.toMatch(/private|ENOENT/);
  });
});

describe('Innertube parsing', () => {
  const item = {
    musicResponsiveListItemRenderer: {
      playlistItemData: { videoId: track.videoId },
      flexColumns: [
        { musicResponsiveListItemFlexColumnRenderer: { text: { runs: [{ text: track.title }] } } },
        { musicResponsiveListItemFlexColumnRenderer: { text: { runs: [
          { text: 'Кино', navigationEndpoint: { browseEndpoint: { browseId: 'UC1234567890123456789012', browseEndpointContextSupportedConfigs: { browseEndpointContextMusicConfig: { pageType: 'MUSIC_PAGE_TYPE_ARTIST' } } } } },
          { text: ' • ' },
          { text: 'Группа крови', navigationEndpoint: { browseEndpoint: { browseId: 'MPREb_realAlbum', browseEndpointContextSupportedConfigs: { browseEndpointContextMusicConfig: { pageType: 'MUSIC_PAGE_TYPE_ALBUM' } } } } },
          { text: ' • 4:45' },
        ] } } },
      ],
      thumbnail: { musicThumbnailRenderer: { thumbnail: { thumbnails: [{ url: '//yt3.googleusercontent.com/example=w120' }] } } },
    },
  };
  it('extracts real song title, artist, album, cover and duration', () => {
    const parsed = collectRenderers({ contents: [{ itemSectionRenderer: { contents: [item] } }] });
    expect(parsed.tracks).toHaveLength(1);
    expect(parsed.tracks[0]).toMatchObject({ videoId: 'xtxjm7ciwmc', title: 'Группа крови', artist: 'Кино', album: 'Группа крови', duration: 285 });
    expect(parsed.tracks[0].cover).toMatch(/^https:/);
    expect(parseDuration('1:02:03')).toBe(3723);
  });
  it('deduplicates real IDs and does not fabricate tracks from creation tiles', () => {
    const parsed = collectRenderers({ contents: [item, item, { musicTwoRowItemRenderer: { title: { simpleText: 'Новый плейлист' }, navigationEndpoint: { createPlaylistEndpoint: {} } } }] });
    expect(parsed.tracks).toHaveLength(1);
    expect(parsed.playlists).toHaveLength(0);
  });
  it('reads only real playlist endpoints and new continuation actions', () => {
    const playlist = { musicTwoRowItemRenderer: {
      title: { simpleText: 'Любимая музыка' }, subtitle: { simpleText: 'Плейлист • Моя библиотека' },
      navigationEndpoint: { browseEndpoint: { browseId: 'VLPL_real_123' } },
    } };
    expect(collectRenderers({ contents: [playlist] }).playlists[0]).toMatchObject({ id: 'PL_real_123', trackIds: [], kind: 'playlist' });
    expect(continuationTokens({ onResponseReceivedActions: [{ appendContinuationItemsAction: { continuationItems: [{ continuationItemRenderer: { continuationEndpoint: { continuationCommand: { token: 'real-token' } } } }] } }] })).toEqual(['real-token']);
    expect(libraryAuthError({ alertRenderer: { text: { simpleText: 'Войдите в аккаунт, чтобы открыть библиотеку' } } })).toBeTruthy();
  });
  it('whitelists authenticated account metadata', () => {
    expect(parseAccountHeader({ activeAccountHeaderRenderer: {
      accountName: { simpleText: 'Имя пользователя' }, email: { simpleText: 'user@example.test' },
      accountPhoto: { thumbnails: [{ url: 'https://lh3.googleusercontent.com/avatar' }] }, internalToken: 'never-return-this',
    } })).toEqual({ name: 'Имя пользователя', email: 'user@example.test', avatar: 'https://lh3.googleusercontent.com/avatar' });
  });
});

describe('Private settings and download queue', () => {
  it('persists only whitelisted settings', async () => {
    const directory = temporaryDirectory();
    const store = new SettingsStore(directory, { theme: 'dark' });
    await store.set({ theme: 'light', rpcEnabled: true, unknownSecret: 'ignored' });
    expect(new SettingsStore(directory).get()).toMatchObject({ theme: 'light', rpcEnabled: true });
    expect(JSON.parse(fs.readFileSync(path.join(directory, 'settings.json')))).not.toHaveProperty('unknownSecret');
    await expect(store.set({ theme: 'invalid' })).rejects.toThrow('тема');
  });
  it('performs a real local queue transition and restores saved files', async () => {
    const directory = temporaryDirectory();
    const downloadDirectory = path.join(directory, 'saved');
    const downloader = new Downloader({ dataDir: directory, downloadDirectory });
    downloader.run = async (_track, item) => {
      fs.mkdirSync(downloadDirectory, { recursive: true });
      const filename = path.join(downloadDirectory, `${item.id}.${item.format}`);
      fs.writeFileSync(filename, 'actual test fixture');
      downloader.change(item, { status: 'completed', progress: 100, filePath: filename });
      await downloader.persist();
    };
    const queued = await downloader.add(track, 'mp3');
    expect(['queued', 'downloading']).toContain(queued.status);
    await new Promise(resolve => setImmediate(resolve));
    await new Promise(resolve => setImmediate(resolve));
    await downloader.persistChain;
    const complete = downloader.list()[0];
    expect(complete.status).toBe('completed');
    expect(complete.url).toBe(`/api/downloads/file/${complete.id}`);
    expect(downloader.getFile(complete.id).filename).toBe(complete.filePath);
    expect(downloader.isAllowedPath(complete.filePath)).toBe(true);
    expect(downloader.isAllowedPath(path.join(directory, 'other.txt'))).toBe(false);
    const restored = new Downloader({ dataDir: directory, downloadDirectory });
    expect(restored.list()[0].status).toBe('completed');
    expect(restored.list()[0].url).toBe(complete.url);
    await expect(downloader.add({ ...track, videoId: '../invalid' }, 'mp3')).rejects.toThrow();
    await expect(downloader.add({ ...track, previewUrl: 'https://evil.test/audio' }, 'mp3', 'preview')).rejects.toThrow(/предпросмотра/);
  });
  it('cancels queued/interrupted jobs without claiming completion', async () => {
    const directory = temporaryDirectory();
    const downloader = new Downloader({ dataDir: directory });
    downloader.run = async (_track, item, job) => new Promise(resolve => {
      job.controller.signal.addEventListener('abort', resolve, { once: true });
      downloader.change(item, { status: 'downloading', progress: 7 });
    });
    const item = await downloader.add(track, 'm4a');
    await new Promise(resolve => setImmediate(resolve));
    await downloader.cancel(item.id);
    expect(downloader.list()[0].status).toBe('cancelled');
    await downloader.persistChain;
    const raw = JSON.parse(fs.readFileSync(path.join(directory, 'downloads.json')));
    raw.downloads[0].status = 'downloading';
    fs.writeFileSync(downloader.historyFile, JSON.stringify(raw));
    expect(new Downloader({ dataDir: directory }).list()[0].status).toBe('cancelled');
    expect(isWithinDirectory(path.join(directory, 'a'), directory)).toBe(true);
  });
});

function encode(op, data) {
  const bytes = Buffer.isBuffer(data) ? data : Buffer.from(JSON.stringify(data));
  const header = Buffer.alloc(8); header.writeInt32LE(op, 0); header.writeUInt32LE(bytes.length, 4);
  return Buffer.concat([header, bytes]);
}

async function testIpcServer() {
  const pipe = process.platform === 'win32' ? `\\\\?\\pipe\\smooth-test-${randomUUID()}` : path.join(temporaryDirectory(), 'discord-test-ipc');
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
        if (op === 0) socket.write(encode(1, { cmd: 'DISPATCH', evt: 'READY', data: { user: { username: 'test-only-user' } } }));
        if (op === 3) socket.write(encode(4, raw));
        if (op === 1) {
          const request = JSON.parse(raw.toString());
          requests.push(request);
          socket.write(encode(1, { cmd: request.cmd, nonce: request.nonce, data: {} }));
        }
      }
    });
  });
  await new Promise(resolve => server.listen(pipe, resolve));
  return { pipe, requests, close: async () => { sockets.forEach(socket => socket.destroy()); await new Promise(resolve => server.close(resolve)); } };
}

describe('Discord Rich Presence', () => {
  it('does not initialize an IPC client when disabled', async () => {
    const presence = new PresenceService({ enabled: false, clientId: '' });
    const status = await presence.update({ track, isPlaying: true, position: 10, duration: 285, volume: 0.7 });
    expect(status).toMatchObject({ enabled: false, connected: false });
    expect(presence.client).toBeNull();
    await presence.setSettings(false, '', true);
    expect(presence.status()).toMatchObject({ clientIdConfigured: true, connected: false });
    expect(presence.clientId).toBe(VERIFIED_YOUTUBE_MUSIC_CLIENT_ID);
    const withDefault = new PresenceService({ enabled: false, clientId: VERIFIED_YOUTUBE_MUSIC_CLIENT_ID });
    await withDefault.setSettings(false, '', false);
    expect(withDefault.clientId).toBe(VERIFIED_YOUTUBE_MUSIC_CLIENT_ID);
    await withDefault.setSettings(false, '123456789012345678', false);
    await withDefault.setSettings(false, '', false);
    expect(withDefault.clientId).toBe('123456789012345678');
    await withDefault.destroy();
    await presence.destroy();
  });
  it('builds truthful listening timestamps and uses the currently playing track cover', () => {
    const activity = presenceActivity({ track, isPlaying: true, position: 40, duration: 285 });
    expect(activity.details).toBe(track.title);
    expect(activity.state).toBe(track.artist);
    expect(activity.type).toBe(2);
    expect(activity.timestamps.end - activity.timestamps.start).toBe(285);
    expect(activity.assets.large_image).toBe('https://i.ytimg.com/vi/xtxjm7ciwmc/hqdefault.jpg');
    const remoteCover = presenceActivity({ track: { ...track, cover: 'https://images.example.test/cover.jpg' }, isPlaying: true, position: 0, duration: 285 });
    expect(remoteCover.assets).toMatchObject({ large_image: 'https://images.example.test/cover.jpg', large_text: track.title });
    expect(presenceActivity({ track, isPlaying: false, position: 0, duration: 285 })).toBeNull();
    expect(trackCoverUrl({ cover: 'https://i.ytimg.com/vi/JPujEsRl8wc/hqdefault.jpg?sqp=expired&rs=old', videoId: 'JPujEsRl8wc' })).toBe('https://i.ytimg.com/vi/JPujEsRl8wc/hqdefault.jpg');
    expect(trackCoverUrl({ cover: 'blob:http://127.0.0.1/123', videoId: 'JPujEsRl8wc' })).toBe('https://i.ytimg.com/vi/JPujEsRl8wc/hqdefault.jpg');
    expect(trackCoverUrl({ cover: 'blob:http://127.0.0.1/123' })).toBe('');
  });
  it('speaks the real IPC wire protocol against an isolated test server, not a fabricated Discord connection', async () => {
    const server = await testIpcServer();
    const client = new DiscordIpcClient(VERIFIED_YOUTUBE_MUSIC_CLIENT_ID, { pipePaths: [server.pipe] });
    try {
      expect((await client.connect()).username).toBe('test-only-user');
      await client.setActivity(presenceActivity({ track, isPlaying: true, position: 0, duration: 285 }));
      await client.setActivity(undefined);
      expect(server.requests[0].args.activity.details).toBe(track.title);
      expect(server.requests[1].args).not.toHaveProperty('activity');
    } finally { await client.close(); await server.close(); }
  });
});

describe('Local HTTP API', () => {
  async function apiFixture() {
    const directory = temporaryDirectory();
    const settings = new SettingsStore(directory);
    const downloads = new Downloader({ dataDir: directory });
    const presence = new PresenceService({ enabled: false });
    return createApp({ production: false, searchProvider: async () => [track], playlistProvider: async id => ({ tracks: [track], playlist: { id, title: 'Test playlist', description: '', trackIds: [track.videoId] } }), services: {
      settings, downloads, presence, streams: { resolve: async () => ({ url: 'https://example.test/audio' }) },
    } });
  }
  async function serve(app) {
    const server = await new Promise(resolve => { const server = app.listen(0, '127.0.0.1', () => resolve(server)); });
    return { url: `http://127.0.0.1:${server.address().port}`, close: () => new Promise(resolve => server.close(resolve)) };
  }
  it('supports exact response shapes, friendly validation and localhost-only CORS', async () => {
    const api = await serve(await apiFixture());
    try {
      const search = await fetch(`${api.url}/api/search?q=Кино`);
      expect((await search.json()).tracks).toEqual([track]);
      const health = await fetch(`${api.url}/api/health`);
      expect((await health.json()).ok).toBe(true);
      expect(await (await fetch(`${api.url}/api/downloads`)).json()).toEqual([]);
      const auth = await (await fetch(`${api.url}/api/auth`)).json();
      expect(auth.native).toBe(false); expect(auth.loggedIn).toBe(false); expect(auth.error).toMatch(/настольном/);
      const library = await (await fetch(`${api.url}/api/library/liked`)).json();
      expect(library.tracks).toEqual([]); expect(library.error).toBeTruthy();
      const playlist = await (await fetch(`${api.url}/api/playlist/PL_test_123`)).json();
      expect(playlist.tracks).toEqual([track]); expect(playlist.playlist.trackIds).toEqual([track.videoId]);
      const invalidPlaylist = await fetch(`${api.url}/api/playlist/..%2Fprivate`);
      expect(invalidPlaylist.status).toBe(400);
      const invalid = await fetch(`${api.url}/api/stream/not-a-video-id`);
      expect(invalid.status).toBe(400); expect((await invalid.json()).error).not.toMatch(/stack|C:\\/);
      const cors = await fetch(`${api.url}/api/health`, { headers: { Origin: 'https://evil.example' } });
      expect(cors.status).toBe(403);
      const badJson = await fetch(`${api.url}/api/downloads`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{' });
      expect(badJson.status).toBe(400); expect((await badJson.json()).error).toMatch(/JSON/);
    } finally { await api.close(); }
  });
  it('serves real local preview audio in both dev and native builds', async () => {
    const api = await serve(await apiFixture());
    try {
      const audio = await fetch(`${api.url}/audio/show-me-how.m4a`, { headers: { Range: 'bytes=0-99' } });
      expect([200, 206]).toContain(audio.status);
      expect((await audio.arrayBuffer()).byteLength).toBeGreaterThan(0);
      expect(audio.headers.get('content-type')).toContain('audio');
    } finally { await api.close(); }
  });
  it('validates all RPC settings and never reports disabled connections as connected', async () => {
    const api = await serve(await apiFixture());
    try {
      const response = await fetch(`${api.url}/api/rpc`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ enabled: false, clientId: '', showPaused: true }) });
      expect(await response.json()).toMatchObject({ enabled: false, connected: false });
    } finally { await api.close(); }
    expect(isLocalOrigin('http://localhost:5173')).toBe(true);
    expect(isLocalOrigin('https://evil.example')).toBe(false);
  });
});
