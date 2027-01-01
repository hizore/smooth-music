import { ServiceError, validateQuery, validatePlaylistId, text, httpsUrl } from './common.mjs';
import { proxyFetch } from './network.mjs';

const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;
let publicConfig = null;
let publicConfigExpiresAt = 0;
const searchCache = new Map();
const anonymousCookies = new Map();
const ANONYMOUS_COOKIE_NAMES = new Set(['YSC', 'VISITOR_INFO1_LIVE', 'VISITOR_PRIVACY_METADATA', '__Secure-YNID', '__Secure-ROLLOUT_TOKEN', '__Secure-YEC', 'GPS']);

function storeAnonymousCookies(response) {
  const cookies = response.headers.getSetCookie?.() || [];
  for (const raw of cookies) {
    const first = raw.split(';')[0];
    const separator = first.indexOf('=');
    if (separator <= 0) continue;
    const name = first.slice(0, separator).trim();
    const value = first.slice(separator + 1).trim();
    if (!ANONYMOUS_COOKIE_NAMES.has(name)) continue;
    const expires = raw.match(/;\s*Max-Age=(\d+)/i)?.[1];
    if (expires !== undefined && Number(expires) <= 0) anonymousCookies.delete(name);
    else anonymousCookies.set(name, value);
  }
  while (anonymousCookies.size > 20) anonymousCookies.delete(anonymousCookies.keys().next().value);
}

// Public web-client configuration; it is not an OAuth client secret and contains no account credentials.
export const PUBLIC_YOUTUBE_MUSIC_CONFIG = Object.freeze({
  apiKey: 'AIzaSyC9XL3ZjWddXya6X74dJoCTL-WEYFDNX30',
  clientName: 'WEB_REMIX',
  clientVersion: '1.20261213.16.00',
});

export function getRuns(value) {
  if (!value || typeof value !== 'object') return [];
  if (Array.isArray(value.runs)) return value.runs;
  if (typeof value.simpleText === 'string') return [{ text: value.simpleText }];
  return [];
}

export function getText(value, max = 500) {
  return text(value?.simpleText || getRuns(value).map(run => run?.text || '').join(''), max);
}

export function parseDuration(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return Math.max(0, Math.min(86_400, value));
  const input = (typeof value === 'object' ? getText(value) : String(value || '')).trim().replace(/^[•·|]\s*/, '').trim();
  if (/^\d+$/.test(input.trim())) return Math.min(86_400, Number(input));
  const parts = input.trim().split(':');
  if (parts.length >= 2 && parts.length <= 3 && parts.every(part => /^\d{1,3}$/.test(part))) {
    return parts.reduce((total, part) => total * 60 + Number(part), 0);
  }
  let result = 0;
  const hours = input.match(/(\d+)\s*(?:ч(?:ас(?:а|ов)?)?|hours?|hrs?)/i);
  const minutes = input.match(/(\d+)\s*(?:мин(?:ут(?:а|ы)?)?|minutes?|mins?)/i);
  const seconds = input.match(/(\d+)\s*(?:сек(?:унд(?:а|ы)?)?|seconds?|secs?)/i);
  if (hours) result += Number(hours[1]) * 3600;
  if (minutes) result += Number(minutes[1]) * 60;
  if (seconds) result += Number(seconds[1]);
  return result;
}

export function lastThumbnail(renderer) {
  const thumbnails = renderer?.thumbnail?.musicThumbnailRenderer?.thumbnail?.thumbnails
    || renderer?.thumbnail?.thumbnails
    || renderer?.thumbnailRenderer?.thumbnail?.thumbnails
    || renderer?.thumbnailRenderer?.thumbnails
    || renderer?.thumbnail?.croppedSquareThumbnailRenderer?.thumbnail?.thumbnails
    || renderer?.thumbnail?.thumbnails || [];
  for (let index = thumbnails.length - 1; index >= 0; index -= 1) {
    const url = httpsUrl(thumbnails[index]?.url);
    if (url) return url;
  }
  return '';
}

function videoIdFor(item) {
  const ids = [
    item?.playlistItemData?.videoId,
    item?.videoId,
    item?.overlay?.musicItemThumbnailOverlayRenderer?.content?.musicPlayButtonRenderer?.playNavigationEndpoint?.watchEndpoint?.videoId,
    item?.doubletapEndpoint?.watchEndpoint?.videoId,
    item?.navigationEndpoint?.watchEndpoint?.videoId,
    item?.title?.runs?.[0]?.navigationEndpoint?.watchEndpoint?.videoId,
    item?.flexColumns?.[0]?.musicResponsiveListItemFlexColumnRenderer?.text?.runs?.[0]?.navigationEndpoint?.watchEndpoint?.videoId,
  ];
  return ids.find(value => typeof value === 'string' && VIDEO_ID.test(value)) || '';
}

