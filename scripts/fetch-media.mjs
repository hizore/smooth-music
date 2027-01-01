/**
 * Smooth Music's local, curated media sources. No npm dependencies.
 * Run: node scripts/fetch-media.mjs [--force] [--check] [--verify-videos]
 *
 * Metadata, real album artwork, and licensed public ~30-second previews come
 * from Apple's public iTunes Search/Lookup endpoints. Audio files are Apple's
 * original AAC downloads, NOT generated music and NOT full-length recordings.
 * Full-song durations are trackTimeMillis, in seconds, not preview durations.
 *
 * Covers are 1000x1000 JPEGs. The first four tracks deliberately form the
 * After Hours / AM / Blonde / Currents palette. The REAL After Hours and Blonde
 * covers receive a restrained pink color grade; their untouched source images
 * remain in public/covers/originals/. No album artwork is generated.
 *
 * Only known, externally verified 11-character video IDs enter media.json.
 * Tracks without a verified ID are reported and omitted, never assigned a fake
 * ID. --verify-videos additionally checks YouTube oEmbed titles when available.
 */

import { mkdir, readFile, writeFile, stat, rename } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const run = promisify(execFile);
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const coversDir = join(root, 'public', 'covers');
const originalCoversDir = join(coversDir, 'originals');
const audioDir = join(root, 'public', 'audio');
const manifestPath = join(root, 'src', 'data', 'media.json');
const force = process.argv.includes('--force');
const checkOnly = process.argv.includes('--check');
const verifyVideos = process.argv.includes('--verify-videos');
const artworkSize = 1000;

