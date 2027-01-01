import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { UiStorage, UI_STORAGE_KEYS, UI_VALUE_LIMIT, UI_TOTAL_LIMIT } from '../ui-storage.mjs';

const directories = [];
function dataDir() {
  const root = process.env.SMOOTH_TEST_DATA_DIR || os.tmpdir();
  fs.mkdirSync(root, { recursive: true });
  const directory = fs.mkdtempSync(path.join(root, 'smooth-ui-storage-'));
  directories.push(directory);
  return directory;
}
afterEach(() => directories.splice(0).forEach(directory => fs.rmSync(directory, { recursive: true, force: true })));

describe('Persistent, private UI storage', () => {
  it('returns a plain object and has an exact fixed key whitelist', async () => {
    const directory = dataDir();
    const storage = new UiStorage({ dataDir: directory });
    expect(await storage.load()).toEqual({});
    expect(Array.isArray(storage.getState())).toBe(false);
    expect(UI_STORAGE_KEYS).toEqual(['playlists', 'liked', 'history', 'saved-albums', 'library-tracks', 'settings', 'downloads', 'current-track-id', 'current-track', 'queue', 'queue-tracks', 'volume', 'has-played']);
    for (const key of ['cookies', 'token', '../settings.json', 'C:\\private\\file', '__proto__', 'rpcClientId']) await expect(storage.set(key, {})).rejects.toThrow(/ключ/);
    expect(fs.existsSync(path.join(directory, 'settings.json'))).toBe(false);
  });
  it('stores parsed JSON values, not the renderer origin or localStorage prefix', async () => {
    const directory = dataDir();
    const storage = new UiStorage({ dataDir: directory });
    await storage.load();
    await storage.set('playlists', [{ id: 'local', title: 'Сохранённый плейлист', description: 'Тест', trackIds: [] }]);
    await storage.set('volume', 0.42);
    await storage.set('has-played', false);
    await storage.set('settings', { theme: 'light', rpcEnabled: false, rpcClientId: '', showPaused: false, downloadFormat: 'mp3', reduceMotion: false, playbackSource: 'preview' });
    const restored = new UiStorage({ dataDir: directory });
    expect(await restored.load()).toEqual(storage.getState());
    expect(restored.getState().volume).toBe(0.42);
    expect(typeof restored.getState().playlists).toBe('object');
    expect(Object.keys(JSON.parse(fs.readFileSync(path.join(directory, 'ui-storage.json'), 'utf8'))).sort()).toEqual(['has-played', 'playlists', 'settings', 'volume']);
  });
  it('serializes concurrent atomic writes and retains the latest state', async () => {
    const directory = dataDir();
    const storage = new UiStorage({ dataDir: directory });
    await storage.load();
    await Promise.all(Array.from({ length: 60 }, (_, index) => storage.set('volume', index / 100)));
    expect(storage.getState().volume).toBe(0.59);
    await storage.flush();
    const raw = fs.readFileSync(storage.filename, 'utf8');
    expect(JSON.parse(raw).volume).toBe(0.59);
    expect(fs.readdirSync(directory).filter(name => name.endsWith('.tmp'))).toEqual([]);
    expect((await new UiStorage({ dataDir: directory }).load()).volume).toBe(0.59);
  });
  it('returns copies so callers cannot mutate stored or persisted data', async () => {
    const directory = dataDir();
    const storage = new UiStorage({ dataDir: directory });
    await storage.load();
    const value = ['first'];
    await storage.set('liked', value);
    value.push('external mutation');
    const snapshot = storage.getState();
    snapshot.liked.push('snapshot mutation');
    expect(storage.getState().liked).toEqual(['first']);
    expect((await new UiStorage({ dataDir: directory }).load()).liked).toEqual(['first']);
  });
  it('rejects cookies, passwords, auth tokens and prototype pollution at any depth', async () => {
    const directory = dataDir();
    const storage = new UiStorage({ dataDir: directory });
    await storage.load();
    for (const value of [{ password: 'not-stored' }, { nested: [{ accessToken: 'not-stored' }] }, { googleCookies: 'not-stored' }, 'SAPISIDHASH secret', ['Bearer not-stored'], 'https://example.test/?access_token=not-stored', { ['__proto__']: { polluted: true } }]) {
      await expect(storage.set('settings', value)).rejects.toThrow(/нельзя|Недопустимое/);
    }
    expect(storage.getState()).toEqual({});
    await storage.set('playlists', [{ title: 'Password and cookies — обычный текст', description: 'Без секретных полей' }]);
    expect(storage.getState().playlists[0].title).toContain('обычный текст');
  });
  it('enforces per-value and total UTF-8 size limits atomically', async () => {
    const directory = dataDir();
    const storage = new UiStorage({ dataDir: directory });
    await storage.load();
    await expect(storage.set('current-track-id', 'x'.repeat(UI_VALUE_LIMIT + 1))).rejects.toThrow(/1 МБ/);
    expect(storage.getState()).toEqual({});
    await storage.set('history', 'a'.repeat(900_000));
    await storage.set('liked', 'b'.repeat(900_000));
    await storage.set('queue', 'c'.repeat(900_000));
    await storage.set('downloads', 'd'.repeat(900_000));
    await storage.set('playlists', 'e'.repeat(900_000));
    await expect(storage.set('saved-albums', 'f'.repeat(900_000))).rejects.toThrow(/5 МБ/);
    expect(storage.getState()).not.toHaveProperty('saved-albums');
    expect(fs.statSync(storage.filename).size).toBeLessThanOrEqual(UI_TOTAL_LIMIT);
    expect(JSON.parse(fs.readFileSync(storage.filename)).downloads).toHaveLength(900_000);
  });
  it('rejects non-JSON and cyclic values with friendly errors', async () => {
    const directory = dataDir();
    const storage = new UiStorage({ dataDir: directory });
    await storage.load();
    const circular = {}; circular.self = circular;
    for (const value of [undefined, BigInt(1), NaN, Infinity, () => 1, circular, new Map(), [,]]) await expect(storage.set('settings', value)).rejects.toThrow(/[А-Яа-яЁё]/);
  });
  it('loads safely from malformed storage and preserves the original before recovery', async () => {
    const directory = dataDir();
    const filename = path.join(directory, 'ui-storage.json');
    fs.writeFileSync(filename, '{broken JSON');
    const storage = new UiStorage({ dataDir: directory });
    expect(await storage.load()).toEqual({});
    await storage.set('volume', 0.3);
    const backups = fs.readdirSync(directory).filter(name => name.includes('.invalid-'));
    expect(backups).toHaveLength(1);
    expect(fs.readFileSync(path.join(directory, backups[0]), 'utf8')).toBe('{broken JSON');
    expect(JSON.parse(fs.readFileSync(filename))).toEqual({ volume: 0.3 });
  });
  it('never returns unknown keys or sensitive values from existing files', async () => {
    const directory = dataDir();
    fs.writeFileSync(path.join(directory, 'ui-storage.json'), JSON.stringify({ volume: 0.7, cookies: 'must-not-return', settings: { password: 'must-not-return' }, '../bad': true }));
    const storage = new UiStorage({ dataDir: directory });
    expect(await storage.load()).toEqual({ volume: 0.7 });
    await storage.set('has-played', false);
    const raw = JSON.parse(fs.readFileSync(storage.filename));
    expect(raw).toEqual({ volume: 0.7, 'has-played': false });
    expect(raw).not.toHaveProperty('cookies');
  });
  it('restricts files and directories where POSIX permissions are supported', async () => {
    const directory = dataDir();
    const storage = new UiStorage({ dataDir: directory });
    await storage.load();
    await storage.set('volume', 0.2);
    if (process.platform !== 'win32') {
      expect(fs.statSync(storage.filename).mode & 0o777).toBe(0o600);
      expect(fs.statSync(directory).mode & 0o777).toBe(0o700);
    } else expect(fs.existsSync(storage.filename)).toBe(true);
  });
});
