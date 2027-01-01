import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fetchWaveBatch, fetchPublicPlaylist } from '../youtube.mjs';
import { audioMimeForFile, ALLOWED_AUDIO_EXTS } from '../downloader.mjs';
import { findFfmpeg, runCapture } from '../binaries.mjs';
import { LocalAudioConverter } from '../local-audio.mjs';
import { normalizeSettings } from '../settings.mjs';

const testConfig = { apiKey: 'test-key', clientVersion: '1.20260101.00.00', gl: 'US' };
const panelTrack = (videoId, title, artist) => ({
  playlistPanelVideoRenderer: {
    videoId, title: { simpleText: title }, shortBylineText: { runs: [{ text: artist }] },
    lengthText: { simpleText: '3:20' }, thumbnail: { thumbnails: [{ url: `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg` }] },
  },
});
const jsonResponse = value => new Response(JSON.stringify(value), { status: 200, headers: { 'Content-Type': 'application/json' } });

describe('Wave and YTM radio mixes', () => {
  it('fetches radio tracks from playlistPanelVideoRenderer and chains continuations without repeats', async () => {
    const bodies = [];
    const fetchImpl = async (_url, init) => {
      const body = JSON.parse(init.body);
      bodies.push(body);
      if (!body.continuation) {
        return jsonResponse({
          contents: { playlistPanelRenderer: { contents: [
            panelTrack('AAAAAAAAAAA', 'Seed track', 'Artist X'),
            panelTrack('BBBBBBBBBBB', 'Similar one', 'Artist Y'),
            panelTrack('CCCCCCCCCCC', 'Similar two', 'Artist Z'),
            panelTrack('DDDDDDDDD11', 'Similar three', 'Artist W'),
            panelTrack('EEEEEEEEEEE', 'Similar four', 'Artist V'),
            panelTrack('FFFFFFFFFFF', 'Similar five', 'Artist U'),
          ], continuations: [{ nextRadioContinuationData: { continuation: 'radio-page-2-token' } }] } },
          musicQueueHeaderRenderer: { title: { simpleText: 'Радио от Artist X' } },
        });
      }
      return jsonResponse({ continuationContents: { playlistPanelContinuation: { contents: [
        panelTrack('BBBBBBBBBBB', 'Similar one repeated', 'Artist Y'),
        panelTrack('GGGGGGGGGGG', 'Continuation new track', 'Artist Q'),
        panelTrack('HHHHHHHHHHH', 'Another continuation track', 'Artist R'),
        panelTrack('IIIIIIIIIII', 'More radio', 'Artist S'),
        panelTrack('JJJJJJJJJJJ', 'More radio 2', 'Artist T'),
        panelTrack('KKKKKKKKKKK', 'More radio 3', 'Artist K'),
      ] } } });
    };

    const first = await fetchWaveBatch({ videoId: 'AAAAAAAAAAA', title: 'Seed track', artist: 'Artist X' }, { fetchImpl, configProvider: async () => testConfig });
    expect(first.source).toBe('radio');
    expect(first.tracks.some(track => track.videoId === 'AAAAAAAAAAA')).toBe(false);
    expect(first.tracks.length).toBeGreaterThanOrEqual(5);
    expect(first.continuation).toBe('radio-page-2-token');
    expect(bodies[0]).toMatchObject({ playlistId: 'RDAMVMOZRYzH0Q0pU'.replace('OZRYzH0Q0pU', 'AAAAAAAAAAA') });

    const excludeIds = first.tracks.map(track => track.videoId);
    const second = await fetchWaveBatch({ videoId: 'AAAAAAAAAAA', continuation: first.continuation, excludeIds }, { fetchImpl, configProvider: async () => testConfig });
    expect(bodies[1]).toHaveProperty('continuation', 'radio-page-2-token');
    expect(second.tracks.some(track => track.videoId === 'BBBBBBBBBBB')).toBe(false);
    expect(second.tracks.some(track => track.videoId === 'GGGGGGGGGGG')).toBe(true);
  });

  it('loads YTM radio/mix IDs (RD…) through fetchPublicPlaylist with playlist metadata', async () => {
    const fetchImpl = async () => jsonResponse({
      contents: { playlistPanelRenderer: { contents: [
        panelTrack('AAAAAAAAAAA', 'Mix song 1', 'Artist A'),
        panelTrack('BBBBBBBBBBB', 'Mix song 2', 'Artist B'),
      ] } },
      musicQueueHeaderRenderer: { title: { simpleText: 'Супермикс' } },
    });
    const result = await fetchPublicPlaylist('RDCLAK5uy_mixtest', { fetchImpl, configProvider: async () => testConfig });
    expect(result.tracks.length).toBe(2);
    expect(result.playlist).toBeTruthy();
    expect(result.playlist.trackIds).toEqual(['AAAAAAAAAAA', 'BBBBBBBBBBB']);
  });
});

describe('Automatic audio formats and local conversion', () => {
  it('serves accurate MIME types for native audio containers and keeps format auto by default', () => {
    expect(audioMimeForFile('track.opus')).toBe('audio/ogg');
    expect(audioMimeForFile('track.ogg')).toBe('audio/ogg');
    expect(audioMimeForFile('track.flac')).toBe('audio/flac');
    expect(audioMimeForFile('track.wav')).toBe('audio/wav');
    expect(audioMimeForFile('track.m4a')).toBe('audio/mp4');
    expect(audioMimeForFile('track.mp3')).toBe('audio/mpeg');
    for (const ext of ['.opus', '.ogg', '.flac', '.wav', '.m4a']) expect(ALLOWED_AUDIO_EXTS.has(ext)).toBe(true);
    expect(normalizeSettings({}).downloadFormat).toBe('auto');
    expect(normalizeSettings({ downloadFormat: 'auto' }).downloadFormat).toBe('auto');
  });

  it('converts WMA audio that Chromium cannot decode into playable M4A via FFmpeg', async () => {
    const ffmpeg = await findFfmpeg(os.tmpdir());
    if (!ffmpeg) return; // Environment without ffmpeg is covered by normal runtime lookup.
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'smooth-local-audio-test-'));
    const wmaPath = path.join(dir, 'sample.wma');
    try {
      const created = await runCapture(ffmpeg, ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=2', '-c:a', 'wmav2', wmaPath], { timeout: 30_000 });
      expect(created.code).toBe(0);
      const converter = new LocalAudioConverter({ dataDir: dir });
      const result = await converter.convert(fs.readFileSync(wmaPath), 'sample.wma');
      expect(result.url).toMatch(/^\/api\/local-audio\/file\//);
      expect(result.duration).toBeGreaterThan(1.5);
      const stored = converter.getFile(result.id);
      expect(fs.statSync(stored.filePath).size).toBeGreaterThan(1000);
      await converter.close();
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }, 30_000);
});