// Fixed iTunes IDs prevent cover versions/remixes from silently replacing a song.
// Show Me How's actual original album is Oncle Jazz; Good Days uses its single.
// Borderline is on The Slow Rush, not Currents (its 2015 performance was a single).
const sources = [
  {
    id: 'after-hours', title: 'After Hours', artist: 'The Weeknd', album: 'After Hours',
    query: 'the weeknd after hours', trackId: 1499378615, collectionId: 1499378108,
    accent: '#e879a5', videoId: 'WxYgXmZ9xh8', coverGrade: 'pink-black',
  },
  {
    id: 'do-i-wanna-know', title: 'Do I Wanna Know?', artist: 'Arctic Monkeys', album: 'AM',
    query: 'arctic monkeys do i wanna know', trackId: 663097965, collectionId: 663097964,
    accent: '#a5adb3', videoId: 'bpOSxM0rNPM',
  },
  {
    id: 'pink-white', title: 'Pink + White', artist: 'Frank Ocean', album: 'Blonde',
    query: 'frank ocean pink white', trackId: 1146195714, collectionId: 1146195596,
    accent: '#d9a5bf', videoId: 'uzS3WG6__G4', coverGrade: 'monochrome-pink',
  },
  {
    id: 'the-less-i-know-the-better', title: 'The Less I Know The Better', artist: 'Tame Impala', album: 'Currents',
    query: 'tame impala the less i know the better', trackId: 1440838488, collectionId: 1440838039,
    accent: '#a489ec', videoId: 'sBzrzS1Ag_g',
  },
  {
    id: 'midnight-city', title: 'Midnight City', artist: 'M83', album: 'Hurry Up, We’re Dreaming',
    query: 'm83 midnight city', trackId: 1674217008, collectionId: 1674216738,
    accent: '#c7a0eb', videoId: 'dX3k_QDnzHE',
  },
  {
    id: 'instant-crush', title: 'Instant Crush', artist: 'Daft Punk & Julian Casablancas', album: 'Random Access Memories',
    query: 'daft punk julian casablancas instant crush', trackId: 617154362, collectionId: 617154241,
    accent: '#d6b97c', videoId: 'a5uQMwRMHcs',
  },
  {
    id: 'show-me-how', title: 'Show Me How', artist: 'Men I Trust', album: 'Oncle Jazz',
    query: 'men i trust show me how oncle jazz', trackId: 1473993300, collectionId: 1473993015,
    titleAliases: ['Show Me How (Album V)'],
    accent: '#baa88e', videoId: 'OZRYzH0Q0pU',
  },
  {
    id: 'tree-among-shrubs', title: 'Tree Among Shrubs', artist: 'Men I Trust', album: 'Untourable Album',
    query: 'men i trust tree among shrubs', trackId: 1720804306, collectionId: 1720804300,
    accent: '#a6b490', videoId: 'IOquW8xcV0w',
  },
  {
    id: 'back-on-74', title: 'Back On 74', artist: 'Jungle', album: 'Volcano',
    query: 'jungle back on 74 volcano', trackId: 1676152328, collectionId: 1676151993,
    accent: '#deb58a', videoId: 'q3lX2p_Uy9I',
  },
  {
    id: 'let-it-happen', title: 'Let It Happen', artist: 'Tame Impala', album: 'Currents',
    query: 'tame impala let it happen', trackId: 1440838060, collectionId: 1440838039,
    accent: '#a489ec', videoId: '-ed6UeDp1ek',
  },
  {
    id: 'borderline', title: 'Borderline', artist: 'Tame Impala', album: 'The Slow Rush',
    query: 'tame impala borderline the slow rush', trackId: 1497230972, collectionId: 1497230760,
    accent: '#cb8bbd', videoId: '2g5xkLqIElU',
  },
  {
    id: 'new-person-same-old-mistakes', title: 'New Person, Same Old Mistakes', artist: 'Tame Impala', album: 'Currents',
    query: 'tame impala new person same old mistakes', trackId: 1440838708, collectionId: 1440838039,
    accent: '#e5a476', videoId: '_9bw_VtMUGA',
  },
  {
    id: 'good-days', title: 'Good Days', artist: 'SZA', album: 'Good Days',
    query: 'sza good days', trackId: 1546390013, collectionId: 1546390012,
    albumAliases: ['Good Days - Single'],
    accent: '#8cb8cc', videoId: '4f9LP6q4pEU',
  },
  {
    id: 'kill-bill', title: 'Kill Bill', artist: 'SZA', album: 'SOS',
    query: 'sza kill bill sos', trackId: 1658650488, collectionId: 1658650093,
    accent: '#d7a2a0', videoId: 'SQnc1QibapQ',
  },
  {
    id: 'young-and-beautiful', title: 'Young and Beautiful', artist: 'Lana Del Rey', album: 'The Great Gatsby',
    query: 'lana del rey young and beautiful great gatsby', trackId: 1440820378, collectionId: 1440820076,
    accent: '#c7b692', videoId: 'mjcX-5lKdeg',
  },
  {
    id: 'west-coast', title: 'West Coast', artist: 'Lana Del Rey', album: 'Ultraviolence',
    query: 'lana del rey west coast ultraviolence', trackId: 1440831768, collectionId: 1440831284,
    accent: '#a4a89b', videoId: 'oKxuiw3iMBE',
  },
  {
    id: 'wildflower', title: 'WILDFLOWER', artist: 'Billie Eilish', album: 'HIT ME HARD AND SOFT',
    query: 'billie eilish wildflower', trackId: 1739659144, collectionId: 1739659134,
    accent: '#479abc', videoId: 'O1PkZaFy61Y',
  },
  {
    id: 'on-melancholy-hill', title: 'On Melancholy Hill', artist: 'Gorillaz', album: 'Plastic Beach',
    query: 'gorillaz on melancholy hill', trackId: 850569480, collectionId: 850569437,
    accent: '#b4a5bb', videoId: 'BGn2oo-0Dqc',
  },
];

