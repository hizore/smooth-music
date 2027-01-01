import { describe, expect, it } from 'vitest';
import { clamp, classNames, defaultSettings, formatTime, friendlyMessage, pluralSongs, pluralTracks, readStorage, resolveAudioSource, safeExternal, setDesktopStorage } from './utils';

describe('player formatting', () => {
  it('formats media time without NaN or negative values', () => {
    expect(formatTime(0)).toBe('0:00');
    expect(formatTime(104)).toBe('1:44');
    expect(formatTime(361.5)).toBe('6:01');
    expect(formatTime(-1)).toBe('0:00');
    expect(formatTime(NaN)).toBe('0:00');
  });
  it('uses correct Russian track and favorite forms', () => {
    expect(pluralTracks(1)).toBe('1 трек');
    expect(pluralTracks(2)).toBe('2 трека');
    expect(pluralTracks(8)).toBe('8 треков');
    expect(pluralTracks(11)).toBe('11 треков');
    expect(pluralTracks(21)).toBe('21 трек');
    expect(pluralSongs(4)).toBe('4 любимых трека');
  });
});

describe('safe application behavior', () => {
  it('hydrates saved native UI state independently of the renderer origin', () => {
    setDesktopStorage({ playlists: [{ id: 'p1', title: 'Saved', description: '', trackIds: [] }], volume: 0.4 });
    expect(readStorage<{ title: string }[]>('playlists', [])[0].title).toBe('Saved');
    expect(readStorage('volume', 0.68)).toBe(0.4);
  });
  it('only permits HTTP(S) external links', () => {
    expect(safeExternal('https://music.youtube.com')).toBe(true);
    expect(safeExternal('javascript:alert(1)')).toBe(false);
    expect(safeExternal('file:///secret')).toBe(false);
  });
  it('never displays technical English exceptions to the user', () => {
    expect(friendlyMessage('Error: spawn ENOENT C:\\private\\ffmpeg.exe', 'error')).not.toMatch(/ENOENT|private|Error:/);
    expect(friendlyMessage('Failed to fetch', 'error')).toContain('интернет');
    expect(friendlyMessage('YouTube player error 153', 'error')).toContain('YouTube');
    expect(friendlyMessage('Плейлист создан', 'success')).toBe('Плейлист создан');
  });
  it('uses honest preview settings and sensible player defaults', () => {
    expect(defaultSettings().playbackSource).toBe('preview');
    expect(defaultSettings().theme).toBe('dark');
    expect(resolveAudioSource({ id: 'a', title: 'Song', artist: 'Artist', album: '', cover: '', videoId: '', duration: 30, previewUrl: '/audio/demo.m4a', audioUrl: '/api/downloads/file/a', isPreview: true }, true)).toBe('/api/downloads/file/a');
    expect(clamp(1.2, 0, 1)).toBe(1);
    expect(classNames('track', false, undefined, 'active')).toBe('track active');
  });
});
