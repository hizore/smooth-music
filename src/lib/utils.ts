import type { AppSettings, Track } from '../types';

export function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const rounded = Math.floor(seconds);
  return `${Math.floor(rounded / 60)}:${String(rounded % 60).padStart(2, '0')}`;
}

export function pluralTracks(count: number): string {
  const last = count % 10;
  const lastTwo = count % 100;
  if (last === 1 && lastTwo !== 11) return `${count} трек`;
  if (last >= 2 && last <= 4 && (lastTwo < 12 || lastTwo > 14)) return `${count} трека`;
  return `${count} треков`;
}

export function pluralSongs(count: number): string {
  if (count === 0) return 'Нет треков';
  const last = count % 10;
  const lastTwo = count % 100;
  if (last === 1 && lastTwo !== 11) return `${count} любимый трек`;
  if (last >= 2 && last <= 4 && (lastTwo < 12 || lastTwo > 14)) return `${count} любимых трека`;
  return `${count} любимых треков`;
}

export function uid(prefix = 'id'): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function trackDuration(tracks: Track[]): string {
  const minutes = Math.round(tracks.reduce((sum, track) => sum + track.duration, 0) / 60);
  if (minutes < 60) return `${minutes} мин.`;
  return `${Math.floor(minutes / 60)} ч. ${minutes % 60} мин.`;
}

let desktopStorageCache: Record<string, unknown> | null = null;

export function setDesktopStorage(state: Record<string, unknown>): void {
  desktopStorageCache = Object.assign(Object.create(null), state);
}

export function readStorage<T>(key: string, fallback: T): T {
  try {
    const cached = desktopStorageCache && Object.hasOwn(desktopStorageCache, key);
    const value = cached ? null : localStorage.getItem(`smooth:${key}`);
    if (!cached && !value) return fallback;
    const parsed: unknown = cached ? desktopStorageCache![key] : JSON.parse(value!);
    if (Array.isArray(fallback) && !Array.isArray(parsed)) return fallback;
    if (typeof fallback === 'number' && (typeof parsed !== 'number' || !Number.isFinite(parsed))) return fallback;
    if (typeof fallback === 'string' && typeof parsed !== 'string') return fallback;
    if (typeof fallback === 'boolean' && typeof parsed !== 'boolean') return fallback;
    return parsed as T;
  } catch {
    return fallback;
  }
}

export function writeStorage<T>(key: string, value: T): void {
  try { localStorage.setItem(`smooth:${key}`, JSON.stringify(value)); } catch { /* Storage may be unavailable in private browsing. */ }
  if (desktopStorageCache && typeof window !== 'undefined' && window.smoothDesktop?.setUiState) {
    desktopStorageCache[key] = value;
    void window.smoothDesktop.setUiState(key, value).catch(() => {});
  }
}

export function defaultSettings(): AppSettings {
  return {
    theme: 'dark',
    palette: 'lavender',
    rpcEnabled: true,
    rpcClientId: '',
    showPaused: false,
    downloadFormat: 'auto',
    reduceMotion: false,
    sidebarCollapsed: false,
    playbackSource: 'preview',
  };
}

export function resolveAudioSource(track: Track, preview: boolean): string | undefined {
  return track.audioUrl || (preview ? track.previewUrl : undefined);
}

export function safeExternal(url: string): boolean {
  try { return ['https:', 'http:'].includes(new URL(url).protocol); } catch { return false; }
}

export function youtubeUrl(track: Track): string {
  return `https://music.youtube.com/watch?v=${encodeURIComponent(track.videoId)}`;
}

export function classNames(...names: Array<string | false | null | undefined>): string {
  return names.filter(Boolean).join(' ');
}

export function friendlyMessage(message: string, type: 'success' | 'error' | 'info'): string {
  const text = String(message || '').replace(/^Error:\s*/i, '').split('\n')[0];
  if (!/^[\x20-\x7e]+$/.test(text)) return text.slice(0, 200);
  if (/discord|rpc/i.test(text)) return 'Запустите Discord и проверьте настройки Rich Presence.';
  if (/download|yt-dlp|ffmpeg|enoent|spawn/i.test(text)) return 'Загрузка пока недоступна. Проверьте настройки загрузок в настольной версии.';
  if (/youtube|player|playback|video/i.test(text)) return 'Этот трек сейчас недоступен. Попробуйте другой или откройте его в YouTube Music.';
  if (/network|fetch|timeout|offline/i.test(text)) return 'Не удалось подключиться. Проверьте интернет и попробуйте ещё раз.';
  return type === 'error' ? 'Не удалось выполнить действие. Попробуйте ещё раз.' : 'Сейчас это действие недоступно. Попробуйте ещё раз.';
}