const normalize = value => String(value ?? '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[’‘]/g, "'").replace(/[^\p{L}\p{N}]+/gu, ' ').trim().toLowerCase();
const validVideoId = value => typeof value === 'string' && /^[A-Za-z0-9_-]{11}$/.test(value);
const appleHost = hostname => hostname === 'apple.com' || hostname.endsWith('.apple.com') || hostname.endsWith('.mzstatic.com');

function assertRemoteUrl(value) {
  const url = new URL(value);
  if (url.protocol !== 'https:' || !appleHost(url.hostname)) throw new Error(`Unexpected media host: ${url.hostname}`);
  return url.href;
}

async function request(url, type = 'json') {
  let lastError;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const response = await fetch(url, {
        headers: { 'User-Agent': 'SmoothMusicMediaFetcher/1.0' },
        signal: AbortSignal.timeout(40000),
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}: ${url}`);
      return type === 'json' ? await response.json() : Buffer.from(await response.arrayBuffer());
    } catch (error) {
      lastError = error;
      if (attempt < 2) await new Promise(resolveWait => setTimeout(resolveWait, 600 * (attempt + 1)));
    }
  }
  throw lastError;
}

function correctRecording(candidate, source) {
  if (candidate.kind && candidate.kind !== 'song') return false;
  if (normalize(candidate.artistName) !== normalize(source.artist)) return false;
  if (![source.title, ...(source.titleAliases ?? [])].some(title => normalize(title) === normalize(candidate.trackName))) return false;
  if (source.collectionId && candidate.collectionId !== source.collectionId) return false;
  if (source.trackId && candidate.trackId !== source.trackId) return false;
  return true;
}

async function findRecording(source) {
  const url = new URL('https://itunes.apple.com/search');
  url.search = new URLSearchParams({ term: source.query, entity: 'song', limit: '25', country: 'US' });
  const search = await request(url.href);
  let candidate = search.results?.find(track => correctRecording(track, source));
  if (!candidate && source.trackId) {
    const lookup = await request(`https://itunes.apple.com/lookup?id=${source.trackId}&country=US`);
    candidate = lookup.results?.find(track => correctRecording(track, source));
  }
  if (!candidate && source.collectionId) {
    const lookup = await request(`https://itunes.apple.com/lookup?id=${source.collectionId}&entity=song&country=US`);
    candidate = lookup.results?.find(track => correctRecording(track, source));
  }
  if (!candidate?.previewUrl || !candidate?.artworkUrl100 || !Number.isFinite(candidate.trackTimeMillis)) {
    throw new Error(`No exact original recording/preview found for ${source.artist} - ${source.title}`);
  }
  return candidate;
}

function findBox(buffer, start, end, wantedType) {
  let offset = start;
  while (offset + 8 <= end) {
    let size = buffer.readUInt32BE(offset);
    let header = 8;
    if (size === 1 && offset + 16 <= end) { size = Number(buffer.readBigUInt64BE(offset + 8)); header = 16; }
    if (size === 0) size = end - offset;
    if (size < header || offset + size > end) return null;
    const type = buffer.toString('ascii', offset + 4, offset + 8);
    if (type === wantedType) return { start: offset + header, end: offset + size };
    offset += size;
  }
  return null;
}

function movieDuration(buffer) {
  if (buffer.length < 16 || buffer.toString('ascii', 4, 8) !== 'ftyp') throw new Error('Downloaded audio is not an MP4/M4A file');
  const moov = findBox(buffer, 0, buffer.length, 'moov');
  const mvhd = moov && findBox(buffer, moov.start, moov.end, 'mvhd');
  if (!mvhd || mvhd.end - mvhd.start < 20) throw new Error('Preview MP4 has no valid movie duration');
  const version = buffer[mvhd.start];
  const scaleOffset = mvhd.start + (version === 1 ? 20 : 12);
  const timescale = buffer.readUInt32BE(scaleOffset);
  const duration = version === 1 ? Number(buffer.readBigUInt64BE(scaleOffset + 4)) : buffer.readUInt32BE(scaleOffset + 4);
  if (!timescale) throw new Error('Preview MP4 has an invalid timescale');
  return duration / timescale;
}

async function verifyPreview(file) {
  const buffer = await readFile(file);
  const duration = movieDuration(buffer);
  if (duration < 28 || duration > 32) throw new Error(`Expected a public 30-second preview, got ${duration.toFixed(3)} seconds: ${file}`);
  let audio;
  try {
    const { stdout } = await run('ffprobe', ['-v', 'error', '-show_entries', 'format=duration:stream=codec_type,codec_name', '-of', 'json', file], { windowsHide: true });
    audio = JSON.parse(stdout);
    if (!audio.streams?.some(stream => stream.codec_type === 'audio' && stream.codec_name === 'aac')) throw new Error(`Preview is not an AAC audio stream: ${file}`);
    if (Math.abs(Number(audio.format.duration) - duration) > 0.5) throw new Error(`Inconsistent preview duration: ${file}`);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    console.warn('ffprobe unavailable; MP4 container and duration verified instead.');
  }
  return { duration, bytes: buffer.length };
}

async function verifyCover(file) {
  const buffer = await readFile(file);
  if (buffer.length < 1024 || buffer[0] !== 0xff || buffer[1] !== 0xd8) throw new Error(`Downloaded artwork is not a JPEG: ${file}`);
  return buffer.length;
}

async function cachedDownload(url, file) {
  if (!force) {
    try { if ((await stat(file)).size > 1024) return; } catch (error) { if (error.code !== 'ENOENT') throw error; }
  }
  const buffer = await request(assertRemoteUrl(url), 'buffer');
  const temporary = `${file}.download`;
  await writeFile(temporary, buffer);
  await rename(temporary, file);
}

async function gradeRealCover(source, originalFile, finalFile) {
  if (!source.coverGrade) {
    if (force) await writeFile(finalFile, await readFile(originalFile));
    else {
      try { await stat(finalFile); } catch (error) {
        if (error.code !== 'ENOENT') throw error;
        await writeFile(finalFile, await readFile(originalFile));
      }
    }
    return;
  }
  const filters = {
    'pink-black': "format=gray,format=rgb24,lutrgb=r='min(255,val*1.12)':g='val*0.40':b='val*0.72'",
    'monochrome-pink': "format=gray,format=rgb24,lutrgb=r=val:g='val*0.65':b='val*0.78'",
  };
  const temp = `${finalFile}.graded.jpg`;
  await run('ffmpeg', ['-y', '-v', 'error', '-i', originalFile, '-vf', filters[source.coverGrade], '-frames:v', '1', '-q:v', '2', '-update', '1', temp], { windowsHide: true });
  await rename(temp, finalFile);
}

async function verifyVideo(source) {
  if (!verifyVideos || !source.videoId) return;
  try {
    const response = await fetch(`https://www.youtube.com/oembed?url=${encodeURIComponent(`https://www.youtube.com/watch?v=${source.videoId}`)}&format=json`, { signal: AbortSignal.timeout(20000) });
    if (!response.ok) throw new Error(`YouTube oEmbed HTTP ${response.status}`);
    const data = await response.json();
    console.log(`  YouTube verified: ${data.title} — ${data.author_name}`);
    if (!normalize(data.title).includes(normalize(source.title))) throw new Error(`Video title does not match ${source.title}`);
  } catch (error) {
    if (error.message.startsWith('Video title')) throw error;
    console.warn(`  YouTube verification unavailable for ${source.id}: ${error.message}`);
  }
}

async function buildTrack(source) {
  const candidate = await findRecording(source);
  const coverFile = join(coversDir, `${source.id}.jpg`);
  const originalFile = source.coverGrade ? join(originalCoversDir, `${source.id}.jpg`) : coverFile;
  const audioFile = join(audioDir, `${source.id}.m4a`);
  await cachedDownload(candidate.artworkUrl100.replace(/\/\d+x\d+bb\.(jpg|png)$/i, `/${artworkSize}x${artworkSize}bb.jpg`), originalFile);
  if (source.coverGrade) await gradeRealCover(source, originalFile, coverFile);
  await cachedDownload(candidate.previewUrl, audioFile);
  const coverBytes = await verifyCover(coverFile);
  const preview = await verifyPreview(audioFile);
  await verifyVideo(source);
  console.log(`${source.artist} — ${source.title} / ${candidate.collectionName} [iTunes ${candidate.trackId}; cover ${coverBytes} B; preview ${preview.duration.toFixed(3)} s / full ${(candidate.trackTimeMillis / 1000).toFixed(3)} s]`);
  return {
    id: source.id,
    title: source.title,
    artist: source.artist,
    album: source.album,
    cover: `/covers/${source.id}.jpg`,
    videoId: source.videoId,
    duration: Number((candidate.trackTimeMillis / 1000).toFixed(3)),
    previewUrl: `/audio/${source.id}.m4a`,
    isPreview: true,
    accent: source.accent,
  };
}

async function inParallel(items, limit, work) {
  const results = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const index = next++;
      results[index] = await work(items[index]);
    }
  }));
  return results;
}

