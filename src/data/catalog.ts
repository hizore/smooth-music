import type { Album, Playlist, Track } from '../types';
import media from './media.json';

export const TRACKS = media as Track[];

export function findTrack(title: string): Track | undefined {
  const query = title.toLocaleLowerCase();
  return TRACKS.find(track => track.title.toLocaleLowerCase() === query)
    || TRACKS.find(track => track.title.toLocaleLowerCase().includes(query));
}

function ids(titles: string[]): string[] {
  return titles.map(findTrack).filter((track): track is Track => Boolean(track)).map(track => track.id);
}

export const CURRENT_TRACK = findTrack('The Less I Know The Better') || TRACKS[0];

export function tracksByIds(trackIds: string[], extra: Track[] = []): Track[] {
  return trackIds.map(id => extra.find(track => track.id === id) || TRACKS.find(track => track.id === id)).filter((track): track is Track => Boolean(track));
}

export const ALBUMS: Album[] = [
  {
    id: 'after-hours', title: 'After Hours', artist: 'The Weeknd',
    cover: findTrack('After Hours')?.cover || '/covers/after-hours.jpg',
    trackIds: ids(['After Hours']), color: '#e57885', description: 'Ночь, город и немного меланхолии.', kind: 'album',
  },
  {
    id: 'am', title: 'AM', artist: 'Arctic Monkeys',
    cover: findTrack('Do I Wanna Know?')?.cover || '/covers/do-i-wanna-know.jpg',
    trackIds: ids(['Do I Wanna Know?']), color: '#d66462', description: 'Гитарный вечер с характером.', kind: 'album',
  },
  {
    id: 'blonde', title: 'Blonde', artist: 'Frank Ocean',
    cover: findTrack('Pink + White')?.cover || '/covers/pink-white.jpg',
    trackIds: ids(['Pink + White']), color: '#b8a487', description: 'Тихая искренность большого города.', kind: 'album',
  },
  {
    id: 'currents', title: 'Currents', artist: 'Tame Impala',
    cover: findTrack('The Less I Know The Better')?.cover || '/covers/less-i-know.jpg',
    trackIds: ids(['The Less I Know The Better', 'Let It Happen', 'New Person, Same Old Mistakes']),
    color: '#ab85db', description: 'Между прошлым и новым звучанием.', kind: 'album',
  },
  ...[
    ['m83', "Hurry Up, We're Dreaming", 'M83', 'Midnight City', '#c49fbd'],
    ['oncle-jazz', 'Oncle Jazz', 'Men I Trust', 'Show Me How', '#a7bdad'],
    ['untourable-album', 'Untourable Album', 'Men I Trust', 'Tree Among Shrubs', '#a7bdad'],
    ['the-slow-rush', 'The Slow Rush', 'Tame Impala', 'Borderline', '#c495bd'],
    ['volcano', 'Volcano', 'Jungle', 'Back On 74', '#d8b38c'],
    ['random-access-memories', 'Random Access Memories', 'Daft Punk', 'Instant Crush', '#d8b37a'],
    ['good-days', 'Good Days', 'SZA', 'Good Days', '#a7bbcf'],
    ['sos', 'SOS', 'SZA', 'Kill Bill', '#a5bbcf'],
    ['the-great-gatsby', 'The Great Gatsby', 'Lana Del Rey', 'Young and Beautiful', '#aaa78d'],
    ['ultraviolence', 'Ultraviolence', 'Lana Del Rey', 'West Coast', '#9e8e7c'],
    ['hit-me-hard-and-soft', 'HIT ME HARD AND SOFT', 'Billie Eilish', 'WILDFLOWER', '#709cab'],
    ['plastic-beach', 'Plastic Beach', 'Gorillaz', 'On Melancholy Hill', '#9fb6b3'],
  ].map(([id, title, artist, song, color]): Album => ({
    id, title, artist, cover: findTrack(song)?.cover || '', trackIds: ids([song]), color, kind: 'album',
  })),
];