function pageType(run) {
  return run?.navigationEndpoint?.browseEndpoint?.browseEndpointContextSupportedConfigs?.browseEndpointContextMusicConfig?.pageType || '';
}

function isSeparator(run) { return /^[•·|]$/.test((run?.text || '').trim()); }

function columnsFor(item) {
  return (item.flexColumns || []).map(column => column.musicResponsiveListItemFlexColumnRenderer?.text || null).filter(Boolean);
}

function artistAndAlbum(item, columns) {
  const otherColumns = columns.slice(1);
  const runs = [...otherColumns.flatMap(column => getRuns(column)), ...getRuns(item.subtitle)];
  let album = '';
  const explicitArtists = [];
  for (const run of runs) {
    const endpoint = run.navigationEndpoint?.browseEndpoint;
    const browseId = endpoint?.browseId || '';
    const type = pageType(run);
    if (type === 'MUSIC_PAGE_TYPE_ALBUM' || /^(MPREb_|OLAK5uy_)/.test(browseId)) {
      album ||= text(run.text);
    } else if (type === 'MUSIC_PAGE_TYPE_ARTIST' || /^UC[A-Za-z0-9_-]{20,}$/.test(browseId)) {
      if (text(run.text)) explicitArtists.push(text(run.text));
    }
  }
  const firstColumn = getRuns(otherColumns[0] || item.subtitle);
  const beforeSeparator = [];
  for (const run of firstColumn) {
    if (isSeparator(run)) break;
    beforeSeparator.push(run.text || '');
  }
  let artist = explicitArtists.join(', ') || text(beforeSeparator.join(''));
  if (!artist) artist = getText(item.shortBylineText) || getText(item.longBylineText);
  if (!album && otherColumns[1]) {
    const possible = getText(otherColumns[1]);
    if (possible && !parseDuration(possible)) album = text(possible);
  }
  if (!album && otherColumns.length) {
    const segments = getRuns(otherColumns[0] || item.subtitle).map(run => run.text || '').join('').split(/\s*[•·]\s*/).map(value => value.trim()).filter(Boolean);
    if (segments.length >= 3 && parseDuration(segments.at(-1))) album ||= text(segments.at(-2));
  }
  if (parseDuration(artist)) artist = '';
  return { artist, album };
}

function durationFor(item, columns) {
  const fixed = (item.fixedColumns || []).map(column => column.musicResponsiveListItemFixedColumnRenderer?.text).filter(Boolean);
  for (const value of [item.lengthText, ...fixed]) {
    const parsed = parseDuration(value);
    if (parsed > 0) return parsed;
  }
  for (const column of [...columns.slice(1), item.subtitle]) {
    const runs = getRuns(column);
    for (const run of runs.slice().reverse()) {
      if (parseDuration(run.text) && (run.text.includes(':') || /мин|min|hr/i.test(run.text))) return parseDuration(run.text);
    }
  }
  return 0;
}

