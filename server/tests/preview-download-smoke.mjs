import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { createServices, startServer } from '../index.mjs';
import { trustedPreviewUrl } from '../previews.mjs';
import { runCapture } from '../binaries.mjs';

const root = process.env.SMOOTH_TEST_DATA_DIR || os.tmpdir();
fs.mkdirSync(root, { recursive: true });
const dataDir = fs.mkdtempSync(path.join(root, 'smooth-preview-'));
const projectDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const media = JSON.parse(fs.readFileSync(path.join(projectDir, 'src/data/media.json'), 'utf8'));
const services = createServices({ dataDir, settingsDefaults: { rpcEnabled: false, showPaused: false, playbackSource: 'preview' } });
const backend = await startServer({ services, port: 0, host: '127.0.0.1', production: false });
const result = { genuinePreviewDownloads: [], untrustedSourceRejected: false };
try {
  for (const id of ['show-me-how', 'the-less-i-know-the-better']) {
    const track = media.find(track => track.id === id);
    const queuedResponse = await fetch(`${backend.url}/api/downloads`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ track, format: id === 'show-me-how' ? 'm4a' : 'mp3', kind: 'preview' }) });
    if (!queuedResponse.ok) throw new Error(JSON.stringify(await queuedResponse.json()));
    const queued = await queuedResponse.json();
    let item;
    const deadline = Date.now() + 60000;
    while (Date.now() < deadline) {
      item = (await (await fetch(`${backend.url}/api/downloads`)).json()).find(download => download.id === queued.id);
      if (['completed', 'error', 'cancelled'].includes(item.status)) break;
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    if (item.status !== 'completed') throw new Error(item.error);
    const file = services.downloads.getFile(item.id).filename;
    const decoded = await runCapture('ffmpeg', ['-v', 'error', '-i', file, '-f', 'null', '-'], { timeout: 30000 });
    const range = await fetch(`${backend.url}${item.url}`, { headers: { Range: 'bytes=0-127' } });
    const bytes = (await range.arrayBuffer()).byteLength;
    result.genuinePreviewDownloads.push({ title: item.title, status: item.status, format: item.format, isPreview: item.isPreview, actualDuration: item.duration, bytes: fs.statSync(file).size, decodeExitCode: decoded.code, rangeStatus: range.status, rangeBytes: bytes, playableUrl: item.url });
  }
  const untrusted = await fetch(`${backend.url}/api/downloads`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ track: { ...media[0], previewUrl: 'http://127.0.0.1:22/private' }, format: 'mp3', kind: 'preview' }) });
  result.untrustedSourceRejected = untrusted.status === 400;
  result.appleHostAllowed = Boolean(trustedPreviewUrl('https://audio-ssl.itunes.apple.com/itunes-assets/AudioPreview/example.m4a'));
  result.arbitraryHostRejected = trustedPreviewUrl('https://audio-ssl.itunes.apple.com.evil.example/audio.m4a') === null;
  result.pathTraversalRejected = trustedPreviewUrl('/audio/../settings.json') === null;
  console.log(JSON.stringify(result, null, 2));
} finally { await backend.close(); }