function validateManifest(tracks) {
  const keys = ['id', 'title', 'artist', 'album', 'cover', 'videoId', 'duration', 'previewUrl', 'isPreview', 'accent'];
  const ids = new Set();
  for (const track of tracks) {
    if (Object.keys(track).join(',') !== keys.join(',')) throw new Error(`Unexpected Track fields: ${track.id}`);
    if (ids.has(track.id)) throw new Error(`Duplicate Track id: ${track.id}`);
    ids.add(track.id);
    for (const key of ['id', 'title', 'artist', 'album']) if (typeof track[key] !== 'string' || !track[key]) throw new Error(`Invalid ${key}: ${track.id}`);
    if (!validVideoId(track.videoId)) throw new Error(`Invalid YouTube video ID: ${track.id}`);
    if (!Number.isFinite(track.duration) || track.duration <= 0) throw new Error(`Invalid full duration: ${track.id}`);
    if (track.cover !== `/covers/${track.id}.jpg` || track.previewUrl !== `/audio/${track.id}.m4a`) throw new Error(`Non-local media URL: ${track.id}`);
    if (track.isPreview !== true || !/^#[\da-f]{6}$/i.test(track.accent)) throw new Error(`Invalid preview/accent: ${track.id}`);
  }
}

await Promise.all([coversDir, originalCoversDir, audioDir, dirname(manifestPath)].map(path => mkdir(path, { recursive: true })));

if (checkOnly) {
  const tracks = JSON.parse(await readFile(manifestPath, 'utf8'));
  if (!Array.isArray(tracks)) throw new Error('media.json must be an ARRAY of Track objects');
  validateManifest(tracks);
  for (const track of tracks) {
    const coverBytes = await verifyCover(join(root, 'public', track.cover));
    const preview = await verifyPreview(join(root, 'public', track.previewUrl));
    console.log(`${track.id}: valid JPEG (${coverBytes} B), AAC preview (${preview.duration.toFixed(3)} s), full duration (${track.duration} s)`);
  }
  console.log(`Verified ${tracks.length} local tracks. All video IDs have the 11-character format.`);
} else {
  const tracks = await inParallel(sources, 4, async source => ({ source, track: await buildTrack(source) }));
  const missingVideos = tracks.filter(({ track }) => !validVideoId(track.videoId));
  const manifest = tracks.filter(({ track }) => validVideoId(track.videoId)).map(({ track }) => track);
  validateManifest(manifest);
  if (manifest.length < 16) throw new Error(`Only ${manifest.length} tracks have verified video IDs; need at least 16.`);
  for (const { source } of missingVideos) console.warn(`MISSING VIDEO ID (omitted, not invented): ${source.artist} — ${source.title}`);
  await writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
  console.log(`\nWrote ${manifest.length} tracks to src/data/media.json. ${sources.length} real artwork/audio pairs available locally; ${missingVideos.length} unverified video IDs omitted.`);
}
