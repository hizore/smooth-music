import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { Downloader } from '../downloader.mjs';
import { runCapture } from '../binaries.mjs';
import { createApp } from '../index.mjs';
import { PresenceService } from '../presence.mjs';
import { SettingsStore } from '../settings.mjs';

const root = process.env.SMOOTH_TEST_DATA_DIR || os.tmpdir();
fs.mkdirSync(root, { recursive: true });
const dataDir = fs.mkdtempSync(path.join(root, 'smooth-pipeline-'));
const source = 'https://archive.org/download/BigBuckBunny_328/BigBuckBunny_512kb.mp4';
const downloads = new Downloader({ dataDir, sourceUrlProvider: () => source });
const app = createApp({ services: { downloads, settings: new SettingsStore(dataDir), presence: new PresenceService({ enabled: false }) }, searchProvider: async () => [] });
const server = await new Promise(resolve => { const server = app.listen(0, '127.0.0.1', () => resolve(server)); });
const result = { source, license: 'Big Buck Bunny by Blender Foundation, Creative Commons Attribution 3.0', youtubeRequiresUserLogin: true, formats: [] };
try {
  for (const format of ['m4a', 'mp3']) {
    const queued = await downloads.add({ id: `licensed-${format}`, title: `Big Buck Bunny — licensed pipeline test (${format})`, artist: 'Blender Foundation', album: 'Big Buck Bunny', cover: '', videoId: 'aqz-KE-bpKQ', duration: 596 }, format);
    const complete = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Pipeline test timed out (archive.org CDN can be slow on proxied links)')), 10 * 60_000);
      downloads.on('change', item => {
        if (item.id === queued.id && ['completed', 'error', 'cancelled'].includes(item.status)) { clearTimeout(timer); resolve(item); }
      });
    });
    if (complete.status !== 'completed') throw new Error(complete.error);
    const stat = fs.statSync(complete.filePath);
    const decode = await runCapture('ffmpeg', ['-v', 'error', '-i', complete.filePath, '-f', 'null', '-'], { timeout: 60000 });
    const response = await fetch(`http://127.0.0.1:${server.address().port}${complete.url}`, { headers: { Range: 'bytes=0-127' } });
    const bytes = new Uint8Array(await response.arrayBuffer());
    const restored = new Downloader({ dataDir }).list().find(item => item.id === complete.id);
    result.formats.push({ format, status: complete.status, bytes: stat.size, decodeExitCode: decode.code, rangeStatus: response.status, rangeBytes: bytes.length, restored: restored.status, rangeUrl: complete.url });
  }
  console.log(JSON.stringify(result, null, 2));
} finally {
  await downloads.destroy();
  server.close();
}
