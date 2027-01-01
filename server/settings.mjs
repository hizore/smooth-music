import fs from 'node:fs';
import path from 'node:path';
import { ServiceError, text } from './common.mjs';

export const PALETTE_IDS = Object.freeze(['lavender', 'ocean', 'mint', 'rose', 'amber', 'sunset', 'crimson', 'mono']);

export const DEFAULT_SETTINGS = Object.freeze({
  theme: 'dark',
  palette: 'lavender',
  rpcEnabled: true,
  rpcClientId: '',
  showPaused: false,
  downloadFormat: 'auto',
  downloadDirectory: undefined,
  reduceMotion: false,
  sidebarCollapsed: false,
  playbackSource: 'preview',
});

function boolean(value, fallback) {
  return typeof value === 'boolean' ? value : fallback;
}

export function normalizeSettings(input = {}, previous = DEFAULT_SETTINGS) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new ServiceError('Некорректные настройки.');
  const settings = { ...previous };
  if ('theme' in input) {
    if (!['dark', 'light', 'system'].includes(input.theme)) throw new ServiceError('Неизвестная тема.');
    settings.theme = input.theme;
  }
  if ('palette' in input) {
    if (!PALETTE_IDS.includes(input.palette)) throw new ServiceError('Неизвестная цветовая палитра.');
    settings.palette = input.palette;
  }
  if ('rpcEnabled' in input) settings.rpcEnabled = boolean(input.rpcEnabled, previous.rpcEnabled);
  if ('showPaused' in input) settings.showPaused = boolean(input.showPaused, previous.showPaused);
  if ('reduceMotion' in input) settings.reduceMotion = boolean(input.reduceMotion, previous.reduceMotion);
  if ('sidebarCollapsed' in input) settings.sidebarCollapsed = boolean(input.sidebarCollapsed, previous.sidebarCollapsed);
  if ('rpcClientId' in input) {
    const clientId = text(input.rpcClientId, 30);
    if (clientId && !/^\d{17,20}$/.test(clientId)) throw new ServiceError('Discord Client ID — число из 17–20 цифр.');
    settings.rpcClientId = clientId;
  }
  if ('downloadFormat' in input) {
    if (!['auto', 'mp3', 'm4a'].includes(input.downloadFormat)) throw new ServiceError('Формат загрузки: автоматически, MP3 или M4A.');
    settings.downloadFormat = input.downloadFormat;
  }
  if ('downloadDirectory' in input) {
    if (input.downloadDirectory === undefined || input.downloadDirectory === '') delete settings.downloadDirectory;
    else if (typeof input.downloadDirectory !== 'string' || input.downloadDirectory.length > 1000 || /[\u0000-\u001f]/.test(input.downloadDirectory)) {
      throw new ServiceError('Некорректная папка загрузок.');
    } else settings.downloadDirectory = path.resolve(input.downloadDirectory);
  }
  if ('playbackSource' in input) {
    if (!['preview', 'youtube'].includes(input.playbackSource)) throw new ServiceError('Неизвестный источник воспроизведения.');
    settings.playbackSource = input.playbackSource;
  }
  return settings;
}

export class SettingsStore {
  constructor(dataDir, defaults = {}) {
    this.dataDir = path.resolve(dataDir);
    this.filename = path.join(this.dataDir, 'settings.json');
    this.defaults = normalizeSettings(defaults, DEFAULT_SETTINGS);
    this.settings = { ...this.defaults };
    this.loadError = undefined;
    this.load();
  }

  load() {
    try {
      const parsed = JSON.parse(fs.readFileSync(this.filename, 'utf8'));
      this.settings = normalizeSettings(parsed, this.defaults);
    } catch (error) {
      if (error.code !== 'ENOENT') this.loadError = 'Не удалось прочитать сохранённые настройки. Используются настройки по умолчанию.';
    }
  }

  get() { return { ...this.settings }; }

  async set(input) {
    const next = normalizeSettings(input, this.settings);
    await fs.promises.mkdir(this.dataDir, { recursive: true, mode: 0o700 });
    const temporary = `${this.filename}.${process.pid}.tmp`;
    try {
      await fs.promises.writeFile(temporary, `${JSON.stringify(next, null, 2)}\n`, { mode: 0o600 });
      await fs.promises.rename(temporary, this.filename);
    } catch (error) {
      await fs.promises.rm(temporary, { force: true }).catch(() => {});
      throw new ServiceError(`Не удалось сохранить настройки: ${error.message}`, 500, 'SETTINGS_WRITE_FAILED');
    }
    this.settings = next;
    return this.get();
  }
}

export function defaultDataDir() {
  if (process.env.SMOOTH_DATA_DIR) return path.resolve(process.env.SMOOTH_DATA_DIR);
  if (process.platform === 'win32') return path.join(process.env.APPDATA || process.env.USERPROFILE || process.cwd(), 'Smooth Music');
  return path.join(process.env.XDG_CONFIG_HOME || path.join(process.env.HOME || process.cwd(), '.config'), 'smooth-music');
}
