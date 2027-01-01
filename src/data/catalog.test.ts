import { describe, expect, it } from 'vitest';
import media from './media.json';
import { ALBUMS, CURRENT_TRACK, FEATURED_PLAYLIST, INITIAL_PLAYLISTS, TRACKS, findTrack, tracksByIds } from './catalog';

describe('curated music catalog', () => {
  it('has real, local covers and audible preview files for every demo track', () => {
    expect(TRACKS.length).toBe(18);
    for (const track of media) {
      expect(track.cover.startsWith('/covers/')).toBe(true);
      expect(track.previewUrl?.startsWith('/audio/')).toBe(true);
      expect(track.duration).toBeGreaterThan(60);
      expect(track.videoId).toMatch(/^[A-Za-z0-9_-]{11}$/);
    }
  });
  it('keeps every playlist reference resolvable', () => {
    for (const playlist of [...INITIAL_PLAYLISTS, FEATURED_PLAYLIST, ...ALBUMS]) {
      expect(playlist.trackIds.length).toBeGreaterThan(0);
      expect(tracksByIds(playlist.trackIds).length).toBe(playlist.trackIds.length);
    }
  });
  it('uses correct source album metadata', () => {
    expect(findTrack('Show Me How')?.album).toBe('Oncle Jazz');
    expect(findTrack('Borderline')?.album).toBe('The Slow Rush');
    expect(findTrack('Young and Beautiful')?.album).toBe('The Great Gatsby');
    expect(CURRENT_TRACK.title).toBe('The Less I Know The Better');
  });
});