export const INITIAL_PLAYLISTS: Playlist[] = [
  {
    id: 'midnight', title: 'После полуночи', description: 'Когда город засыпает, музыка просыпается.',
    trackIds: ids(['After Hours', 'The Less I Know The Better', 'Midnight City', 'Instant Crush', 'West Coast', 'Borderline']),
    color: '#ac95e6', icon: 'moon', isCustom: true,
  },
  {
    id: 'flow', title: 'В потоке', description: 'Ничего лишнего. Только вы и любимая музыка.',
    trackIds: ids(['Show Me How', 'Pink + White', 'Tree Among Shrubs', 'Back On 74', 'Good Days']),
    color: '#88bca7', icon: 'wave', isCustom: true,
  },
  {
    id: 'road', title: 'В дороге', description: 'Саундтрек к маршруту без спешки.',
    trackIds: ids(['Do I Wanna Know?', 'Midnight City', 'Instant Crush', 'Let It Happen', 'West Coast']),
    color: '#d7a984', icon: 'car', isCustom: true,
  },
  {
    id: 'little-discoveries', title: 'Маленькие открытия', description: 'Новые имена, которые хочется оставить.',
    trackIds: ids(['Show Me How', 'Back On 74', 'Good Days', 'WILDFLOWER', 'On Melancholy Hill']),
    color: '#d6a0bc', icon: 'sparkles', isCustom: true,
  },
];

export const FEATURED_PLAYLIST: Playlist = {
  id: 'your-rhythm', title: 'Вечерний микс', description: 'Инди, дрим-поп и электроника для спокойного вечера. The Weeknd, Tame Impala, M83 и музыка, которая остаётся с вами.',
  trackIds: ids(['After Hours', 'The Less I Know The Better', 'Show Me How', 'Midnight City', 'Pink + White', 'Instant Crush']),
  color: '#a18bd8', icon: 'wave', isCustom: false,
};

export const INITIAL_QUEUE = tracksByIds(ids([
  'The Less I Know The Better', 'After Hours', 'Do I Wanna Know?', 'Pink + White',
  'Midnight City', 'Show Me How', 'Back On 74', 'Instant Crush',
]));
export const INITIAL_HISTORY = ids(['After Hours', 'Do I Wanna Know?', 'Pink + White', 'The Less I Know The Better', 'Midnight City', 'Show Me How']);
export const INITIAL_LIKED = ids(['The Less I Know The Better', 'Pink + White', 'Midnight City', 'Show Me How']);
export const CONTINUE_ALBUMS = ['after-hours', 'am', 'blonde', 'currents'].map(id => ALBUMS.find(album => album.id === id)!).filter(Boolean);
export const DISCOVERY_TRACKS = tracksByIds(ids(['Show Me How', 'Back On 74', 'Instant Crush', 'Good Days']));

export type Mood = 'all' | 'chill' | 'focus' | 'energy' | 'night';
export const MOODS: { id: Mood; label: string; emoji: string; color: string }[] = [
  { id: 'all', label: 'Для вас', emoji: '✦', color: '#b4a2ef' },
  { id: 'chill', label: 'Расслабиться', emoji: '☾', color: '#bda8e3' },
  { id: 'focus', label: 'В потоке', emoji: '⌁', color: '#9bc7b2' },
  { id: 'energy', label: 'Поймать ритм', emoji: '↗', color: '#e0a4b5' },
  { id: 'night', label: 'После заката', emoji: '◒', color: '#dab790' },
];

export const MOOD_TRACKS: Record<Mood, Track[]> = {
  all: DISCOVERY_TRACKS,
  chill: tracksByIds(ids(['Show Me How', 'Tree Among Shrubs', 'Pink + White', 'Good Days', 'WILDFLOWER'])),
  focus: tracksByIds(ids(['Let It Happen', 'Instant Crush', 'Borderline', 'On Melancholy Hill'])),
  energy: tracksByIds(ids(['Midnight City', 'Do I Wanna Know?', 'Back On 74', 'Kill Bill'])),
  night: tracksByIds(ids(['After Hours', 'The Less I Know The Better', 'West Coast', 'Young and Beautiful'])),
};

export function getAlbumForTrack(track: Track): Album | undefined {
  return ALBUMS.find(album => album.title.toLocaleLowerCase() === track.album.toLocaleLowerCase());
}
