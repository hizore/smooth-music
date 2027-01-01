import { useMemo, useRef, useState } from 'react';
import { ArrowRight, Disc3, FileAudio, Headphones, Moon, Play, Search, Sparkles, Waves, X } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { ALBUMS, MOOD_TRACKS } from '../data/catalog';
import { AlbumCard, Button, CoverImage, SectionHeader, Spinner } from './common';
import { TrackList } from './TrackList';
import { PlaylistCard } from './Library';
import type { Playlist } from '../types';
import { WordText } from './AnimatedText';

const normalize = (value: string) => value.toLocaleLowerCase().replace(/ё/g, 'е');

function RemoteSearchCard({ item, kind, openExternal }: { item: Playlist; kind: 'album' | 'playlist'; openExternal: (url: string) => Promise<void> }) {
  const url = kind === 'album'
    ? `https://music.youtube.com/browse/${encodeURIComponent(item.id)}`
    : `https://music.youtube.com/playlist?list=${encodeURIComponent(item.id)}`;
  return <article className="search-remote-card">
    <button type="button" className="search-remote-art" onClick={() => void openExternal(url)} aria-label={`Открыть в YouTube Music: ${item.title}`}>
      <CoverImage src={item.cover} alt="" />
      <span>{kind === 'album' ? 'Альбом' : 'Плейлист'}</span>
    </button>
    <button type="button" className="search-remote-title" onClick={() => void openExternal(url)}>{item.title}</button>
    <p>{item.description || 'YouTube Music'}</p>
  </article>;
}

