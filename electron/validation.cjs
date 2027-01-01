class ServiceError extends Error {
  constructor(message, status = 400, code = 'INVALID_REQUEST') { super(message); this.name = 'ServiceError'; this.status = status; this.code = code; }
}

function text(value, max = 300) {
  return typeof value === 'string' ? value.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, max) : '';
}

function finiteNumber(value, fallback = 0) { return typeof value === 'number' && Number.isFinite(value) ? value : fallback; }

function validateVideoId(value) {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]{11}$/.test(value)) throw new ServiceError('Некорректный идентификатор видео YouTube.');
  return value;
}

function friendlyError(error, fallback = 'Не удалось выполнить действие. Попробуйте ещё раз.') {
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

function coverUrl(value) {
  const remote = httpsUrl(value);
  if (remote) return remote;
  if (typeof value !== 'string' || value.length > 2048 || /[\\u0000-\\u001f]/.test(value)) return '';
  if (/^\/(?:covers|images)\/[A-Za-z0-9_./-]+$/.test(value) && !value.split('/').includes('..')) return value;
  return '';
}

function httpsUrl(value) {
  if (typeof value !== 'string' || !value || value.length > 2048) return '';
  try { const url = new URL(value.startsWith('//') ? `https:${value}` : value); return url.protocol === 'https:' && !url.username && !url.password ? url.href : ''; } catch { return ''; }
}

function validateTrack(value, { allowLocal = false } = {}) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new ServiceError('Некорректные данные трека.');
  const hasLocalAudio = allowLocal && typeof value.audioUrl === 'string' && value.audioUrl.trim().length > 0 && value.audioUrl.length <= 4096;
  const videoId = hasLocalAudio && !value.videoId ? '' : validateVideoId(value.videoId);
  const duration = Number(value.duration);
  const track = {
    id: text(value.id, 100) || videoId,
    title: text(value.title, 300), artist: text(value.artist, 300), album: text(value.album, 300),
    cover: coverUrl(value.cover), videoId,
    duration: Number.isFinite(duration) ? Math.max(0, Math.min(duration, 86_400)) : 0,
  };
  if (!track.title) throw new ServiceError('У трека нет названия.');
  if (!track.id) throw new ServiceError('У локального трека нет идентификатора.');
  if (typeof value.previewUrl === 'string' && value.previewUrl.length <= 2048) track.previewUrl = value.previewUrl;
  if (typeof value.audioUrl === 'string' && value.audioUrl.length <= 4096) track.audioUrl = value.audioUrl;
  if (typeof value.isPreview === 'boolean') track.isPreview = value.isPreview;
  if (typeof value.accent === 'string' && /^#[a-f0-9]{3,8}$/i.test(value.accent)) track.accent = value.accent;
  return track;
}

function validateDownloadKind(value = 'full') {
  if (value !== 'full' && value !== 'preview') throw new ServiceError('Выберите полный трек или короткий предпросмотр.');
  return value;
}

function validateFormat(value) {
  if (!['auto', 'mp3', 'm4a'].includes(value)) throw new ServiceError('Формат загрузки: автоматически, MP3 или M4A.');
  return value;
}

function validateDownloadId(value) {
  if (typeof value !== 'string' || !/^[a-zA-Z0-9_-]{1,100}$/.test(value)) throw new ServiceError('Некорректный идентификатор загрузки.');
  return value;
}

function validateQuery(value) {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > 200 || /[\u0000-\u001f\u007f]/.test(value)) throw new ServiceError('Поисковый запрос должен содержать от 1 до 200 символов.');
  return value.trim();
}

function validatePlaylistId(value) {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]{1,200}$/.test(value) || value.startsWith('FE')) throw new ServiceError('Некорректный идентификатор плейлиста YouTube.');
  return value;
}

function validateLibraryKind(value) {
  if (!['liked', 'playlists', 'history'].includes(value)) throw new ServiceError('Неизвестный раздел библиотеки.');
  return value;
}

module.exports = { ServiceError, text, finiteNumber, friendlyError, coverUrl, validateVideoId, httpsUrl, validateTrack, validateFormat, validateDownloadId, validateQuery, validateLibraryKind, validateDownloadKind, validatePlaylistId };
