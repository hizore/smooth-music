import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { createHash, randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { ServiceError } from './common.mjs';
import { proxyFetch } from './network.mjs';

const moduleDirectory = path.dirname(fileURLToPath(import.meta.url));
// Electron cannot spawn an executable from inside an asar archive. The build must
// unpack server/bin/**, and this points the native helper at that actual unpacked path.
const bundledBin = path.join(moduleDirectory.replace(/([\\/])app\.asar([\\/]|$)/, '$1app.asar.unpacked$2'), 'bin');

export function runCapture(command, args, { timeout = 8000, maxOutput = 1_000_000 } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { shell: false, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    let settled = false;
    const timer = setTimeout(() => {
      child.kill();
      if (!settled) { settled = true; reject(new ServiceError('Истекло время ожидания вспомогательной программы.', 504)); }
    }, timeout);
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', chunk => {
      if (stdout.length < maxOutput) stdout += chunk.slice(0, maxOutput - stdout.length);
    });
    child.stderr.on('data', chunk => {
      if (stderr.length < maxOutput) stderr += chunk.slice(0, maxOutput - stderr.length);
    });
    child.on('error', error => {
      clearTimeout(timer);
      if (!settled) { settled = true; reject(error); }
    });
    child.on('close', code => {
      clearTimeout(timer);
      if (!settled) { settled = true; resolve({ code, stdout, stderr }); }
    });
  });
}

async function isFile(filename) {
  try { return (await fs.promises.stat(filename)).isFile(); } catch { return false; }
}

async function executableCandidates(names, { configured, extraPaths = [] } = {}) {
  const candidates = configured ? [path.resolve(configured)] : [];
  candidates.push(...extraPaths);
  const directories = (process.env.PATH || '').split(path.delimiter).filter(Boolean);
  if (process.platform === 'win32') directories.push(path.join(os.homedir(), 'AppData', 'Local', 'Microsoft', 'WinGet', 'Links'));
  for (const directory of directories) for (const name of names) candidates.push(path.join(directory, name));
  const found = [];
  for (const candidate of new Set(candidates)) {
    if (path.isAbsolute(candidate) && await isFile(candidate)) found.push(candidate);
  }
  return found;
}

export async function findExecutable(names, { configured, extraPaths = [] } = {}) {
  return (await executableCandidates(names, { configured, extraPaths }))[0] || null;
}

// Cold-start of a PyInstaller binary (especially from a freshly extracted portable temp folder
// under antivirus scanning and game load) can exceed 8 seconds. Give --version enough headroom.
const YTDLP_PROBE_TIMEOUT = 25_000;
const FFMPEG_PROBE_TIMEOUT = 20_000;
const VERSION_RE = /\b\d{4}\.\d{1,2}\.\d{1,2}\b/;
let ytDlpProbeCache = null;
let ffmpegProbeCache = null;

function ensurePosixExec(filePath) {
  if (process.platform === 'win32') return;
  try { if (fs.statSync(filePath).isFile()) fs.chmodSync(filePath, 0o755); } catch { /* System-owned files may not be writable. */ }
}

export async function findYtDlp(dataDir, { force = false, extraCandidates } = {}) {
  if (!force && !extraCandidates && ytDlpProbeCache && Date.now() - ytDlpProbeCache.checkedAt < 10 * 60_000) return ytDlpProbeCache.value;
  const names = process.platform === 'win32' ? ['yt-dlp.exe'] : ['yt-dlp'];
  if (process.platform !== 'win32') {
    ensurePosixExec(path.join(dataDir, 'bin', 'yt-dlp'));
    ensurePosixExec(path.join(bundledBin, 'yt-dlp'));
  }
  const fileCandidates = extraCandidates || await executableCandidates(names, {
    configured: process.env.SMOOTH_YTDLP,
    extraPaths: [
      path.join(dataDir, 'bin', names[0]),
      path.join(bundledBin, names[0]),
    ],
  });
  const candidates = fileCandidates.map(item => typeof item === 'string' ? { command: item, prefix: [] } : { command: item.command, prefix: item.prefix || [] });
  if (!process.env.SMOOTH_YTDLP) {
    for (const command of [process.env.SMOOTH_PYTHON, process.platform === 'win32' ? 'python.exe' : 'python3', 'python'].filter(Boolean)) {
      candidates.push({ command, prefix: ['-m', 'yt_dlp'] });
    }
  }
  let found = null;
  for (const candidate of candidates) {
    try {
      const result = await runCapture(candidate.command, [...candidate.prefix, '--version'], { timeout: YTDLP_PROBE_TIMEOUT });
      const line = result.stdout.split(/\r?\n/).map(item => item.trim()).find(item => VERSION_RE.test(item));
      if (result.code === 0 && line && VERSION_RE.test(line)) {
        found = { ...candidate, version: (line.match(VERSION_RE)?.[0] || line) };
        break;
      }
    } catch { /* A broken/shadowing candidate must not stop us from trying bundled and PATH copies. */ }
  }
  if (!extraCandidates) ytDlpProbeCache = { checkedAt: Date.now(), value: found };
  return found;
}