export function SearchPage() {
  const { searchQuery, setSearchQuery, submitSearch, searchResults, searchPlaylists, searchLoading, searchOnline, knownTracks, playlists, player, openExternal, localTracks: importedTracks, importLocalFiles } = useApp();
  const fileInput = useRef<HTMLInputElement>(null);
  const [filter, setFilter] = useState('all');
  const query = normalize(searchQuery.trim());
  const localTracks = useMemo(() => query ? knownTracks.filter(track => normalize(`${track.title} ${track.artist} ${track.album}`).includes(query)) : [], [query, knownTracks]);
  const tracks = [...localTracks, ...searchResults.filter(track => !localTracks.some(local => local.id === track.id))];
  const albums = query ? ALBUMS.filter(album => normalize(`${album.title} ${album.artist}`).includes(query)) : [];
  const onlineAlbums = query ? searchPlaylists.filter(item => item.kind === 'album' && normalize(`${item.title} ${item.description}`).includes(query)) : [];
  const onlinePlaylists = query ? searchPlaylists.filter(item => item.kind !== 'album' && normalize(`${item.title} ${item.description}`).includes(query)) : [];
  const matchingPlaylists = query ? playlists.filter(playlist => normalize(`${playlist.title} ${playlist.description}`).includes(query)) : [];
  const topTrack = tracks[0];
  const blank = query.length < 2;

  return <div className="search-page page-enter">
    <div className="search-page-heading"><div><p className="eyebrow"><WordText text="МУЗЫКА НАХОДИТ ВАС" step={22} /></p><h1>{blank ? <><WordText text="Поиск музыки" /><span className="heading-period">.</span></> : <WordText text={`Для вас: «${searchQuery.trim()}»`} step={36} />}</h1><p><WordText text={blank ? 'Название трека, имя исполнителя или плейлиста.' : 'Результаты из каталога YouTube Music.'} step={22} /></p></div><div className="search-local-import"><input ref={fileInput} type="file" accept="audio/*,.flac,.ogg,.oga,.opus,.wav,.aiff,.aif,.wma,.m4a,.mp3,.aac,.ape,.alac,.wv,.mka,.ac3" multiple hidden onChange={event => { if (event.target.files?.length) void importLocalFiles(event.target.files); event.currentTarget.value = ''; }} /><Button variant="secondary" onClick={() => fileInput.current?.click()}><FileAudio size={16} />Добавить файлы</Button></div></div>
    <form className="large-search-field" onSubmit={event => event.preventDefault()}><Search size={23} /><input value={searchQuery} onChange={event => setSearchQuery(event.target.value)} placeholder="Название трека или имя исполнителя" aria-label="Поиск в музыкальном каталоге" autoComplete="off" />{searchLoading ? <Spinner size={19} /> : searchQuery ? <button type="button" aria-label="Очистить поиск" onClick={() => setSearchQuery('')}><X size={18} /></button> : <kbd>↵</kbd>}</form>
    {blank ? <>
      <div className="popular-search-queries"><span>Попробуйте</span>{['Tame Impala', 'Frank Ocean', 'SZA', 'M83', 'Arctic Monkeys'].map(text => <button type="button" key={text} onClick={() => submitSearch(text)}>{text}<ArrowRight size={12} /></button>)}</div>
      <section className="browse-section"><SectionHeader title="Под ваше настроение" subtitle="Иногда достаточно знать, что вы чувствуете" /><div className="browse-moods">
        <button type="button" className="browse-mood mood-evening" onClick={() => submitSearch('Frank Ocean')}><Moon size={35} strokeWidth={1.4} /><div><h3>Тихий вечер</h3><p>Выдохнуть и замедлиться</p></div><ArrowRight size={19} /><span className="browse-orbit" /></button>
        <button type="button" className="browse-mood mood-indie" onClick={() => submitSearch('Men I Trust')}><Waves size={35} strokeWidth={1.4} /><div><h3>На новой волне</h3><p>Инди и маленькие открытия</p></div><ArrowRight size={19} /><span className="browse-orbit" /></button>
        <button type="button" className="browse-mood mood-classic" onClick={() => submitSearch('Tame Impala')}><Disc3 size={35} strokeWidth={1.4} /><div><h3>Знакомое любимое</h3><p>То, что всегда с вами</p></div><ArrowRight size={19} /><span className="browse-orbit" /></button>
        <button type="button" className="browse-mood mood-energy" onClick={() => submitSearch('Daft Punk')}><Headphones size={35} strokeWidth={1.4} /><div><h3>Поймать ритм</h3><p>Чуть больше энергии</p></div><ArrowRight size={19} /><span className="browse-orbit" /></button>
      </div></section>
      {importedTracks.length > 0 && <section className="search-starts"><SectionHeader title="Ваши локальные файлы" subtitle="Добавлены только для текущего запуска приложения" /><TrackList tracks={importedTracks} showAlbum={false} numbered={false} /></section>}
      <section className="search-starts"><SectionHeader title="С чего-нибудь красивого" /><TrackList tracks={MOOD_TRACKS.chill.slice(0, 4)} showAlbum={false} numbered={false} /></section>
    </> : <>
       <div className="search-result-toolbar"><div className="result-tabs">{[['all', 'Всё'], ['tracks', `Треки · ${tracks.length}`], ['albums', `Альбомы · ${onlineAlbums.length + albums.length}`], ['playlists', `Плейлисты · ${onlinePlaylists.length + matchingPlaylists.length}`]].map(([id, label]) => <button type="button" key={id} className={filter === id ? 'is-active' : ''} onClick={() => setFilter(id)}>{label}</button>)}</div><span className="search-source">{searchLoading ? <><Spinner size={12} />Ищем в каталоге</> : <><span className="status-dot" />YouTube Music</>}</span></div>
      {!searchOnline && <div className="catalog-notice"><Sparkles size={16} /><span>Онлайн-каталог пока недоступен. Вот музыка из вашей коллекции.</span></div>}
       {filter === 'all' && tracks.length > 0 && <><div className="search-top-results"><section className="top-result-card"><span className="top-result-label">ЛУЧШЕЕ СОВПАДЕНИЕ</span><CoverImage src={topTrack.cover} alt={topTrack.title} color={topTrack.accent} /><h2>{topTrack.title}</h2><p>{topTrack.artist}<span>·</span>Трек</p><button type="button" className="top-result-play" aria-label={`Слушать ${topTrack.title}`} onClick={() => player.playCollection(tracks)}><Play size={20} fill="currentColor" /></button></section><section className="search-top-tracks"><SectionHeader title={`Треки · ${tracks.length}`} /><TrackList tracks={tracks.slice(0, 4)} showAlbum={false} numbered={false} /></section></div><section className="more-search-results"><SectionHeader title="Все трековые результаты" /><TrackList tracks={tracks.slice(4)} showAlbum /></section></>}
       {filter === 'all' && onlineAlbums.length > 0 && <section className="search-entity-section"><SectionHeader title="Альбомы YouTube Music" /><div className="search-entity-grid">{onlineAlbums.map(album => <RemoteSearchCard key={album.id} item={album} kind="album" openExternal={openExternal} />)}</div></section>}
       {filter === 'all' && onlinePlaylists.length > 0 && <section className="search-entity-section"><SectionHeader title="Плейлисты YouTube Music" /><div className="search-entity-grid">{onlinePlaylists.map(playlist => <RemoteSearchCard key={playlist.id} item={playlist} kind="playlist" openExternal={openExternal} />)}</div></section>}
      {filter === 'tracks' && <TrackList tracks={tracks} showHeader emptyTitle="Пока ничего не нашли" emptyDescription="Попробуйте другое имя исполнителя или название трека." />}
       {filter === 'albums' && (albums.length || onlineAlbums.length ? <><div className="search-local-albums"><SectionHeader title="Альбомы из YouTube Music" /><div className="album-grid">{onlineAlbums.map(album => <RemoteSearchCard key={album.id} item={album} kind="album" openExternal={openExternal} />)}{albums.map(album => <AlbumCard key={album.id} album={album} />)}</div></div></> : <div className="empty-state collection-empty"><span className="empty-icon"><Disc3 size={30} /></span><h3>Альбомы не найдены</h3><p>Попробуйте другое название или посмотрите результаты в YouTube Music.</p><Button onClick={() => void openExternal(`https://music.youtube.com/search?q=${encodeURIComponent(searchQuery)}`)}>Открыть поиск в YouTube Music <ArrowRight size={15} /></Button></div>)}
       {filter === 'playlists' && (matchingPlaylists.length || onlinePlaylists.length ? <><div className="playlist-grid">{onlinePlaylists.map(playlist => <RemoteSearchCard key={playlist.id} item={playlist} kind="playlist" openExternal={openExternal} />)}{matchingPlaylists.map(playlist => <PlaylistCard key={playlist.id} playlist={playlist} />)}</div></> : <div className="empty-state collection-empty"><span className="empty-icon"><Sparkles size={30} /></span><h3>Плейлисты не найдены</h3><p>Попробуйте поискать по названиям в YouTube Music.</p></div>)}
       {filter === 'all' && !tracks.length && !onlineAlbums.length && !onlinePlaylists.length && !searchLoading && <div className="empty-state collection-empty"><span className="empty-icon"><Search size={31} /></span><h3>Эта музыка ещё не нашлась.</h3><p>Попробуйте написать название немного иначе.<br />Больше результатов доступно в YouTube Music.</p><Button onClick={() => void openExternal(`https://music.youtube.com/search?q=${encodeURIComponent(searchQuery)}`)}>Продолжить в YouTube Music <ArrowRight size={15} /></Button></div>}
    </>}
    <div className="search-page-footer"><Waves size={14} /><span>Ищите. Слушайте. Чувствуйте.</span><button type="button" onClick={() => void openExternal('https://music.youtube.com')}>YouTube Music <ArrowRight size={12} /></button></div>
  </div>;
}