export function parseTrackRenderer(item) {
  const videoId = videoIdFor(item);
  if (!videoId) return null;
  const columns = columnsFor(item);
  const title = getText(columns[0] || item.title || item.headline);
  if (!title) return null;
  const { artist, album } = artistAndAlbum(item, columns);
  return {
    id: videoId,
    title,
    artist,
    album,
    cover: lastThumbnail(item) || `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
    videoId,
    duration: durationFor(item, columns),
  };
}

function playlistIdFor(item) {
  const endpoints = [
    item?.navigationEndpoint,
    item?.title?.runs?.[0]?.navigationEndpoint,
    item?.thumbnailOverlay?.musicItemThumbnailOverlayRenderer?.content?.musicPlayButtonRenderer?.playNavigationEndpoint,
    item?.overlay?.musicItemThumbnailOverlayRenderer?.content?.musicPlayButtonRenderer?.playNavigationEndpoint,
  ];
  for (const endpoint of endpoints) {
    let id = endpoint?.watchPlaylistEndpoint?.playlistId;
    if (!id && endpoint?.browseEndpoint?.browseId?.startsWith('VL')) id = endpoint.browseEndpoint.browseId.slice(2);
    if (typeof id === 'string' && /^[A-Za-z0-9_-]{1,200}$/.test(id) && !id.startsWith('FE')) return id;
  }
  return '';
}

export function parsePlaylistRenderer(item) {
  const id = playlistIdFor(item);
  const title = getText(item.title || item.headline);
  if (!id || !title) return null;
  const description = getText(item.subtitle || item.shortDescription, 1000);
  const explicitKind = pageType({ navigationEndpoint: item.navigationEndpoint });
  const kind = explicitKind === 'MUSIC_PAGE_TYPE_ALBUM' || /^(?:альбом|album|ep)\b/i.test(description) ? 'album' : 'playlist';
  const nested = item.contents?.map(child => child.musicResponsiveListItemRenderer).filter(Boolean) || [];
  const trackIds = nested.map(parseTrackRenderer).filter(Boolean).map(track => track.videoId);
  return {
    id, title, description,
    cover: lastThumbnail(item) || undefined,
    trackIds: [...new Set(trackIds)],
    kind,
    isCustom: false,
  };
}

export function parsePlaylistHeader(response, id) {
  let result = null;
  function walk(value, depth = 0) {
    if (!value || typeof value !== 'object' || depth > 25 || result) return;
    if (Array.isArray(value)) { value.forEach(child => walk(child, depth + 1)); return; }
    const header = value.musicResponsiveHeaderRenderer || value.musicDetailHeaderRenderer;
    if (header && getText(header.title)) {
      result = { id, title: getText(header.title), description: getText(header.subtitle || header.description, 1000), cover: lastThumbnail(header) || undefined, trackIds: [], kind: 'playlist', isCustom: false };
      return;
    }
    Object.values(value).forEach(child => walk(child, depth + 1));
  }
  walk(response);
  return result;
}

export function parsePanelVideoRenderer(item) {
  const videoId = typeof item?.videoId === 'string' && VIDEO_ID.test(item.videoId) ? item.videoId : '';
  if (!videoId) return null;
  const title = getText(item.title);
  if (!title) return null;
  const artist = getText(item.shortBylineText || item.longBylineText).split(/\s*[•·]\s*/)[0].trim() || 'YouTube Music';
  return {
    id: videoId,
    title,
    artist,
    album: '',
    cover: lastThumbnail(item) || `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
    videoId,
    duration: parseDuration(item.lengthText),
  };
}

function queueHeaderTitle(response) {
  let title = '';
  function walk(value, depth = 0) {
    if (!value || typeof value !== 'object' || depth > 25 || title) return;
    if (Array.isArray(value)) { value.forEach(child => walk(child, depth + 1)); return; }
    if (value.musicQueueHeaderRenderer) {
      const header = value.musicQueueHeaderRenderer;
      const main = getText(header.title);
      const sub = getText(header.subtitle || header.text);
      const candidate = /^(?:источник|source):?$/i.test(main) ? (sub && !/^(?:источник|source):?$/i.test(sub) ? sub : '') : (main || sub);
      if (candidate) { title = candidate.slice(0, 200); return; }
    }
    Object.values(value).forEach(child => walk(child, depth + 1));
  }
  walk(response);
  return title;
}

function radioContinuationToken(response) {
  let token = '';
  function walk(value, depth = 0) {
    if (!value || typeof value !== 'object' || depth > 25 || token) return;
    if (Array.isArray(value)) { value.forEach(child => walk(child, depth + 1)); return; }
    if (typeof value.nextRadioContinuationData?.continuation === 'string') {
      token = value.nextRadioContinuationData.continuation.slice(0, 10_000);
      return;
    }
    Object.values(value).forEach(child => walk(child, depth + 1));
  }
  walk(response);
  return token || continuationTokens(response)[0] || '';
}

export function collectRenderers(response) {
  const tracks = [];
  const playlists = [];
  const seenTracks = new Set();
  const seenPlaylists = new Set();
  let visited = 0;
  function walk(value, depth = 0) {
    if (!value || typeof value !== 'object' || depth > 40 || visited++ > 120_000) return;
    if (Array.isArray(value)) { for (const child of value) walk(child, depth + 1); return; }
    if (value.musicResponsiveListItemRenderer) {
      const track = parseTrackRenderer(value.musicResponsiveListItemRenderer);
      if (track && !seenTracks.has(track.videoId)) { tracks.push(track); seenTracks.add(track.videoId); }
      const playlist = parsePlaylistRenderer(value.musicResponsiveListItemRenderer);
      if (playlist && !seenPlaylists.has(playlist.id)) { playlists.push(playlist); seenPlaylists.add(playlist.id); }
    }
    if (value.musicTwoRowItemRenderer) {
      const renderer = value.musicTwoRowItemRenderer;
      const track = parseTrackRenderer(renderer);
      if (track && !seenTracks.has(track.videoId)) { tracks.push(track); seenTracks.add(track.videoId); }
      else {
        const playlist = parsePlaylistRenderer(renderer);
        if (playlist && !seenPlaylists.has(playlist.id)) { playlists.push(playlist); seenPlaylists.add(playlist.id); }
      }
    }
    if (value.playlistPanelVideoRenderer) {
      const track = parsePanelVideoRenderer(value.playlistPanelVideoRenderer);
      if (track && !seenTracks.has(track.videoId)) { tracks.push(track); seenTracks.add(track.videoId); }
    }
    for (const [key, child] of Object.entries(value)) {
      if (key === 'musicResponsiveListItemRenderer' || key === 'musicTwoRowItemRenderer' || key === 'playlistPanelVideoRenderer') continue;
      if (['loggingDirectives', 'trackingParams', 'icon', 'accessibility', 'accessibilityData'].includes(key)) continue;
      walk(child, depth + 1);
    }
  }
  walk(response);
  return { tracks, playlists };
}