export async function findFfmpeg(dataDir, { force = false, extraCandidates } = {}) {
  if (!force && !extraCandidates && ffmpegProbeCache && Date.now() - ffmpegProbeCache.checkedAt < 10 * 60_000) return ffmpegProbeCache.value;
  const names = process.platform === 'win32' ? ['ffmpeg.exe'] : ['ffmpeg'];
  if (process.platform !== 'win32') {
    ensurePosixExec(path.join(dataDir, 'bin', 'ffmpeg'));
    ensurePosixExec(path.join(bundledBin, 'ffmpeg'));
  }
  const candidates = extraCandidates || await executableCandidates(names, {
    configured: process.env.SMOOTH_FFMPEG,
    extraPaths: [
      path.join(dataDir, 'bin', names[0]),
      path.join(bundledBin, names[0]),
    ],
  });
  let found = null;
  for (const executable of candidates) {
    try {
      const result = await runCapture(executable, ['-version'], { timeout: FFMPEG_PROBE_TIMEOUT });
      if (result.code === 0 && /ffmpeg version/i.test(result.stdout)) { found = executable; break; }
    } catch { /* Try the next candidate. */ }
  }
  if (!extraCandidates) ffmpegProbeCache = { checkedAt: Date.now(), value: found };
  return found;
}

// Modern yt-dlp requires a JavaScript runtime (Node.js or Deno) to solve YouTube's EJS/nsig
// signature challenges. Without --js-runtimes yt-dlp warns that formats are missing and fails.
let jsRuntimeCache = null;
export async function findJsRuntime({ force = false } = {}) {
  if (!force && jsRuntimeCache && Date.now() - jsRuntimeCache.checkedAt < 30 * 60_000) return jsRuntimeCache.value;
  let found = null;
  const winNode = process.platform === 'win32' ? 'node.exe' : 'node';
  const standardDirs = process.platform === 'win32'
    ? [process.env.ProgramFiles, process.env['ProgramFiles(x86)'], process.env.LOCALAPPDATA].filter(Boolean).map(dir => path.join(dir, 'nodejs', winNode))
    : ['/usr/local/bin/node', '/usr/bin/node'];
  const candidates = [];
  if (process.env.SMOOTH_NODE) candidates.push(path.resolve(process.env.SMOOTH_NODE));
  candidates.push(...standardDirs);
  for (const dir of (process.env.PATH || '').split(path.delimiter).filter(Boolean)) candidates.push(path.join(dir, winNode));
  if (process.platform === 'win32') candidates.push(path.join(os.homedir(), 'AppData', 'Local', 'Microsoft', 'WinGet', 'Links', winNode));
  for (const candidate of [...new Set(candidates)]) {
    if (!path.isAbsolute(candidate) || !await isFile(candidate)) continue;
    try {
      const result = await runCapture(candidate, ['--version'], { timeout: 10_000 });
      if (result.code === 0 && /^v\d+\.\d+/.test(result.stdout.trim())) { found = { runtime: 'node', path: candidate, arg: `node:${candidate}` }; break; }
    } catch { /* Try next Node location */ }
  }
  if (!found && process.env.SMOOTH_DENO) {
    try {
      const candidate = path.resolve(process.env.SMOOTH_DENO);
      const result = await runCapture(candidate, ['--version'], { timeout: 10_000 });
      if (result.code === 0) found = { runtime: 'deno', path: candidate, arg: `deno:${candidate}` };
    } catch { /* No deno */ }
  }
  jsRuntimeCache = { checkedAt: Date.now(), value: found };
  return found;
}

