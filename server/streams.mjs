import { ServiceError, validateVideoId, asMessage } from './common.mjs';
import { ensureYtDlp, runCapture, findJsRuntime } from './binaries.mjs';
import { downloadErrorMessage } from './downloader.mjs';
import { getSystemProxy } from './network.mjs';

export class StreamResolver {
  constructor(dataDir) {
    this.dataDir = dataDir;
    this.cache = new Map();
    this.pending = new Map();
  }

  async resolve(value) {
    const videoId = validateVideoId(value);
    const cached = this.cache.get(videoId);
    if (cached && cached.expiresAt > Date.now()) return cached.result;
    if (this.pending.has(videoId)) return this.pending.get(videoId);
    if (this.pending.size >= 2) throw new ServiceError('Слишком много запросов аудиопотоков. Попробуйте через несколько секунд.', 429);
    const promise = this.performResolve(videoId);
    this.pending.set(videoId, promise);
    try { return await promise; } finally { this.pending.delete(videoId); }
  }

  async performResolve(videoId) {
    try {
      const ytdlp = await ensureYtDlp(this.dataDir);
      const jsRuntime = await findJsRuntime();
      const proxy = await getSystemProxy();
      const result = await runCapture(ytdlp.command, [
        ...ytdlp.prefix, ...(jsRuntime ? ['--js-runtimes', jsRuntime.arg] : []), '--ignore-config', '--no-cache-dir', '--no-playlist', '--no-warnings', '--no-color',
        ...(proxy ? ['--proxy', proxy] : []),
        '--socket-timeout', '15', '--retries', '1', '--format', 'bestaudio/best',
        '--dump-single-json', '--skip-download', `https://www.youtube.com/watch?v=${videoId}`,
      ], { timeout: 45_000, maxOutput: 6_000_000 });
      if (result.code !== 0) throw new ServiceError(downloadErrorMessage(result.stderr), 502, 'STREAM_UNAVAILABLE');
      const info = JSON.parse(result.stdout);
      const formats = Array.isArray(info.formats) ? info.formats : [];
      const candidates = formats.filter(format => format.url && (!format.vcodec || format.vcodec === 'none') && (!format.acodec || format.acodec !== 'none')).sort((a, b) => (b.abr || 0) - (a.abr || 0));
      const audioUrl = info.url || candidates[0]?.url;
      if (typeof audioUrl !== 'string' || !audioUrl.startsWith('https://')) throw new ServiceError('YouTube не вернул прямой аудиопоток для этого видео.', 502);
      let expiresAt = Date.now() + 20 * 60_000;
      try {
        const expiry = Number(new URL(audioUrl).searchParams.get('expire'));
        if (expiry > 0) expiresAt = Math.min(expiresAt, expiry * 1000 - 30_000);
      } catch { /* The URL is still required to be HTTPS. */ }
      const audioFormat = candidates.find(format => format.url === audioUrl) || info;
      const resolved = {
        videoId, url: audioUrl, audioUrl,
        duration: Number.isFinite(info.duration) ? info.duration : 0,
        mimeType: audioFormat.ext === 'm4a' ? 'audio/mp4' : audioFormat.ext === 'webm' ? 'audio/webm' : undefined,
        title: typeof info.title === 'string' ? info.title.slice(0, 300) : '',
        artist: typeof info.artist === 'string' ? info.artist.slice(0, 300) : typeof info.uploader === 'string' ? info.uploader.slice(0, 300) : '',
      };
      this.cache.set(videoId, { result: resolved, expiresAt });
      while (this.cache.size > 30) this.cache.delete(this.cache.keys().next().value);
      return resolved;
    } catch (error) {
      if (error instanceof ServiceError) throw error;
      if (error instanceof SyntaxError) throw new ServiceError('Некорректный ответ YouTube при получении аудиопотока.', 502);
      throw new ServiceError(asMessage(error, 'Не удалось получить аудиопоток.'), 502, 'STREAM_UNAVAILABLE');
    }
  }
}