export function continuationTokens(response) {
  const tokens = [];
  const seen = new Set();
  function walk(value, depth = 0) {
    if (!value || typeof value !== 'object' || depth > 25) return;
    if (Array.isArray(value)) { value.forEach(child => walk(child, depth + 1)); return; }
    for (const key of ['contents', 'continuationContents', 'continuations', 'tabs', 'tabRenderer', 'content', 'sectionListRenderer', 'musicShelfRenderer', 'musicPlaylistShelfRenderer', 'gridRenderer', 'items', 'musicCarouselShelfRenderer', 'sectionListContinuation', 'musicShelfContinuation', 'gridContinuation', 'onResponseReceivedActions', 'onResponseReceivedEndpoints', 'appendContinuationItemsAction', 'reloadContinuationItemsCommand', 'continuationItems']) {
      if (!(key in value)) continue;
      const child = value[key];
      if (key === 'continuations' && Array.isArray(child)) {
        for (const continuation of child) {
          const token = continuation.nextContinuationData?.continuation || continuation.nextRadioContinuationData?.continuation || continuation.reloadContinuationData?.continuation;
          if (typeof token === 'string' && token.length <= 10_000 && !seen.has(token)) { seen.add(token); tokens.push(token); }
        }
      }
      walk(child, depth + 1);
    }
    const token = value.continuationItemRenderer?.continuationEndpoint?.continuationCommand?.token;
    if (typeof token === 'string' && token.length <= 10_000 && !seen.has(token)) { seen.add(token); tokens.push(token); }
  }
  walk(response);
  return tokens;
}

export function libraryAuthError(response) {
  let message = '';
  function walk(value, depth = 0) {
    if (!value || typeof value !== 'object' || depth > 25 || message) return;
    if (Array.isArray(value)) { value.forEach(child => walk(child, depth + 1)); return; }
    if (value.alertRenderer) {
      const alert = getText(value.alertRenderer.text);
      if (/sign[ -]?in|logged[ -]?in|log[ -]?in|войд[ии]|вход|авториз/i.test(alert)) message = alert;
    }
    if (!message) Object.values(value).forEach(child => walk(child, depth + 1));
  }
  walk(response);
  return message || null;
}

export function libraryHistoryNotice(response) {
  let notice = '';
  function walk(value, depth = 0) {
    if (!value || typeof value !== 'object' || depth > 25 || notice) return;
    if (Array.isArray(value)) { value.forEach(child => walk(child, depth + 1)); return; }
    if (value.musicNotifierShelfRenderer || value.musicDescriptionShelfRenderer) {
      const renderer = value.musicNotifierShelfRenderer || value.musicDescriptionShelfRenderer;
      const message = `${getText(renderer.title)} ${getText(renderer.subtitle)} ${getText(renderer.text)}`.trim();
      if (/приостанов|paused|пауз/i.test(message)) notice = 'История приостановлена в настройках YouTube Music. Разрешите её в официальном аккаунте, чтобы увидеть прослушанные треки.';
    }
    if (!notice) Object.values(value).forEach(child => walk(child, depth + 1));
  }
  walk(response);
  return notice || null;
}

export function parseAccountHeader(response) {
  let account = null;
  function walk(value, depth = 0) {
    if (!value || typeof value !== 'object' || depth > 30 || account) return;
    if (Array.isArray(value)) { value.forEach(child => walk(child, depth + 1)); return; }
    const header = value.activeAccountHeaderRenderer;
    if (header) {
      const name = getText(header.accountName);
      if (name) account = {
        name,
        ...(getText(header.email) ? { email: getText(header.email) } : {}),
        ...(lastThumbnail({ thumbnailRenderer: header.accountPhoto }) ? { avatar: lastThumbnail({ thumbnailRenderer: header.accountPhoto }) } : {}),
      };
      return;
    }
    Object.values(value).forEach(child => walk(child, depth + 1));
  }
  walk(response);
  return account;
}

