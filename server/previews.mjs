import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { ServiceError, isWithinDirectory } from './common.mjs';
import { findExecutable, runCapture } from './binaries.mjs';

export function trustedPreviewUrl(value) {
  if (typeof value !== 'string' || value.length > 2048 || /[\u0000-\u001f]/.test(value)) return null;
  if (/^\/audio\/[A-Za-z0-9_./-]+$/.test(value) && !value.split('/').includes('..')) return { type: 'app', value };
  try {
    const url = new URL(value);
    const host = url.hostname.toLowerCase();
    const apple = host === 'itunes.apple.com' || host === 'audio-ssl.itunes.apple.com' || host === 'audio.itunes.apple.com' || host.endsWith('.mzstatic.com');
    if (url.protocol === 'https:' && apple && !url.username && !url.password && (!url.port || url.port === '443')) return { type: 'apple', value: url.href };
  } catch { /* Only known licensed app/Apple sources are accepted. */ }
  return null;
}

export async function resolvePreviewSource(track, { publicDir, sourceProvider, localOrigin } = {}) {
  const source = trustedPreviewUrl(track.previewUrl);
  if (!source) throw new ServiceError('Для этого трека нет разрешённого короткого предпросмотра.');
  if (source.type === 'app' && sourceProvider) {
    try {
      const candidate = new URL(sourceProvider(track, source.value));
      if (localOrigin && candidate.origin === new URL(localOrigin).origin && candidate.pathname === source.value && !candidate.username && !candidate.password) return { type: 'https', value: candidate.href };
    } catch { /* Use a real app-owned audio file when available. */ }
  }
  if (source.type === 'app' && publicDir) {
    const filename = path.resolve(publicDir, `.${source.value}`);
    if (!isWithinDirectory(filename, path.join(publicDir, 'audio')) || !isWithinDirectory(filename, publicDir)) throw new ServiceError('Недопустимый путь предпросмотра.');
    try { if ((await fs.promises.stat(filename)).isFile()) return { type: 'file', value: filename }; } catch { /* Missing local asset. */ }
  }
  if (source.type === 'apple') return { type: 'https', value: source.value };
  throw new ServiceError('Аудиофайл предпросмотра не найден. Попробуйте открыть полный трек в YouTube Music.', 404);
}

export async function probeAudioDuration(filename, ffmpegPath) {
  const name = process.platform === 'win32' ? 'ffprobe.exe' : 'ffprobe';
  const ffprobe = await findExecutable([name], { extraPaths: [path.join(path.dirname(ffmpegPath), name)] });
  if (ffprobe) {
    try {
      const result = await runCapture(ffprobe, ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=noprint_wrappers=1:nokey=1', filename], { timeout: 15_000 });
      const value = Number(result.stdout.trim());
      if (result.code === 0 && Number.isFinite(value) && value > 0) return value;
    } catch { /* ffmpeg itself can also report actual media duration. */ }
  }
  const result = await runCapture(ffmpegPath, ['-hide_banner', '-i', filename], { timeout: 15_000 });
  const match = result.stderr.match(/Duration:\s*(\d+):(\d+):([\d.]+)/);
  const duration = match ? Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3]) : 0;
  if (!Number.isFinite(duration) || duration <= 0) throw new ServiceError('Не удалось проверить длительность аудиофайла.');
  return duration;
}

export async function convertPreview({ input, output, format, duration, ffmpegPath, signal, onProgress, onChild }) {
  if (!['mp3', 'm4a'].includes(format)) throw new ServiceError('Выберите формат MP3 или M4A.');
  const args = [
    '-nostdin', '-hide_banner', '-loglevel', 'error', '-progress', 'pipe:1', '-nostats', '-i', input,
    '-vn', '-map', '0:a:0', '-t', '60',
    ...(format === 'mp3' ? ['-c:a', 'libmp3lame', '-q:a', '2'] : ['-c:a', 'copy']),
    '-y', output,
  ];
  await new Promise((resolve, reject) => {
    const child = spawn(ffmpegPath, args, { shell: false, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    onChild?.(child);
    let stderr = '';
    let settled = false;
    const finish = error => {
      if (settled) return;
      settled = true;
      signal?.removeEventListener('abort', abort);
      if (error) reject(error); else resolve();
    };
    const abort = () => { child.kill(); finish(new ServiceError('Загрузка отменена.', 409, 'CANCELLED')); };
    if (signal?.aborted) { abort(); return; }
    signal?.addEventListener('abort', abort, { once: true });
    const timer = setTimeout(() => { child.kill(); finish(new ServiceError('Обработка предпросмотра заняла слишком много времени.', 504)); }, 120_000);
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', chunk => { stderr = (stderr + chunk).slice(-64_000); });
    child.stdout.on('data', chunk => {
      for (const match of String(chunk).matchAll(/out_time_(?:ms|us)=(\d+)/g)) onProgress?.(Math.min(95, Number(match[1]) / 1_000_000 / duration * 95));
    });
    child.once('error', () => { clearTimeout(timer); finish(new ServiceError('Не удалось запустить ffmpeg. Проверьте установку и повторите загрузку.', 503)); });
    child.once('close', code => {
      clearTimeout(timer);
      onChild?.(null);
      finish(code === 0 ? null : new ServiceError('Не удалось преобразовать короткий предпросмотр. Попробуйте другой формат.', 502));
    });
  });
  if (signal?.aborted) throw new ServiceError('Загрузка отменена.', 409, 'CANCELLED');
  let stat;
  try { stat = await fs.promises.stat(output); } catch { throw new ServiceError('ffmpeg не создал аудиофайл предпросмотра.', 502); }
  if (!stat.isFile() || !stat.size) throw new ServiceError('Получен пустой аудиофайл предпросмотра.', 502);
  const actualDuration = await probeAudioDuration(output, ffmpegPath);
  return { duration: actualDuration, bytes: stat.size };
}