// Standard Firefox cookie database presence (yt-dlp --cookies-from-browser firefox).
let firefoxCookiesCache = null;
export async function firefoxCookiesAvailable({ force = false } = {}) {
  if (!force && firefoxCookiesCache && Date.now() - firefoxCookiesCache.checkedAt < 60_000) return firefoxCookiesCache.value;
  let root = '';
  if (process.env.SMOOTH_FIREFOX_PROFILES) root = path.resolve(process.env.SMOOTH_FIREFOX_PROFILES);
  else if (process.platform === 'win32' && process.env.APPDATA) root = path.join(process.env.APPDATA, 'Mozilla', 'Firefox', 'Profiles');
  else if (process.platform === 'darwin') root = path.join(os.homedir(), 'Library', 'Application Support', 'Firefox', 'Profiles');
  else root = path.join(os.homedir(), '.mozilla', 'firefox');
  let available = false;
  try {
    const entries = await fs.promises.readdir(root, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const db = path.join(root, entry.name, 'cookies.sqlite');
      if (await isFile(db)) { available = true; break; }
    }
  } catch { available = false; }
  firefoxCookiesCache = { checkedAt: Date.now(), value: available };
  return available;
}

// Copies a file into a fresh destination without carrying over NTFS Zone.Identifier (Mark-of-the-Web).
// Portable EXEs unpack tools into Temp with MOTW, which triggers SmartScreen/Defender blocks or slow scans.
async function seedFromBundled(source, destination) {
  if (!await isFile(source)) return false;
  await fs.promises.mkdir(path.dirname(destination), { recursive: true, mode: 0o700 });
  const partial = `${destination}.${randomUUID()}.seed`;
  try {
    await fs.promises.copyFile(source, partial);
    await fs.promises.rename(partial, destination);
    ensurePosixExec(destination);
    return true;
  } catch {
    await fs.promises.rm(partial, { force: true }).catch(() => {});
    return false;
  }
}

export async function httpsDownload(url, destination, { maxBytes = 200_000_000, signal, onProgress } = {}) {
  let current = url;
  let response;
  const controller = new AbortController();
  const abort = () => controller.abort();
  signal?.addEventListener('abort', abort, { once: true });
  const timeout = setTimeout(abort, 10 * 60_000);
  try {
    for (let redirects = 0; redirects < 6; redirects += 1) {
      const parsed = new URL(current);
      if (parsed.protocol !== 'https:') throw new ServiceError('Разрешены только HTTPS-загрузки вспомогательных программ.', 502);
      response = await proxyFetch(parsed, { redirect: 'manual', signal: controller.signal, headers: { 'User-Agent': 'Smooth-Music/1.0' } });
      if ([301, 302, 303, 307,308].includes(response.status)) {
        const location = response.headers.get('location');
        await response.body?.cancel();
        if (!location) throw new ServiceError('Некорректное перенаправление сервера.', 502);
        current = new URL(location, parsed).href;
        continue;
      }
      break;
    }
    if (!response?.ok || !response.body) throw new ServiceError(`Сервер вспомогательной программы ответил HTTP ${response?.status || 0}.`, 502);
    const length = Number(response.headers.get('content-length')) || 0;
    if (length > maxBytes) throw new ServiceError('Архив вспомогательной программы слишком большой.', 502);
    await fs.promises.mkdir(path.dirname(destination), { recursive: true, mode: 0o700 });
    const handle = await fs.promises.open(destination, 'w', 0o600);
    const hash = createHash('sha256');
    let bytes = 0;
    try {
      for await (const chunk of response.body) {
        bytes += chunk.byteLength;
        if (bytes > maxBytes) throw new ServiceError('Превышен допустимый размер вспомогательной программы.', 502);
        hash.update(chunk);
        await handle.write(chunk);
        onProgress?.({ bytes, total: length });
      }
    } finally { await handle.close(); }
    return { bytes, sha256: hash.digest('hex') };
  } finally {
    clearTimeout(timeout);
    signal?.removeEventListener('abort', abort);
  }
}