async function getPublicConfig() {
  if (publicConfig && publicConfigExpiresAt > Date.now()) return publicConfig;
  const response = await proxyFetch('https://music.youtube.com/', {
    signal: AbortSignal.timeout(12_000),
    headers: {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/136.0.0.0 Safari/537.36', 'Accept-Language': 'ru-RU,ru;q=0.9,en;q=0.8',
      ...(anonymousCookies.size ? { Cookie: [...anonymousCookies].map(([name, value]) => `${name}=${value}`).join('; ') } : {}),
    },
  });
  storeAnonymousCookies(response);
  if (!response.ok) throw new ServiceError('Не удалось подключиться к YouTube Music.', 502, 'YOUTUBE_UNAVAILABLE');
  const html = await response.text();
  const apiKey = html.match(/"INNERTUBE_API_KEY"\s*:\s*"([A-Za-z0-9_-]{20,})"/)?.[1];
  const clientVersion = html.match(/"INNERTUBE_CLIENT_VERSION"\s*:\s*"([0-9.]+)"/)?.[1];
  publicConfig = {
    apiKey: apiKey || PUBLIC_YOUTUBE_MUSIC_CONFIG.apiKey,
    clientName: 'WEB_REMIX',
    clientVersion: clientVersion || PUBLIC_YOUTUBE_MUSIC_CONFIG.clientVersion,
    visitorData: html.match(/"VISITOR_DATA"\s*:\s*"([^"]+)"/)?.[1],
    hl: html.match(/"HL"\s*:\s*"([a-zA-Z_-]+)"/)?.[1] || 'ru',
    gl: html.match(/"GL"\s*:\s*"([A-Z]{2})"/)?.[1] || 'US',
  };
  publicConfigExpiresAt = Date.now() + 60 * 60_000;
  return publicConfig;
}

export async function searchYouTubeMusic(value, { fetchImpl = proxyFetch, configProvider = getPublicConfig } = {}) {
  const query = validateQuery(value);
  const key = query.toLocaleLowerCase('ru');
  const cached = searchCache.get(key);
  if (cached && cached.expiresAt > Date.now()) return {
    tracks: cached.tracks.map(track => ({ ...track })),
    playlists: cached.playlists.map(playlist => ({ ...playlist, trackIds: [...playlist.trackIds] })),
  };
  let config = await configProvider();
  const body = {
    context: {
      client: {
        clientName: 'WEB_REMIX', clientVersion: config.clientVersion,
        hl: 'ru', gl: config.gl || 'US',
        ...(config.visitorData ? { visitorData: config.visitorData } : {}),
      },
      user: { lockedSafetyMode: false },
      request: { useSsl: true },
    },
    query,
  };
  const tracks = [];
  const seenTracks = new Set();
  const playlists = [];
  const seenPlaylists = new Set();
  const seenTokens = new Set();
  let tokens = [];
  for (let page = 0; page < 8; page += 1) {
    let response;
    const params = new URLSearchParams({ key: config.apiKey, prettyPrint: 'false' });
    try {
      response = await fetchImpl(`https://music.youtube.com/youtubei/v1/search?${params}`, {
        method: 'POST',
        signal: AbortSignal.timeout(16_000),
        headers: {
          'Content-Type': 'application/json',
          'Origin': 'https://music.youtube.com',
          'X-Origin': 'https://music.youtube.com',
          'X-YouTube-Client-Name': '67',
          'X-YouTube-Client-Version': config.clientVersion,
          'X-Goog-AuthUser': '0',
          ...(config.visitorData ? { 'X-Goog-Visitor-Id': config.visitorData } : {}),
          ...(anonymousCookies.size ? { Cookie: [...anonymousCookies].map(([name, value]) => `${name}=${value}`).join('; ') } : {}),
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/136.0.0.0 Safari/537.36',
        },
        body: JSON.stringify(page === 0 ? body : { context: body.context, continuation: tokens.shift() }),
      });
    } catch {
      throw new ServiceError('YouTube Music не отвечает. Проверьте интернет и попробуйте ещё раз.', 502, 'YOUTUBE_UNAVAILABLE');
    }
    storeAnonymousCookies(response);
    if (response.status === 403 && page === 0) {
      // Recreate the official anonymous visitor session once, without credentials or invented cookies.
      publicConfig = null;
      publicConfigExpiresAt = 0;
      anonymousCookies.clear();
      config = await configProvider();
      body.context.client.clientVersion = config.clientVersion;
      if (config.visitorData) body.context.client.visitorData = config.visitorData;
      page -= 1;
      continue;
    }
    if (!response.ok) {
      if (page === 0) throw new ServiceError(`YouTube Music отклонил поиск (HTTP ${response.status}). Попробуйте позже.`, 502, 'YOUTUBE_UNAVAILABLE');
      break;
    }
    const data = await response.json();
    const alert = libraryAuthError(data);
    if (alert) throw new ServiceError(alert, 502, 'YOUTUBE_UNAVAILABLE');
    const parsed = collectRenderers(data);
    for (const track of parsed.tracks) {
      if (!seenTracks.has(track.videoId)) { seenTracks.add(track.videoId); tracks.push(track); }
    }
    for (const playlist of parsed.playlists) {
      if (!seenPlaylists.has(playlist.id)) { seenPlaylists.add(playlist.id); playlists.push(playlist); }
    }
    tokens = continuationTokens(data).filter(token => !seenTokens.has(token));
    if (!tokens.length || tracks.length >= 800) break;
    seenTokens.add(tokens[0]);
  }
  tracks.length = Math.min(tracks.length, 800);
  searchCache.set(key, { tracks, playlists, expiresAt: Date.now() + 120_000 });
  while (searchCache.size > 50) searchCache.delete(searchCache.keys().next().value);
  return {
    tracks: tracks.map(track => ({ ...track })),
    playlists: playlists.map(playlist => ({ ...playlist, trackIds: [...playlist.trackIds] })),
  };
}

