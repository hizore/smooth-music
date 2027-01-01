import type { DownloadItem, Playlist, RpcStatus, Track, WaveBatch, WaveRequest } from '../types';

export const isDesktop = () => Boolean(window.smoothDesktop?.isDesktop);
export const desktop = () => window.smoothDesktop;

export async function searchMusic(query: string): Promise<{ tracks: Track[]; playlists: Playlist[]; online: boolean; error?: string }> {
  try {
    if (desktop()) {
      const result = await desktop()!.search(query);
      return { tracks: result.tracks || [], playlists: result.playlists || [], online: true };
    }
    const response = await fetch(`/api/search?q=${encodeURIComponent(query)}`, { signal: AbortSignal.timeout(15000) });
    if (!response.ok) throw new Error('Каталог временно недоступен');
    const data = await response.json();
    return { tracks: Array.isArray(data.tracks) ? data.tracks : [], playlists: Array.isArray(data.playlists) ? data.playlists : [], online: true };
  } catch (error) {
    return { tracks: [], playlists: [], online: false, error: error instanceof Error ? error.message : 'Каталог временно недоступен' };
  }
}

export async function getRecommendations(): Promise<{ tracks: Track[]; error?: string }> {
  if (!desktop()?.getRecommendations) return { tracks: [], error: 'Персональные рекомендации доступны в настольном приложении после входа в YouTube Music.' };
  try { return await desktop()!.getRecommendations!(); }
  catch { return { tracks: [], error: 'Не удалось загрузить рекомендации. Попробуйте позже.' }; }
}

export async function getRemotePlaylist(id: string): Promise<{ tracks: Track[]; playlist?: Playlist; error?: string }> {
  if (desktop()?.getPlaylist) return desktop()!.getPlaylist!(id);
  const response = await fetch(`/api/playlist/${encodeURIComponent(id)}`, { signal: AbortSignal.timeout(25000) });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || 'Не удалось открыть плейлист YouTube Music.');
  return { tracks: Array.isArray(data.tracks) ? data.tracks : [], playlist: data.playlist, error: data.error };
}

export async function fetchWaveBatch(payload: WaveRequest): Promise<WaveBatch> {
  if (desktop()?.getWaveBatch) return desktop()!.getWaveBatch!(payload);
  const response = await fetch('/api/wave', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload), signal: AbortSignal.timeout(25_000),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || 'YouTube Music не ответил для волны.');
  return { tracks: Array.isArray(data.tracks) ? data.tracks : [], continuation: typeof data.continuation === 'string' ? data.continuation : '', source: data.source || 'radio' };
}

export async function convertLocalAudioFile(file: File): Promise<{ url: string; duration: number }> {
  const response = await fetch(`/api/local-audio/convert?name=${encodeURIComponent(file.name.slice(0, 250))}`, {
    method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: file, signal: AbortSignal.timeout(180_000),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || !data.url) throw new Error(data.error || 'Не удалось декодировать этот аудиоформат.');
  return { url: new URL(data.url, window.location.origin).href, duration: Number(data.duration) || 0 };
}

export async function requestDownload(track: Track, format: 'auto' | 'mp3' | 'm4a' = 'auto', kind: 'full' | 'preview' = 'full'): Promise<DownloadItem> {
  if (desktop()) return desktop()!.download(track, format, kind);
  const response = await fetch('/api/downloads', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ track, format, kind }),
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || 'Не удалось скачать трек');
  return data.download || data;
}

export async function getDownloads(): Promise<DownloadItem[]> {
  try {
    if (desktop()) return desktop()!.getDownloads();
    const response = await fetch('/api/downloads');
    if (!response.ok) return [];
    const data = await response.json();
    return Array.isArray(data) ? data : data.downloads || [];
  } catch { return []; }
}

export async function cancelDownload(id: string): Promise<void> {
  if (desktop()) return desktop()!.cancelDownload(id);
  const response = await fetch(`/api/downloads/${encodeURIComponent(id)}`, { method: 'DELETE' });
  if (!response.ok) throw new Error('Не удалось отменить загрузку');
}

export async function scanDownloadsFolder(): Promise<{ directory: string; downloads: DownloadItem[] }> {
  if (desktop()?.scanDownloadsFolder) return desktop()!.scanDownloadsFolder!();
  const response = await fetch('/api/downloads-scan', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}', signal: AbortSignal.timeout(60_000) });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || 'Не удалось проверить папку загрузок.');
  return { directory: String(data.directory || ''), downloads: Array.isArray(data.downloads) ? data.downloads : [] };
}

export async function openDownloadFolderInShell(): Promise<boolean> {
  if (desktop()?.openDownloadFolder) return desktop()!.openDownloadFolder!();
  return false;
}

export async function convertLocalDownload(id: string): Promise<{ url: string; duration: number }> {
  if (desktop()?.convertLocalDownload) return desktop()!.convertLocalDownload!(id);
  const response = await fetch('/api/local-audio/convert-item', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id }), signal: AbortSignal.timeout(240_000),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || !data.url) throw new Error(data.error || 'Не удалось подготовить этот формат для воспроизведения.');
  return { url: String(data.url), duration: Number(data.duration) || 0 };
}

export async function getRpcStatus(): Promise<RpcStatus> {
  if (desktop()) return desktop()!.getRpcStatus();
  try {
    const response = await fetch('/api/rpc');
    if (!response.ok) throw new Error();
    return response.json();
  } catch {
    return { enabled: true, connected: false, clientIdConfigured: false, error: 'Rich Presence доступен в настольном приложении.' };
  }
}

export async function updateRpc(enabled: boolean, clientId: string, showPaused: boolean): Promise<RpcStatus> {
  if (desktop()) return desktop()!.setRpcSettings(enabled, clientId, showPaused);
  const response = await fetch('/api/rpc', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ enabled, clientId, showPaused }),
  });
  if (!response.ok) {
    const data = await response.json();
    throw new Error(data.error || 'Не удалось подключить Discord');
  }
  return response.json();
}

export async function openExternal(url: string): Promise<void> {
  if (desktop()) await desktop()!.openExternal(url);
  else window.open(url, '_blank', 'noopener,noreferrer');
}

export async function revealFile(path: string): Promise<void> {
  if (desktop()) return desktop()!.revealFile(path);
  throw new Error('Открыть папку загрузки можно в настольном приложении.');
}

export interface LyricsResult { plainLyrics?: string; syncedLyrics?: string; instrumental?: boolean }

export async function fetchLyrics(track: Track): Promise<LyricsResult | null> {
  const query = new URLSearchParams({ track_name: track.title, artist_name: track.artist });
  const response = await fetch(`https://lrclib.net/api/get?${query}`, { signal: AbortSignal.timeout(10000) });
  if (!response.ok) return null;
  return response.json();
}
