import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { ServiceError } from './common.mjs';
import { ensureFfmpeg, findFfmpeg, runCapture } from './binaries.mjs';
import { probeAudioDuration } from './previews.mjs';

// Converts audio containers that Chromium cannot decode directly (e.g. WMA, APE, AC-3, WV, MKA)
// into an HTTP-streamable AAC .m4a file served locally with Range support. Nothing leaves the device.
export class LocalAudioConverter {
  constructor({ dataDir }) {
    this.dataDir = dataDir;
    this.directory = path.join(dataDir, 'local-converted');
    this.files = new Map();
    this.pathCache = new Map();
    this.inFlight = new Map();
  }

  // Converts an already-on-disk audio file directly from its filesystem path (no upload through
  // memory) and caches the result so pressing Play a second time is instant.
  async convertFilePath(filePath) {
    if (typeof filePath !== 'string' || !path.isAbsolute(filePath)) throw new ServiceError('Некорректный путь к аудиофайлу.', 400);
    const resolved = path.resolve(filePath);
    const stat = await fs.promises.stat(resolved).catch(() => null);
    if (!stat || !stat.isFile() || stat.size === 0) throw new ServiceError('Аудиофайл был перемещён или удалён.', 404);
    if (stat.size > 1024 * 1024 * 1024) throw new ServiceError('Файл слишком большой для конвертации.', 413);
    const cacheKey = `${resolved.toLowerCase()}:${stat.size}:${Math.round(stat.mtimeMs)}`;
    const existingId = this.pathCache.get(cacheKey);
    if (existingId && this.files.has(existingId) && fs.existsSync(this.files.get(existingId).filePath)) {
      const existing = this.files.get(existingId);
      return { id: existingId, url: `/api/local-audio/file/${encodeURIComponent(existingId)}`, duration: existing.duration || 0 };
    }
    if (this.inFlight.has(cacheKey)) return this.inFlight.get(cacheKey);

    const task = (async () => {
      let ffmpeg = await findFfmpeg(this.dataDir);
      if (!ffmpeg) ffmpeg = await ensureFfmpeg(this.dataDir);
      const id = randomUUID();
      await fs.promises.mkdir(this.directory, { recursive: true, mode: 0o700 });
      const outputPath = path.join(this.directory, `${id}.m4a`);
      try {
        const result = await runCapture(ffmpeg, [
          '-y', '-v', 'error', '-nostdin', '-i', resolved, '-vn', '-map', '0:a:0',
          '-c:a', 'aac', '-b:a', '256k', '-movflags', '+faststart', outputPath,
        ], { timeout: 240_000, maxOutput: 200_000 });
        if (result.code !== 0 || !fs.existsSync(outputPath)) throw new ServiceError('Этот аудиофайл не удалось декодировать. Возможно, он повреждён.', 422);
        const duration = await probeAudioDuration(outputPath, ffmpeg).catch(() => 0);
        this.files.set(id, { filePath: outputPath, duration });
        this.pathCache.set(cacheKey, id);
        while (this.files.size > 48) {
          const oldestId = this.files.keys().next().value;
          const oldest = this.files.get(oldestId);
          this.files.delete(oldestId);
          for (const [key, mapped] of this.pathCache) if (mapped === oldestId) this.pathCache.delete(key);
          if (oldest?.filePath) await fs.promises.rm(oldest.filePath, { force: true }).catch(() => {});
        }
        return { id, url: `/api/local-audio/file/${encodeURIComponent(id)}`, duration };
      } catch (error) {
        await fs.promises.rm(outputPath, { force: true }).catch(() => {});
        throw error;
      }
    })().finally(() => this.inFlight.delete(cacheKey));
    this.inFlight.set(cacheKey, task);
    return task;
  }

  async convert(buffer, originalName = '') {
    if (!Buffer.isBuffer(buffer) || buffer.length === 0) throw new ServiceError('Пустой аудиофайл.', 400);
    if (buffer.length > 512 * 1024 * 1024) throw new ServiceError('Локальный файл слишком большой для конвертации (максимум 512 МБ).', 413);
    let ffmpeg = await findFfmpeg(this.dataDir);
    if (!ffmpeg) ffmpeg = await ensureFfmpeg(this.dataDir);

    const safeExt = /^\.[a-z0-9]{1,5}$/.test(path.extname(originalName).toLowerCase()) ? path.extname(originalName).toLowerCase() : '.audio';
    const id = randomUUID();
    await fs.promises.mkdir(this.directory, { recursive: true, mode: 0o700 });
    const inputPath = path.join(this.directory, `${id}-source${safeExt}`);
    const outputPath = path.join(this.directory, `${id}.m4a`);
    try {
      await fs.promises.writeFile(inputPath, buffer, { mode: 0o600 });
      const result = await runCapture(ffmpeg, [
        '-y', '-v', 'error', '-nostdin', '-i', inputPath, '-vn', '-map', '0:a:0',
        '-c:a', 'aac', '-b:a', '256k', '-movflags', '+faststart', outputPath,
      ], { timeout: 180_000, maxOutput: 200_000 });
      if (result.code !== 0 || !fs.existsSync(outputPath)) throw new ServiceError('Этот аудиофайл не удалось декодировать. Возможно, он повреждён.', 422);
      const duration = await probeAudioDuration(outputPath, ffmpeg).catch(() => 0);
      this.files.set(id, { filePath: outputPath, duration });
      while (this.files.size > 24) {
        const oldestId = this.files.keys().next().value;
        const oldest = this.files.get(oldestId);
        this.files.delete(oldestId);
        if (oldest?.filePath) await fs.promises.rm(oldest.filePath, { force: true }).catch(() => {});
      }
      return { id, url: `/api/local-audio/file/${encodeURIComponent(id)}`, duration };
    } catch (error) {
      await fs.promises.rm(outputPath, { force: true }).catch(() => {});
      throw error;
    } finally {
      await fs.promises.rm(inputPath, { force: true }).catch(() => {});
    }
  }

  getFile(idValue) {
    if (typeof idValue !== 'string' || !/^[a-f0-9-]{36}$/i.test(idValue)) throw new ServiceError('Файл не найден.', 404);
    const item = this.files.get(idValue);
    if (!item || !fs.existsSync(item.filePath)) throw new ServiceError('Временный аудиофайл уже удалён. Добавьте файл заново.', 404);
    return item;
  }

  async close() {
    for (const item of this.files.values()) await fs.promises.rm(item.filePath, { force: true }).catch(() => {});
    this.files.clear();
  }
}