export async function fetchRadioMix(input, { fetchImpl = proxyFetch, continuation = '', configProvider = getPublicConfig } = {}) {
  const isString = typeof input === 'string';
  const playlistId = isString ? input : typeof input?.playlistId === 'string' ? input.playlistId : '';
  const videoId = !isString && typeof input?.videoId === 'string' ? input.videoId : '';
  const cont = continuation || (!isString && typeof input?.continuation === 'string' ? input.continuation : '');
  if (playlistId && (!/^[A-Za-z0-9_-]{1,200}$/.test(playlistId) || playlistId.startsWith('FE'))) throw new ServiceError('Некорректный идентификатор микса YouTube Music.');
  if (videoId && !VIDEO_ID.test(videoId)) throw new ServiceError('Некорректный видеоидентификатор для микса.');
  if (!playlistId && !videoId && !cont) throw new ServiceError('Не указан источник для микса.');

  let config = await configProvider();
  const context = { client: { clientName: 'WEB_REMIX', clientVersion: config.clientVersion, hl: 'ru', gl: config.gl || 'US', ...(config.visitorData ? { visitorData: config.visitorData } : {}) }, user: { lockedSafetyMode: false }, request: { useSsl: true } };
  for (let attempt = 0; attempt < 2; attempt += 1) {
    context.client.clientVersion = config.clientVersion;
    if (config.visitorData) context.client.visitorData = config.visitorData;
    const body = cont
      ? { context, continuation: cont }
      : { context, ...(videoId ? { videoId } : {}), ...(playlistId ? { playlistId: playlistId.startsWith('VL') ? playlistId.slice(2) : playlistId } : {}), isAudioOnly: true };
    let response;
    try {
      response = await fetchImpl(`https://music.youtube.com/youtubei/v1/next?${new URLSearchParams({ key: config.apiKey, prettyPrint: 'false' })}`, {
        method: 'POST', signal: AbortSignal.timeout(16_000),
        headers: {
          'Content-Type': 'application/json', Origin: 'https://music.youtube.com', 'X-Origin': 'https://music.youtube.com',
          'X-YouTube-Client-Name': '67', 'X-YouTube-Client-Version': config.clientVersion, 'X-Goog-AuthUser': '0',
          ...(config.visitorData ? { 'X-Goog-Visitor-Id': config.visitorData } : {}),
          ...(anonymousCookies.size ? { Cookie: [...anonymousCookies].map(([name, value]) => `${name}=${value}`).join('; ') } : {}),
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/136.0.0.0 Safari/537.36',
        }, body: JSON.stringify(body),
      });
    } catch { throw new ServiceError('YouTube Music не ответил при загрузке микса. Проверьте подключение.', 502); }
    storeAnonymousCookies(response);
    if (response.status === 403 && attempt === 0) {
      publicConfig = null; publicConfigExpiresAt = 0; anonymousCookies.clear();
      config = await configProvider();
      continue;
    }
    if (!response.ok) throw new ServiceError('YouTube Music не отдал микс. Попробуйте другой трек.', 502);
    const data = await response.json();
    const tracks = collectRenderers(data).tracks;
    return { tracks, continuation: radioContinuationToken(data), title: queueHeaderTitle(data) || 'Микс YouTube Music' };
  }
  throw new ServiceError('YouTube Music временно недоступен.', 502);
}