async function fetchOfficialChecksum(checksumUrl, filename, repository) {
  const headers = { 'User-Agent': 'Smooth-Music/1.0', 'Accept': 'text/plain, application/json;q=0.9, */*;q=0.5' };
  try {
    const checksumResponse = await proxyFetch(checksumUrl, { signal: AbortSignal.timeout(30_000), headers, redirect: 'follow' });
    if (checksumResponse.ok) {
      const checksumText = await checksumResponse.text();
      if (checksumText.length > 1_000_000) throw new ServiceError('Некорректный файл контрольных сумм.', 502);
      const checksumLine = checksumText.split(/\r?\n/).find(line => {
        const match = line.trim().match(/^([a-f0-9]{64})\s+\*?(.+)$/i);
        return match && path.basename(match[2].replace(/^\.\//, '')) === filename;
      });
      const expected = checksumLine?.trim().match(/^([a-f0-9]{64})\s+/i)?.[1];
      if (expected) return expected;
    } else {
      await checksumResponse.body?.cancel();
    }
  } catch { /* Fall back to the official GitHub release metadata below. */ }
  // Independent official source: GitHub Releases asset metadata exposes sha256 digests.
  if (repository) {
    try {
      const metaResponse = await proxyFetch(`https://api.github.com/repos/${repository}/releases/latest`, {
        signal: AbortSignal.timeout(30_000),
        headers: { ...headers, 'Accept': 'application/vnd.github+json' },
      });
      if (metaResponse.ok) {
        const meta = await metaResponse.json();
        const asset = Array.isArray(meta?.assets) ? meta.assets.find(item => item?.name === filename) : null;
        const digest = typeof asset?.digest === 'string' ? asset.digest.match(/^sha256:([a-f0-9]{64})$/i)?.[1] : null;
        if (digest) return digest;
      }
    } catch { /* Both sources failed; report a clear error below. */ }
  }
  throw new ServiceError('Не удалось получить контрольную сумму официальной сборки (оба источника GitHub недоступны).', 502);
}

export async function verifiedBinary(url, checksumUrl, filename, destination, options, repository = 'yt-dlp/yt-dlp') {
  const partial = `${destination}.${randomUUID()}.part`;
  try {
    const expected = await fetchOfficialChecksum(checksumUrl, filename, repository);
    const downloaded = await httpsDownload(url, partial, options);
    if (downloaded.sha256.toLowerCase() !== expected.toLowerCase()) {
      throw new ServiceError('Контрольная сумма вспомогательной программы не совпала. Загрузка отклонена.', 502);
    }
    await fs.promises.rename(partial, destination);
  } catch (error) {
    await fs.promises.rm(partial, { force: true }).catch(() => {});
    throw error;
  }
}

export async function ensureYtDlp(dataDir, { signal } = {}) {
  if (signal?.aborted) throw new ServiceError('Загрузка отменена.', 409, 'CANCELLED');
  const isWin = process.platform === 'win32';
  const isLinux = process.platform === 'linux';
  const binDir = path.join(dataDir, 'bin');
  const destination = path.join(binDir, isWin ? 'yt-dlp.exe' : 'yt-dlp');
  const installed = await findYtDlp(dataDir);
  if (installed) {
    // Run yt-dlp from the stable user-data folder rather than a Temp portable extraction
    // (no Mark-of-the-Web, no SmartScreen re-prompt per launch, survives temp cleanup).
    if (isWin && installed.prefix.length === 0 && path.resolve(installed.command) !== path.resolve(destination)) {
      if (await seedFromBundled(installed.command, destination)) {
        const seeded = await findYtDlp(dataDir, { force: true });
        if (seeded) return seeded;
      }
    }
    return installed;
  }
  if (!isWin && !isLinux) {
    throw new ServiceError('Установите yt-dlp: python3 -m pip install -U yt-dlp. Затем повторите загрузку.', 503, 'YTDLP_MISSING');
  }
  await fs.promises.mkdir(binDir, { recursive: true, mode: 0o700 });

  // Before touching the network, copy our already-bundled yt-dlp into the stable user data folder.
  if (await seedFromBundled(path.join(bundledBin, isWin ? 'yt-dlp.exe' : 'yt-dlp'), destination)) {
    const seeded = await findYtDlp(dataDir, { force: true });
    if (seeded) return seeded;
  }

  // On Linux download the official standalone yt-dlp_linux binary (no Python required).
  const assetName = isWin ? 'yt-dlp.exe' : 'yt-dlp_linux';
  try {
    await verifiedBinary(
      `https://github.com/yt-dlp/yt-dlp/releases/latest/download/${assetName}`,
      'https://github.com/yt-dlp/yt-dlp/releases/latest/download/SHA2-256SUMS',
      assetName, destination, { signal, maxBytes: 120_000_000 }, 'yt-dlp/yt-dlp',
    );
    ensurePosixExec(destination);
  } catch (error) {
    if (signal?.aborted) throw new ServiceError('Загрузка отменена.', 409, 'CANCELLED');
    throw new ServiceError(`Не удалось подготовить yt-dlp автоматически. Проверьте интернет или установите yt-dlp вручную (pip install -U yt-dlp). ${error.message}`, 503, 'YTDLP_MISSING');
  }
  const result = await findYtDlp(dataDir, { force: true });
  if (!result) throw new ServiceError('Загруженный yt-dlp не запустился в системе.', 503, 'YTDLP_MISSING');
  return result;
}

async function locateFile(directory, name, depth = 0) {
  if (depth > 4) return null;
  const entries = await fs.promises.readdir(directory, { withFileTypes: true });
  for (const entry of entries.slice(0, 2000)) {
    const filename = path.join(directory, entry.name);
    if (entry.isFile() && entry.name.toLowerCase() === name.toLowerCase()) return filename;
    if (entry.isDirectory()) {
      const nested = await locateFile(filename, name, depth + 1);
      if (nested) return nested;
    }
  }
  return null;
}

export async function ensureFfmpeg(dataDir, { signal } = {}) {
  const installed = await findFfmpeg(dataDir);
  if (installed) return installed;
  const isWin = process.platform === 'win32';
  const isLinux = process.platform === 'linux';
  if (!isWin && !isLinux) {
    throw new ServiceError('Установите ffmpeg, например: brew install ffmpeg (macOS). Для скачивания аудио он обязателен.', 503, 'FFMPEG_MISSING');
  }
  const binDir = path.join(dataDir, 'bin');
  const temporary = path.join(binDir, `.ffmpeg-${randomUUID()}`);
  const archive = `${temporary}.${isWin ? 'zip' : 'tar.xz'}`;
  await fs.promises.mkdir(binDir, { recursive: true, mode: 0o700 });
  try {
    const filename = isWin ? 'ffmpeg-master-latest-win64-gpl.zip' : 'ffmpeg-master-latest-linux64-gpl.tar.xz';
    await verifiedBinary(
      `https://github.com/yt-dlp/FFmpeg-Builds/releases/latest/download/${filename}`,
      'https://github.com/yt-dlp/FFmpeg-Builds/releases/latest/download/checksums.sha256',
      filename, archive, { signal, maxBytes: 260_000_000 }, 'yt-dlp/FFmpeg-Builds',
    );
    await fs.promises.mkdir(temporary, { recursive: true, mode: 0o700 });
    // A verified, fixed upstream archive is extracted without a shell. No user path reaches this process.
    const extraction = await runCapture(isWin ? 'tar.exe' : 'tar', ['-xf', archive, '-C', temporary], { timeout: 120_000 });
    if (extraction.code !== 0) throw new Error('Не удалось распаковать официальный архив ffmpeg.');
    const ffmpeg = await locateFile(temporary, isWin ? 'ffmpeg.exe' : 'ffmpeg');
    if (!ffmpeg) throw new Error('В архиве ffmpeg нет нужного файла.');
    const destFfmpeg = path.join(binDir, isWin ? 'ffmpeg.exe' : 'ffmpeg');
    await fs.promises.copyFile(ffmpeg, destFfmpeg);
    ensurePosixExec(destFfmpeg);
    const ffprobe = await locateFile(temporary, isWin ? 'ffprobe.exe' : 'ffprobe');
    if (ffprobe) {
      const destProbe = path.join(binDir, isWin ? 'ffprobe.exe' : 'ffprobe');
      await fs.promises.copyFile(ffprobe, destProbe);
      ensurePosixExec(destProbe);
    }
    const license = await locateFile(temporary, 'LICENSE');
    if (license) await fs.promises.copyFile(license, path.join(binDir, 'LICENSE-ffmpeg.txt'));
  } catch (error) {
    if (signal?.aborted) throw new ServiceError('Загрузка отменена.', 409, 'CANCELLED');
    throw new ServiceError(`Не удалось подготовить ffmpeg автоматически. Установите его вручную (например, sudo apt install ffmpeg) и повторите загрузку. ${error.message}`, 503, 'FFMPEG_MISSING');
  } finally {
    await fs.promises.rm(archive, { force: true }).catch(() => {});
    await fs.promises.rm(temporary, { recursive: true, force: true }).catch(() => {});
  }
  const result = await findFfmpeg(dataDir, { force: true });
  if (!result) throw new ServiceError('Не удалось запустить ffmpeg.', 503, 'FFMPEG_MISSING');
  return result;
}
