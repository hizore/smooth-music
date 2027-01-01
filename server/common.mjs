import path from 'node:path';

export class ServiceError extends Error {
  constructor(message, status = 400, code = 'INVALID_REQUEST') {
    super(message);
    this.name = 'ServiceError';
    this.status = status;
    this.code = code;
  }
}

export function asMessage(error, fallback = 'Не удалось выполнить запрос.') {
  let message = error instanceof Error ? error.message : typeof error === 'string' ? error : '';
  message = message.replace(/^Error invoking remote method[^:]+:\s*(?:Error:\s*)?/i, '').trim();
  if (!message) return fallback;
  if (/\b(?:ENOENT|EACCES|EPERM)\b/i.test(message)) return 'Не удалось открыть или сохранить файл. Проверьте доступ к папке.';
  if (/\b(?:ECONNREFUSED|ETIMEDOUT|ENOTFOUND|ENETUNREACH)\b|fetch failed|connect timeout|ERR_(?:INTERNET|NETWORK|PROXY|CONNECTION)/i.test(message)) return 'Не удалось подключиться. Проверьте интернет и настройки сети.';
  const technical = message.search(/\b(?:TypeError|ReferenceError|SyntaxError|Cannot|undefined|exception|stack trace|internal|Proxy CONNECT returned)\b|(?:[A-Za-z]:[\\/]|\/(?:Users|home|tmp|private|var)\/)/i);
  if (technical >= 0) {
    if (technical === 0 || !/[А-Яа-яЁё]/.test(message.slice(0, technical))) return fallback;
    return `${message.slice(0, technical).replace(/[\s:;.]+$/g, '')}.`.slice(0, 600);
  }
  return /[А-Яа-яЁё]/.test(message) ? message.slice(0, 600) : fallback;
}

export function validateVideoId(value) {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]{11}$/.test(value)) {
    throw new ServiceError('Некорректный идентификатор видео YouTube.');
  }
  return value;
}

export function validateQuery(value) {
  if (typeof value !== 'string') throw new ServiceError('Введите название трека или исполнителя.');
  const query = value.trim();
  if (!query || query.length > 200 || /[\u0000-\u001f\u007f]/.test(query)) {
    throw new ServiceError('Поисковый запрос должен содержать от 1 до 200 символов.');
  }
  return query;
}

export function text(value, max = 300) {
  return typeof value === 'string' ? value.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, max) : '';
}

export function httpsUrl(value) {
  if (typeof value !== 'string' || !value || value.length > 2048) return '';
  try {
    const url = new URL(value.startsWith('//') ? `https:${value}` : value);
    return url.protocol === 'https:' && !url.username && !url.password ? url.href : '';
  } catch { return ''; }
}

export function coverUrl(value) {
  const remote = httpsUrl(value);
  if (remote) return remote;
  if (typeof value !== 'string' || value.length > 2048 || /[\\u0000-\\u001f]/.test(value)) return '';
  // Only app-owned image URLs, never filesystem paths or path traversal.
  if (/^\/(?:covers|images)\/[A-Za-z0-9_./-]+$/.test(value) && !value.split('/').includes('..')) return value;
  return '';
}

export function validateTrack(value, { allowLocal = false } = {}) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new ServiceError('Некорректные данные трека.');
  }
  const hasLocalAudio = allowLocal && typeof value.audioUrl === 'string' && value.audioUrl.trim().length > 0 && value.audioUrl.length <= 4096;
  const videoId = hasLocalAudio && !value.videoId ? '' : validateVideoId(value.videoId);
  const duration = Number(value.duration);
  const track = {
    id: text(value.id, 100) || videoId,
    title: text(value.title, 300),
    artist: text(value.artist, 300),
    album: text(value.album, 300),
    cover: coverUrl(value.cover),
    videoId,
    duration: Number.isFinite(duration) ? Math.max(0, Math.min(duration, 86_400)) : 0,
  };
  if (!track.title) throw new ServiceError('У трека нет названия.');
  if (!track.id) throw new ServiceError('У локального трека нет идентификатора.');
  // Local playback URLs are accepted only by the desktop download lookup, never as remote inputs.
  if (typeof value.previewUrl === 'string' && value.previewUrl.length <= 2048) track.previewUrl = value.previewUrl;
  if (typeof value.audioUrl === 'string' && value.audioUrl.length <= 4096) track.audioUrl = value.audioUrl;
  if (typeof value.isPreview === 'boolean') track.isPreview = value.isPreview;
  if (typeof value.accent === 'string' && /^#[a-f0-9]{3,8}$/i.test(value.accent)) track.accent = value.accent;
  return track;
}

export function validateDownloadKind(value = 'full') {
  if (value !== 'full' && value !== 'preview') throw new ServiceError('Выберите полный трек или короткий предпросмотр.');
  return value;
}

export function validateFormat(value) {
  if (!['auto', 'mp3', 'm4a'].includes(value)) throw new ServiceError('Формат загрузки: автоматически, MP3 или M4A.');
  return value;
}

export function validateDownloadId(value) {
  if (typeof value !== 'string' || !/^[a-zA-Z0-9_-]{1,100}$/.test(value)) {
    throw new ServiceError('Некорректный идентификатор загрузки.');
  }
  return value;
}

export function validateClientId(value) {
  if (typeof value !== 'string') throw new ServiceError('Укажите Discord Application Client ID.');
  const clientId = value.trim();
  if (!/^\d{17,20}$/.test(clientId)) throw new ServiceError('Discord Client ID — число из 17–20 цифр.');
  return clientId;
}

export function finiteNumber(value, fallback = 0) {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

export function sanitizeFilename(value) {
  let result = text(value, 140)
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/[. ]+$/g, '')
    .trim();
  result = result.replace(/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i, '_$1');
  return result || 'track';
}

export function isWithinDirectory(filename, directory) {
  const relative = path.relative(path.resolve(directory), path.resolve(filename));
  return relative === '' || (!relative.startsWith(`..${path.sep}`) && relative !== '..' && !path.isAbsolute(relative));
}

export function validatePlaylistId(value) {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]{1,200}$/.test(value) || value.startsWith('FE')) {
    throw new ServiceError('Некорректный идентификатор плейлиста YouTube.');
  }
  return value;
}

export function validateLibraryKind(value) {
  if (!['liked', 'playlists', 'history'].includes(value)) throw new ServiceError('Неизвестный раздел библиотеки.');
  return value;
}

export function publicError(error, fallback = 'Не удалось выполнить запрос.') {
  return { error: asMessage(error, fallback) };
}