export async function fetchWaveBatch(request = {}, { fetchImpl = proxyFetch, searchImpl = searchYouTubeMusic, configProvider = getPublicConfig } = {}) {
  const videoId = typeof request.videoId === 'string' && VIDEO_ID.test(request.videoId) ? request.videoId : '';
  const title = typeof request.title === 'string' ? request.title.slice(0, 300) : '';
  const artist = typeof request.artist === 'string' ? request.artist.slice(0, 200) : '';
  const continuation = typeof request.continuation === 'string' ? request.continuation.slice(0, 10_000) : '';
  const exclude = new Set(Array.isArray(request.excludeIds) ? request.excludeIds.filter(x => typeof x === 'string').slice(0, 600) : []);
  if (videoId) exclude.add(videoId);

  const clean = list => {
    const seen = new Set(exclude);
    const out = [];
    for (const track of list || []) {
      const key = track.videoId || track.id;
      if (!track || !track.title || !key || seen.has(key) || seen.has(track.id) || seen.has(track.videoId)) continue;
      seen.add(key); seen.add(track.id); if (track.videoId) seen.add(track.videoId);
      out.push(track);
    }
    return out;
  };

  if (continuation) {
    try {
      const res = await fetchRadioMix({ continuation }, { fetchImpl, configProvider });
      const tracks = clean(res.tracks);
      if (tracks.length >= 5) return { tracks: tracks.slice(0, 60), continuation: res.continuation || '', source: 'radio' };
    } catch { /* Fall through to a fresh radio seed or search */ }
  }

  if (videoId) {
    try {
      const res = await fetchRadioMix({ playlistId: `RDAMVM${videoId}`, videoId }, { fetchImpl, configProvider });
      const tracks = clean(res.tracks);
      if (tracks.length >= 5) return { tracks: tracks.slice(0, 60), continuation: res.continuation || '', source: 'radio' };
    } catch { /* Fall through to similarity search */ }
  }

  // Similarity search fallback: by artist, album/style keywords and song mood words.
  const genericArtist = !artist || /^(?:локальный файл|local file|unknown artist)$/i.test(artist.trim());
  let effectiveArtist = genericArtist ? '' : artist;
  let effectiveTitle = title.replace(/\.[a-z0-9]{2,5}$/i, '');
  if (genericArtist) {
    const dashMatch = effectiveTitle.match(/^([^-–—]{2,60})\s*[-–—]\s+(.+)$/);
    if (dashMatch) { effectiveArtist = dashMatch[1].trim(); effectiveTitle = dashMatch[2].trim(); }
  }
  const cleanTitle = effectiveTitle.replace(/\([^)]*(?:feat\.|official|audio|video|live|remaster)[^)]*\)/gi, '').replace(/\[.*?\]/g, '').replace(/["«»]/g, '').trim();
  const queries = [effectiveArtist ? `${effectiveArtist}` : '', effectiveArtist && cleanTitle ? `${effectiveArtist} ${cleanTitle.split(/\s+/).slice(0, 2).join(' ')}`.trim() : cleanTitle].filter(q => q && q.length >= 2).slice(0, 2);
  if (!queries.length) return { tracks: [], continuation: '', source: 'none' };
  const settled = await Promise.allSettled(queries.map(q => searchImpl(q, { fetchImpl })));
  const candidates = [];
  const seenIds = new Set();
  for (const item of settled) {
    if (item.status !== 'fulfilled') continue;
    const list = Array.isArray(item.value) ? item.value : item.value?.tracks || [];
    for (const track of list) {
      const key = track.videoId || track.id;
      if (!key || seenIds.has(key)) continue;
      seenIds.add(key);
      candidates.push(track);
    }
  }
  const artistWords = new Set(effectiveArtist.toLowerCase().split(/[^a-zа-яё0-9]+/i).filter(w => w.length >= 3));
  const titleWords = new Set(cleanTitle.toLowerCase().split(/[^a-zа-яё0-9]+/i).filter(w => w.length >= 4 && !['official', 'audio', 'video', 'lyric', 'lyrics'].includes(w)));
  const scored = clean(candidates).map((track, index) => {
    const tArtist = track.artist.toLowerCase();
    const tText = `${track.title} ${track.album}`.toLowerCase();
    let score = -index * 0.05;
    for (const w of artistWords) if (tArtist.includes(w)) score += 4;
    for (const w of titleWords) if (tText.includes(w)) score += 1.2;
    return { track, score };
  }).sort((a, b) => b.score - a.score);
  return { tracks: scored.slice(0, 40).map(item => item.track), continuation: '', source: 'search' };
}

export async function fetchPublicPlaylist(value, { fetchImpl = proxyFetch, configProvider = getPublicConfig } = {}) {
  const id = validatePlaylistId(value);
  let config;
  if (id.startsWith('RD')) {
    const tracks = [];
    const seen = new Set();
    let cont = '';
    let title = 'Микс YouTube Music';
    for (let page = 0; page < 3; page += 1) {
      const res = await fetchRadioMix(page === 0 ? id : { continuation: cont }, { continuation: page === 0 ? '' : cont, fetchImpl, configProvider });
      if (!page && res.title) title = res.title;
      for (const track of res.tracks) if (!seen.has(track.videoId)) { seen.add(track.videoId); tracks.push(track); }
      cont = res.continuation || '';
      if (!cont || tracks.length >= 150) break;
    }
    if (!tracks.length) throw new ServiceError('YouTube Music не вернул треки этого микса.', 404);
    return { tracks, playlist: { id, title, description: 'Радио-микс YouTube Music', cover: tracks[0]?.cover, trackIds: tracks.map(t => t.videoId), kind: 'playlist', isCustom: false } };
  }
  config = await configProvider();
  const body = {
    context: { client: { clientName: 'WEB_REMIX', clientVersion: config.clientVersion, hl: 'ru', gl: config.gl || 'US', ...(config.visitorData ? { visitorData: config.visitorData } : {}) }, user: { lockedSafetyMode: false }, request: { useSsl: true } },
    browseId: id.startsWith('VL') ? id : `VL${id}`,
  };
  let response;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      response = await fetchImpl(`https://music.youtube.com/youtubei/v1/browse?${new URLSearchParams({ key: config.apiKey, prettyPrint: 'false' })}`, {
        method: 'POST', signal: AbortSignal.timeout(16_000),
        headers: {
          'Content-Type': 'application/json', Origin: 'https://music.youtube.com', 'X-Origin': 'https://music.youtube.com',
          'X-YouTube-Client-Name': '67', 'X-YouTube-Client-Version': config.clientVersion, 'X-Goog-AuthUser': '0',
          ...(config.visitorData ? { 'X-Goog-Visitor-Id': config.visitorData } : {}),
          ...(anonymousCookies.size ? { Cookie: [...anonymousCookies].map(([name, value]) => `${name}=${value}`).join('; ') } : {}),
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/136.0.0.0 Safari/537.36',
        }, body: JSON.stringify(body),
      });
    } catch { throw new ServiceError('YouTube Music не ответил при загрузке плейлиста. Попробуйте позже.', 502); }
    storeAnonymousCookies(response);
    if (response.status === 403 && attempt === 0) {
      publicConfig = null; publicConfigExpiresAt = 0; anonymousCookies.clear();
      config = await configProvider(); body.context.client.clientVersion = config.clientVersion;
      if (config.visitorData) body.context.client.visitorData = config.visitorData;
      continue;
    }
    break;
  }
  if (!response?.ok) throw new ServiceError('Не удалось загрузить этот плейлист YouTube Music.', response?.status === 404 ? 404 : 502);
  let data = await response.json();
  const authError = libraryAuthError(data);
  if (authError || data.logged_in === '0' && !parsePlaylistHeader(data, id)) throw new ServiceError('Плейлист закрыт или требует входа. Войдите в YouTube Music в настольном приложении.', 401);
  const tracks = collectRenderers(data).tracks;
  const playlist = parsePlaylistHeader(data, id);
  const seen = new Set(tracks.map(track => track.videoId));
  const seenTokens = new Set();
  let tokens = continuationTokens(data);
  for (let page = 0; tokens.length && page < 5 && tracks.length < 500; page += 1) {
    const token = tokens.shift();
    if (!token || seenTokens.has(token)) continue;
    seenTokens.add(token);
    try {
      const nextRes = await fetchImpl(`https://music.youtube.com/youtubei/v1/browse?${new URLSearchParams({ key: config.apiKey, prettyPrint: 'false' })}`, {
        method: 'POST', signal: AbortSignal.timeout(14_000),
        headers: {
          'Content-Type': 'application/json', Origin: 'https://music.youtube.com', 'X-Origin': 'https://music.youtube.com',
          'X-YouTube-Client-Name': '67', 'X-YouTube-Client-Version': config.clientVersion,
          ...(anonymousCookies.size ? { Cookie: [...anonymousCookies].map(([name, value]) => `${name}=${value}`).join('; ') } : {}),
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/136.0.0.0 Safari/537.36',
        }, body: JSON.stringify({ context: body.context, continuation: token }),
      });
      if (!nextRes.ok) break;
      data = await nextRes.json();
      for (const track of collectRenderers(data).tracks) if (!seen.has(track.videoId)) { seen.add(track.videoId); tracks.push(track); }
      for (const next of continuationTokens(data)) if (!seenTokens.has(next) && !tokens.includes(next)) tokens.push(next);
    } catch { break; }
  }
  if (!playlist && !tracks.length) throw new ServiceError('YouTube Music не вернул доступный плейлист. Проверьте ссылку или войдите в аккаунт.', 404);
  if (playlist) {
    playlist.trackIds = tracks.map(track => track.videoId);
    playlist.cover ||= tracks[0]?.cover;
  }
  return { tracks, ...(playlist ? { playlist } : {}) };
}
