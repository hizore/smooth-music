import type { Playlist, Track } from '../types';
import { MOOD_TRACKS, TRACKS } from '../data/catalog';

function uniqueTracks(list: Track[]): Track[] {
  const seen = new Set<string>();
  const out: Track[] = [];
  for (const track of list) {
    if (!track || !track.id || !track.title || seen.has(track.id)) continue;
    seen.add(track.id);
    out.push(track);
  }
  return out;
}

// Round-robin by artist so mixes do not play ten songs of one artist back to back.
function diverseOrder(tracks: Track[], offset = 0): Track[] {
  const groups = new Map<string, Track[]>();
  for (const track of tracks) {
    const key = (track.artist || 'other').toLowerCase();
    const group = groups.get(key) || [];
    group.push(track);
    groups.set(key, group);
  }
  const queues = [...groups.values()];
  const out: Track[] = [];
  let round = 0;
  while (out.length < tracks.length && round < 500) {
    for (let i = 0; i < queues.length; i += 1) {
      const queue = queues[(i + offset) % queues.length];
      const item = queue.shift();
      if (item) out.push(item);
    }
    round += 1;
  }
  return out;
}

export function buildLocalMixes(knownTracks: Track[], likedIds: string[], historyIds: string[], playlists: Playlist[]): Playlist[] {
  const pool = uniqueTracks([...knownTracks, ...TRACKS]);
  const byId = new Map(pool.map(track => [track.id, track]));
  const fromIds = (ids: string[]) => ids.map(id => byId.get(id)).filter((track): track is Track => Boolean(track));

  const playlistIds = playlists.flatMap(playlist => playlist.trackIds);
  const personalPool = uniqueTracks([...fromIds(likedIds), ...fromIds(playlistIds), ...fromIds(historyIds)]);
  const basePersonal = personalPool.length >= 5 ? personalPool : uniqueTracks([...pool]);

  const artistCounts = new Map<string, number>();
  for (const track of basePersonal) artistCounts.set(track.artist, (artistCounts.get(track.artist) || 0) + 1);
  const topArtists = [...artistCounts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([artist]) => artist.toLowerCase());

  const calmSeeds = new Set(MOOD_TRACKS.chill.map(track => track.id));
  const energySeeds = new Set(MOOD_TRACKS.energy.map(track => track.id));
  const calmPool = pool.filter(track => calmSeeds.has(track.id) || /men i trust|tame impala|frank ocean|lana del rey|jungle|m83|sza|dream|indie/i.test(`${track.artist} ${track.album} ${track.title}`));
  const energyPool = pool.filter(track => energySeeds.has(track.id) || /daft punk|the weeknd|justice|electro|dance|club|synth|phonk|rave|energy/i.test(`${track.artist} ${track.album} ${track.title}`));

  const pickPool = (items: Track[], minimum: number, fallbackOffset: number) => {
    const diverse = diverseOrder(items);
    return (diverse.length >= minimum ? diverse : diverseOrder(pool, fallbackOffset)).slice(0, 26);
  };

  const specs: Array<{ id: string; title: string; description: string; color: string; icon: Playlist['icon']; tracks: Track[] }> = [
    {
      id: 'mix-your-tracks', title: 'Микс ваших треков',
      description: 'Ваша избранная и коллекция в новом порядке — без повторов подряд одного исполнителя.',
      color: '#b5a3dc', icon: 'wave',
      tracks: pickPool(basePersonal, 4, 0),
    },
    {
      id: 'mix-soft-wave', title: 'Мягкая волна',
      description: 'Плавные инди, дрим-поп и тёплые синтезаторы — собраны из треков внутри плеера.',
      color: '#7cc2f7', icon: 'moon',
      tracks: pickPool(calmPool.length >= 4 ? calmPool : pool, 4, 3),
    },
    {
      id: 'mix-night-drive', title: 'Ночной драйв',
      description: 'Ритмичная электроника и энергичные треки для дороги и скорости.',
      color: '#f28371', icon: 'car',
      tracks: pickPool(energyPool.length >= 4 ? energyPool : pool, 4, 7),
    },
    {
      id: 'mix-top-artists', title: 'Вокруг любимых исполнителей',
      description: topArtists.length ? `Исполнители, которые чаще всего в вашей коллекции: ${topArtists.slice(0, 3).map(name => name[0].toUpperCase() + name.slice(1)).join(', ')}.` : 'Случайный поворот вокруг знакомых исполнителей и близких треков.',
      color: '#6fdcc0', icon: 'sparkles',
      tracks: pickPool(pool.filter(track => topArtists.includes(track.artist.toLowerCase())), 4, 11),
    },
  ];

  return specs.map(spec => ({
    id: spec.id,
    title: spec.title,
    description: spec.description,
    cover: spec.tracks[0]?.cover,
    trackIds: spec.tracks.map(track => track.id),
    color: spec.color,
    icon: spec.icon,
    isCustom: false,
    source: 'mix',
  }));
}
