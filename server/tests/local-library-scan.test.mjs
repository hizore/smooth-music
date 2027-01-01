import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Downloader, audioMimeForFile, parseAudioFilename, SCANNABLE_AUDIO_EXTS, CHROMIUM_DIRECT_FORMATS } from '../downloader.mjs';
import { createServices, startServer } from '../index.mjs';
import { findFfmpeg, runCapture } from '../binaries.mjs';

const waitFor = async (predicate, timeoutMs = 10000, interval = 150) => {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const value = await predicate();
    if (value) return value;
    await new Promise(resolve => setTimeout(resolve, interval));
  }
  throw new Error('Condition was not met before timeout');
};

describe('Bound download folder auto-discovery', () => {
  it('parses filenames cleanly and recognizes audio formats with proper MIME types', () => {
    expect(parseAudioFilename('Artist Name - Song Title.mp3')).toEqual({ title: 'Song Title', artist: 'Artist Name' });
    expect(parseAudioFilename('01. Just A Track.flac')).toEqual({ title: 'Just A Track', artist: '' });
    expect(parseAudioFilename('02 - Cool Artist — Название песни.opus').title).toBe('Название песни');
    expect(audioMimeForFile('a.wma')).toBe('audio/x-ms-wma');
    expect(audioMimeForFile('a.m4b')).toBe('audio/mp4');
    expect(audioMimeForFile('a.aiff')).toBe('audio/aiff');
    for (const ext of ['.mp3', '.flac', '.ogg', '.opus', '.wav', '.m4a', '.wma', '.ape', '.aiff', '.ac3']) expect(SCANNABLE_AUDIO_EXTS.has(ext)).toBe(true);
    expect(CHROMIUM_DIRECT_FORMATS.has('flac')).toBe(true);
    expect(CHROMIUM_DIRECT_FORMATS.has('wma')).toBe(false);
  });

  it('scans bound download directory (root + subfolders), deduplicates client downloads and streams over HTTP', async () => {
    const ffmpeg = await findFfmpeg(os.tmpdir());
    if (!ffmpeg) return;
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'smooth-lib-data-'));
    const downloadDir = path.join(dataDir, 'client-downloads');
    fs.mkdirSync(path.join(downloadDir, 'TelegramExport'), { recursive: true });

    // 1. Real MP3 from "outside" with ID3 tags and an embedded JPEG cover image
    const coverMp3 = path.join(downloadDir, 'random-file-name.mp3');
    const madeMp3 = await runCapture(ffmpeg, [
      '-y', '-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=2', '-f', 'lavfi', '-i', 'color=c=purple:s=64x64',
      '-map', '0:a:0', '-map', '1:v:0', '-c:a', 'libmp3lame', '-c:v', 'mjpeg', '-disposition:v:0', 'attached_pic', '-id3v2_version', '3',
      '-metadata', 'title=Tag Title From Telegram', '-metadata', 'artist=Tag Artist', '-metadata', 'album=Tag Album', '-shortest', coverMp3,
    ], { timeout: 30_000 });
    expect(madeMp3.code).toBe(0);

    // 2. Nested subfolder FLAC without tags (should parse Artist - Title from filename)
    const nestedFlac = path.join(downloadDir, 'TelegramExport', 'Sub Artist - Sub Song.flac');
    expect((await runCapture(ffmpeg, ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=550:duration=2', '-c:a', 'flac', nestedFlac], { timeout: 30_000 })).code).toBe(0);

    // 3. Client-downloaded file (must not be duplicated as discovered)
    const clientFile = path.join(downloadDir, 'client-owned.mp3');
    fs.writeFileSync(clientFile, Buffer.alloc(4000, 1));

    // 4. Non-audio & partial files to ignore
    fs.writeFileSync(path.join(downloadDir, 'archive.zip'), 'zip');
    fs.writeFileSync(path.join(downloadDir, 'unfinished.mp3.crdownload'), 'part');
    fs.writeFileSync(path.join(downloadDir, '.hidden.mp3'), 'hidden');

    const services = createServices({
      dataDir, desktop: true, downloadDirectory: downloadDir,
      settingsDefaults: { downloadDirectory: downloadDir, playbackSource: 'preview', showPaused: false },
    });
    // Simulate a completed client download entry pointing at clientFile
    const clientItem = {
      id: '11111111-1111-4111-8111-111111111111', trackId: 'clientTrack1', title: 'Client Downloaded', artist: 'Client Artist',
      cover: '', progress: 100, status: 'completed', createdAt: Date.now(), format: 'mp3', filePath: clientFile, duration: 120, sourceVideoId: 'abcdefghijk', sourceKind: 'full', isPreview: false,
    };
    services.downloads.items.set(clientItem.id, clientItem);

    const server = await startServer({ services, port: 0 });
    try {
      const list = await services.downloads.scanDownloadDirectory({ waitForMetadata: true });
      const completed = list.filter(i => i.status === 'completed');
      // client-owned (1) + tag mp3 (1) + subfolder flac (1) = 3
      expect(completed).toHaveLength(3);

      const owned = completed.filter(i => i.filePath === clientFile);
      expect(owned).toHaveLength(1);
      expect(owned[0].discovered).toBeFalsy();
      expect(owned[0].title).toBe('Client Downloaded');

      const tagItem = completed.find(i => i.filePath === coverMp3);
      expect(tagItem).toBeTruthy();
      expect(tagItem.discovered).toBe(true);
      expect(tagItem.title).toBe('Tag Title From Telegram');
      expect(tagItem.artist).toBe('Tag Artist');
      expect(tagItem.album).toBe('Tag Album');
      expect(tagItem.duration).toBeGreaterThan(1.5);
      expect(tagItem.cover).toContain(`/api/downloads/${tagItem.id}/cover`);

      const subItem = completed.find(i => i.filePath === nestedFlac);
      expect(subItem).toBeTruthy();
      expect(subItem.title).toBe('Sub Song');
      expect(subItem.artist).toBe('Sub Artist');

      // HTTP audio streaming with Range + MIME
      const audioRes = await fetch(`${server.url}${tagItem.url}`, { headers: { Range: 'bytes=0-99' } });
      expect(audioRes.status).toBe(206);
      expect(audioRes.headers.get('content-type')).toContain('audio/mpeg');
      expect((await audioRes.arrayBuffer()).byteLength).toBe(100);

      const flacRes = await fetch(`${server.url}${subItem.url}`, { headers: { Range: 'bytes=0-63' } });
      expect(flacRes.status).toBe(206);
      expect(flacRes.headers.get('content-type')).toContain('audio/flac');

      // Embedded cover served over HTTP as JPEG and cached on disk
      const coverRes = await fetch(`${server.url}/api/downloads/${tagItem.id}/cover`);
      expect(coverRes.status).toBe(200);
      expect(coverRes.headers.get('content-type')).toContain('image/jpeg');
      const coverBytes = Buffer.from(await coverRes.arrayBuffer());
      expect(coverBytes.length).toBeGreaterThan(100);
      expect(coverBytes[0]).toBe(0xff); expect(coverBytes[1]).toBe(0xd8); // JPEG SOI marker

      // Discovered items must NOT be persisted into downloads.json
      await services.downloads.persist();
      const persisted = JSON.parse(fs.readFileSync(path.join(dataDir, 'downloads.json'), 'utf8'));
      expect(persisted.downloads.every(i => !i.discovered)).toBe(true);
      expect(persisted.downloads.some(i => i.title === 'Client Downloaded')).toBe(true);
    } finally {
      await server.close();
      fs.rmSync(dataDir, { recursive: true, force: true });
    }
  }, 60_000);

  it('watches folder live (fs.watch + poll), auto-removes deleted files, converts WMA and rebinds on folder change', async () => {
    const ffmpeg = await findFfmpeg(os.tmpdir());
    if (!ffmpeg) return;
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'smooth-watch-data-'));
    const downloadDir = path.join(dataDir, 'downloads-a');
    const secondDir = path.join(dataDir, 'downloads-b');
    fs.mkdirSync(downloadDir, { recursive: true });

    // Pre-create WMA file in watched folder
    const wmaFile = path.join(downloadDir, 'Old Format WMA.wma');
    expect((await runCapture(ffmpeg, ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=660:duration=2', '-c:a', 'wmav2', wmaFile], { timeout: 30_000 })).code).toBe(0);

    const server = await startServer({
      dataDir, port: 0, desktop: true,
      settingsDefaults: { downloadDirectory: downloadDir, playbackSource: 'preview', showPaused: false },
    });
    try {
      const initialList = await server.services.downloads.scanDownloadDirectory({ waitForMetadata: true });
      const wmaItem = initialList.find(i => i.filePath === wmaFile && i.discovered);
      expect(wmaItem).toBeTruthy();

      // Convert WMA by item id via HTTP -> returns absolute M4A URL with Range support and cache
      const convRes = await fetch(`${server.url}/api/local-audio/convert-item`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: wmaItem.id }) });
      expect(convRes.status).toBe(200);
      const converted = await convRes.json();
      expect(converted.url).toMatch(new RegExp(`^${server.url.replace(/[.:]/g, '\\$&')}/api/local-audio/file/`));
      expect(converted.duration).toBeGreaterThan(1.5);
      const rangeRes = await fetch(converted.url, { headers: { Range: 'bytes=0-49' } });
      expect(rangeRes.status).toBe(206);
      expect((await rangeRes.arrayBuffer()).byteLength).toBe(50);
      const convAgain = await (await fetch(`${server.url}/api/local-audio/convert-item`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: wmaItem.id }) })).json();
      expect(convAgain.url).toBe(converted.url); // cached conversion reused

      // Drop a brand-new file AFTER startup -> fs.watch should auto-detect WITHOUT manual scan
      const dropped = path.join(downloadDir, 'Drop Artist - Dropped Live.mp3');
      expect((await runCapture(ffmpeg, ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=880:duration=2', '-c:a', 'libmp3lame', dropped], { timeout: 30_000 })).code).toBe(0);
      const seenLive = await waitFor(() => server.services.downloads.list().find(i => i.filePath === dropped && i.discovered), 10_000);
      expect(seenLive.title).toBe('Dropped Live');

      // Delete it -> auto-removed from list via watch/scan without manual trigger
      fs.rmSync(dropped, { force: true });
      await waitFor(() => !server.services.downloads.list().some(i => i.filePath === dropped), 10_000);

      // Rebind to a different download folder -> follows new folder immediately
      fs.mkdirSync(secondDir, { recursive: true });
      const secondFile = path.join(secondDir, 'Second Dir Track.mp3');
      fs.copyFileSync(wmaFile, secondFile); // content is wma in .mp3 extension? No — make real mp3 instead
      fs.rmSync(secondFile);
      expect((await runCapture(ffmpeg, ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=990:duration=2', '-c:a', 'libmp3lame', secondFile], { timeout: 30_000 })).code).toBe(0);

      await server.services.downloads.setDownloadDirectory(secondDir);
      await server.services.downloads.scanDownloadDirectory({ waitForMetadata: true });
      const reboundList = server.services.downloads.list();
      expect(reboundList.some(i => i.filePath === secondFile && i.discovered)).toBe(true);
      expect(reboundList.some(i => i.filePath === wmaFile)).toBe(false); // old folder's discovered items cleared
    } finally {
      await server.close();
      fs.rmSync(dataDir, { recursive: true, force: true });
    }
  }, 90_000);

  it('does not start watchers on plain Downloader instances unless startFolderWatch is called', () => {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'smooth-plain-dl-'));
    const dl = new Downloader({ dataDir });
    expect(dl.folderWatchStarted).toBe(false);
    expect(dl.watcher).toBe(null);
    return dl.destroy().finally(() => fs.rmSync(dataDir, { recursive: true, force: true }));
  });
});
