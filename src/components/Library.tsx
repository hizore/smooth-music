import { useEffect, useMemo, useState } from 'react';
import { ArrowLeft, ArrowRight, Check, Download, Heart, LibraryBig, ListMusic, Music2, Pencil, Play, Plus, Search, Shuffle, Trash2, Waves, X } from 'lucide-react';
import type { CSSProperties, ReactNode } from 'react';
import type { Playlist, Track } from '../types';
import { useApp, getCollection } from '../context/AppContext';
import { getRemotePlaylist } from '../lib/api';
import { ALBUMS } from '../data/catalog';
import { classNames, pluralTracks, trackDuration } from '../lib/utils';
import { AlbumCard, Button, CoverImage, IconButton, SectionHeader, Spinner } from './common';
import { TrackList } from './TrackList';
import { PlaylistIcon } from './Sidebar';
import { WordText } from './AnimatedText';
import { MixesSection } from './MixesSection';

export function PageHeading({ eyebrow, title, description, children }: { eyebrow?: string; title: string; description?: string; children?: ReactNode }) {
  return <div className="page-heading"><div>{eyebrow && <p className="eyebrow"><WordText text={eyebrow} step={18} /></p>}<h1><WordText text={title} step={40} /><span className="heading-period">.</span></h1>{description && <p className="page-description"><WordText text={description} step={22} /></p>}</div><div className="page-heading-actions">{children}</div></div>;
}

export function PlaylistCard({ playlist }: { playlist: Playlist }) {
  const { openCollection, player, knownTracks } = useApp();
  const tracks = playlist.trackIds.map(id => knownTracks.find(track => track.id === id)).filter((track): track is Track => Boolean(track));
  return <article className="playlist-card">
    <div className="playlist-artwork" style={{ '--playlist-color': playlist.color || '#a994db' } as CSSProperties}>
      <button type="button" className="playlist-artwork-link" onClick={() => openCollection(playlist.id)} aria-label={`Открыть ${playlist.title}`}><span className="playlist-disc-outline" /><span className="playlist-disc-inner" /><span className="playlist-artwork-icon"><PlaylistIcon playlist={playlist} size={40} /></span><span className="playlist-artwork-bars"><i /><i /><i /><i /></span></button>
      <button type="button" className="playlist-play-button" aria-label={`Слушать ${playlist.title}`} onClick={() => player.playCollection(tracks)} disabled={!tracks.length}><Play size={18} fill="currentColor" /></button>
      <span className="playlist-type-label">{playlist.source === 'youtube' ? 'YOUTUBE MUSIC' : 'ВАШ ПЛЕЙЛИСТ'}</span>
    </div>
    <button type="button" className="playlist-card-title" onClick={() => openCollection(playlist.id)}>{playlist.title}</button><p>{pluralTracks(playlist.trackIds.length)}<span>·</span>{trackDuration(tracks)}</p>
  </article>;
}

export function LibraryPage() {
  const { playlists, createPlaylist, openModal, likedIds, downloads, navigate, savedAlbumIds, user, syncYoutubeLibrary, libraryLoading, youtubePlaylists, youtubeTracks, findKnownTrack, submitSearch } = useApp();
  const [tab, setTab] = useState('playlists');
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState('recent');
  const localTracks = useMemo(() => [...new Set([...playlists.flatMap(playlist => playlist.trackIds), ...likedIds])].map(findKnownTrack).filter((track): track is Track => Boolean(track)), [playlists, likedIds, findKnownTrack]);
  const albums = ALBUMS.filter(album => savedAlbumIds.includes(album.id) && `${album.title} ${album.artist}`.toLowerCase().includes(query.toLowerCase()));
  const filteredPlaylists = playlists.filter(playlist => playlist.title.toLowerCase().includes(query.toLowerCase())).sort((a, b) => sort === 'alphabetical' ? a.title.localeCompare(b.title, 'ru') : 0);
  const artists = [...new Map([...localTracks, ...youtubeTracks].map(track => [track.artist, track])).values()].filter(track => track.artist.toLowerCase().includes(query.toLowerCase()));
  const likedTracks = likedIds.map(findKnownTrack).filter((track): track is Track => Boolean(track));

  return <div className="library-page page-enter">
    <PageHeading eyebrow="ВСЁ, ЧТО ЛЮБИМО" title="Моя коллекция" description="Плейлисты, альбомы и любимые треки."><Button variant="primary" onClick={() => openModal('createPlaylist')}><Plus size={17} />Создать плейлист</Button></PageHeading>
    <div className="collection-stats"><button type="button" onClick={() => navigate('liked')}><span className="stat-icon heart-stat"><Heart size={20} fill="currentColor" /></span><div><strong>{likedIds.length}</strong><span>Любимых треков</span></div><ArrowRight size={16} /></button><button type="button" onClick={() => setTab('playlists')}><span className="stat-icon playlist-stat"><ListMusic size={22} /></span><div><strong>{playlists.length}</strong><span>Ваших плейлистов</span></div><ArrowRight size={16} /></button><button type="button" onClick={() => navigate('downloads')}><span className="stat-icon download-stat"><Download size={21} /></span><div><strong>{downloads.filter(item => item.status === 'completed').length}</strong><span>Треков офлайн</span></div><ArrowRight size={16} /></button></div>
    {user.loggedIn && <div className="youtube-library-banner"><span className="youtube-music-mark"><Music2 size={20} /></span><div><strong>На связи с YouTube Music</strong><span>Откройте музыку из вашего аккаунта Google</span></div><Button onClick={async () => { if (tab === 'youtube') { await syncYoutubeLibrary('playlists'); await syncYoutubeLibrary('liked'); } else await syncYoutubeLibrary('liked'); }} disabled={libraryLoading}>{libraryLoading ? <Spinner size={15} /> : <Download size={15} />}Синхронизировать</Button></div>}
    <div className="collection-toolbar"><div className="page-tabs" role="tablist" aria-label="Раздел коллекции">{[['playlists', 'Плейлисты'], ['albums', 'Альбомы'], ['artists', 'Исполнители'], ['liked', 'Любимые'], ...(user.loggedIn ? [['youtube', 'YouTube Music']] : [])].map(([id, label]) => <button type="button" role="tab" aria-selected={tab === id} key={id} className={tab === id ? 'is-active' : ''} onClick={() => { setTab(id); if (id === 'youtube' && !youtubePlaylists.length) void syncYoutubeLibrary('playlists'); }}>{label}</button>)}</div><div className="collection-tools"><label className="collection-search"><Search size={15} /><input value={query} onChange={event => setQuery(event.target.value)} placeholder="В коллекции" aria-label="Поиск в коллекции" /></label>{tab === 'playlists' && <select value={sort} onChange={event => setSort(event.target.value)} aria-label="Сортировка плейлистов"><option value="recent">Недавно добавленные</option><option value="alphabetical">По алфавиту</option></select>}</div></div>
    {tab === 'playlists' && <MixesSection />}
    {tab === 'playlists' && <div className="playlist-grid"><article className="liked-playlist-card"><button type="button" onClick={() => navigate('liked')}><div className="liked-artwork"><Heart size={50} fill="currentColor" strokeWidth={1.3} /><span>ТРЕКИ, КОТОРЫЕ ВЫ ЛЮБИТЕ</span></div><strong>Любимые треки</strong><p>{pluralTracks(likedIds.length)} · Ваша коллекция</p></button></article>{filteredPlaylists.map(playlist => <PlaylistCard key={playlist.id} playlist={playlist} />)}<button type="button" className="create-playlist-card" onClick={() => createPlaylist('Новый плейлист', '', '#b39ddd', 'wave')}><span><Plus size={29} /></span><strong>Новый плейлист</strong><p>Для нового настроения</p></button></div>}
    {tab === 'albums' && (albums.length ? <div className="album-grid">{albums.map(album => <AlbumCard key={album.id} album={album} />)}</div> : <CollectionEmpty title="Найдите свой любимый альбом" description="Сохраняйте альбомы, чтобы они всегда были рядом." action={<Button onClick={() => submitSearch()}><Search size={16} />Найти музыку</Button>} />)}
    {tab === 'artists' && <div className="artist-grid">{artists.map(track => <button type="button" className="artist-card" key={track.artist} onClick={() => submitSearch(track.artist)}><CoverImage src={track.cover} alt={track.artist} /><strong>{track.artist}</strong><span>Исполнитель</span></button>)}</div>}
    {tab === 'liked' && <TrackList tracks={likedTracks} showHeader emptyTitle="Здесь будут ваши любимые треки" emptyDescription="Нажмите на сердечко рядом с треком — и он останется здесь." />}
    {tab === 'youtube' && (libraryLoading ? <div className="library-loading"><Spinner size={25} /><p>Собираем вашу музыку…</p></div> : youtubePlaylists.length ? <div className="playlist-grid">{youtubePlaylists.map(playlist => <PlaylistCard key={playlist.id} playlist={playlist} />)}</div> : youtubeTracks.length ? null : <CollectionEmpty title="Ваша музыка в YouTube Music" description="Синхронизируйте аккаунт, чтобы увидеть свои плейлисты." action={<Button onClick={() => void syncYoutubeLibrary('playlists')}><Download size={16} />Загрузить плейлисты</Button>} />)}
    {tab === 'youtube' && youtubeTracks.length > 0 && <section className="youtube-library-tracks"><SectionHeader title="Треки из вашего аккаунта" /><TrackList tracks={youtubeTracks} showHeader /></section>}
    <div className="library-bottom-note"><span className="status-dot" />Коллекция сохраняется на этом устройстве<span>{playlists.length} плейлистов · {savedAlbumIds.length} альбома</span></div>
  </div>;
}

export function CollectionEmpty({ title, description, action }: { title: string; description: string; action?: ReactNode }) {
  return <div className="empty-state collection-empty"><span className="empty-icon"><LibraryBig size={32} /></span><h3>{title}</h3><p>{description}</p>{action}</div>;
}

export function LikedPage() {
  const { likedIds, findKnownTrack, player, submitSearch, navigate, user, syncYoutubeLibrary, libraryLoading } = useApp();
  const tracks = likedIds.map(findKnownTrack).filter((track): track is Track => Boolean(track));
  return <div className="liked-page page-enter">
    <button type="button" className="back-link" onClick={() => navigate('library')}><ArrowLeft size={15} />Моя коллекция</button>
    <div className="liked-collection-hero"><div className="liked-large-art"><Heart size={61} fill="currentColor" strokeWidth={1.4} /><span>♡</span></div><div className="liked-collection-copy"><p className="eyebrow">ВАШЕ МУЗЫКАЛЬНОЕ МЕСТО</p><h1>Любимые треки<span className="heading-period">.</span></h1><p>Треки, которые вы отметили сердечком.</p><div className="collection-meta"><Heart size={14} />{pluralTracks(tracks.length)}<i />{trackDuration(tracks)}</div><div className="collection-buttons"><Button variant="primary" disabled={!tracks.length} onClick={() => player.playCollection(tracks)}><Play size={16} fill="currentColor" />Слушать всё</Button><Button disabled={!tracks.length} onClick={() => { player.setShuffle(true); player.playCollection(tracks[Math.floor(Math.random() * tracks.length)] ? [...tracks].sort(() => Math.random() - 0.5) : tracks); }}><Shuffle size={16} />Перемешать</Button></div></div></div>
    <SectionHeader title="Ваша музыка">{user.loggedIn && <Button variant="ghost" disabled={libraryLoading} onClick={() => void syncYoutubeLibrary('liked')}>{libraryLoading ? <Spinner size={13} /> : <Download size={14} />}Загрузить из YouTube Music</Button>}</SectionHeader>
    <TrackList tracks={tracks} showHeader emptyTitle="Сердце подскажет" emptyDescription="Добавляйте треки нажатием на ♡ — они появятся здесь." emptyAction={<Button onClick={() => submitSearch()}><Search size={16} />Найти любимую музыку</Button>} />
  </div>;
}

export function HistoryPage() {
  const { historyIds, findKnownTrack, clearHistory, player, user, syncYoutubeLibrary, libraryLoading } = useApp();
  const [confirmClear, setConfirmClear] = useState(false);
  const tracks = historyIds.map(findKnownTrack).filter((track): track is Track => Boolean(track));
  return <div className="history-page page-enter">
    <PageHeading eyebrow="ЗВУКИ ВАШЕГО ДНЯ" title="Недавно прослушано" description="Музыка, которую вы недавно слушали.">{user.loggedIn ? <Button variant="ghost" disabled={libraryLoading} onClick={() => void syncYoutubeLibrary('history')}>{libraryLoading ? <Spinner size={14} /> : <Download size={14} />}Загрузить из YouTube Music</Button> : tracks.length > 0 && <Button variant="ghost" onClick={() => setConfirmClear(true)}><Trash2 size={15} />Очистить историю</Button>}</PageHeading>
    {confirmClear && <div className="confirm-inline"><span>Удалить историю прослушивания? Ваша коллекция останется.</span><Button variant="primary" onClick={() => { clearHistory(); setConfirmClear(false); }}>Очистить</Button><IconButton label="Отмена" onClick={() => setConfirmClear(false)}><X size={16} /></IconButton></div>}
    {tracks.length ? <><div className="history-summary"><span className="history-summary-icon"><HistoryIcon /></span><div><strong>{pluralTracks(tracks.length)} на вашей волне</strong><span>Самые свежие — сверху</span></div><Button onClick={() => player.playCollection(tracks)}><Play size={15} fill="currentColor" />Продолжить слушать</Button></div><TrackList tracks={tracks} showHeader /></> : <CollectionEmpty title="Ваша история начинается здесь" description="Включите музыку — и недавно прослушанные треки появятся на этой странице." />}
  </div>;
}

function HistoryIcon() { return <svg width="23" height="23" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d="M3 11a9 9 0 1 1 2.4 7.1M3 4v7h7M12 7v5l3 2" /></svg>; }

export function PlaylistPage() {
  const { selectedCollectionId, playlists, mixes, findKnownTrack, navigate, player, savedAlbumIds, toggleSaveAlbum, openModal, editPlaylist, deletePlaylist, submitSearch, openExternal, cacheRemotePlaylistTracks, startWave } = useApp();
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [remoteLoading, setRemoteLoading] = useState(false);
  const [remoteError, setRemoteError] = useState('');
  const [retry, setRetry] = useState(0);
  const collection = getCollection(selectedCollectionId, playlists, mixes);
  const remote = collection?.source === 'youtube';
  const isMix = collection?.source === 'mix';
  useEffect(() => {
    if (!remote || !collection || collection.trackIds.length) return;
    let active = true;
    setRemoteLoading(true); setRemoteError('');
    void getRemotePlaylist(collection.id).then(result => {
      if (!active) return;
      if (result.error) throw new Error(result.error);
      cacheRemotePlaylistTracks(collection.id, result.tracks);
    }).catch(() => { if (active) setRemoteError('Не удалось загрузить треки. Попробуйте ещё раз.'); }).finally(() => { if (active) setRemoteLoading(false); });
    return () => { active = false; };
  }, [remote, collection?.id, collection?.trackIds.length, cacheRemotePlaylistTracks, retry]);
  if (!collection) return <CollectionEmpty title="Плейлист не найден" description="Но любимая музыка всегда рядом." action={<Button onClick={() => navigate('library')}>В коллекцию</Button>} />;
  const tracks = collection.trackIds.map(findKnownTrack).filter((track): track is Track => Boolean(track));
  const album = ALBUMS.find(item => item.id === collection.id);
  const saved = savedAlbumIds.includes(collection.id);
  return <div className="playlist-detail-page page-enter" key={collection.id}>
    <button type="button" className="back-link" onClick={() => navigate('library')}><ArrowLeft size={15} />Моя коллекция</button>
    <div className="collection-hero" style={{ '--collection-color': collection.color || '#b29add' } as CSSProperties}>
      <div className={classNames('collection-hero-art', (album || isMix || (remote && collection.cover)) && 'is-album-art')} style={{ background: `radial-gradient(circle at 30% 20%, ${collection.color}80, transparent 70%), linear-gradient(140deg, #39304a, #1d1926)` }}>{album || (collection.cover && (isMix || remote)) ? <CoverImage src={collection.cover} alt={collection.title} /> : <><span className="playlist-disc-outline" /><span className="playlist-disc-inner" /><span className="collection-art-icon"><PlaylistIcon playlist={collection} size={58} /></span></>}</div>
      <div className="collection-hero-copy"><p className="eyebrow">{album ? 'АЛЬБОМ В ВАШЕЙ КОЛЛЕКЦИИ' : isMix ? 'МИКС ИЗ ТРЕКОВ ПЛЕЕРА' : remote ? (collection.id.startsWith('RD') ? 'МИКС YOUTUBE MUSIC' : 'ПЛЕЙЛИСТ YOUTUBE MUSIC') : 'ВАШ ПЛЕЙЛИСТ'}</p><h1><WordText text={collection.title} step={36} /><span className="heading-period">.</span></h1>{album && <button type="button" className="collection-artist-link" onClick={() => submitSearch(album.artist)}>{album.artist}</button>}<p>{collection.description || 'Немного музыки для вашего настроения.'}</p><div className="collection-meta"><span className="small-user-circle">S</span><strong>{isMix ? 'Микс Smooth Music' : remote ? 'YouTube Music' : 'Ваша коллекция'}</strong><i />{pluralTracks(tracks.length)}<i />{trackDuration(tracks)}</div></div>
    </div>
    <div className="collection-actions">
      <Button variant="primary" disabled={!tracks.length} onClick={() => player.playCollection(tracks)}><Play size={17} fill="currentColor" />Слушать</Button>
      <IconButton label="Случайный порядок" className="collection-action-icon" disabled={!tracks.length} onClick={() => { player.setShuffle(true); player.playCollection([...tracks].sort(() => Math.random() - 0.5)); }}><Shuffle size={20} /></IconButton>
      <Button variant="ghost" disabled={!tracks.length} onClick={() => { if (tracks[0]) void startWave(tracks[0]); }}><Waves size={15} />Волна</Button>
      {album ? <IconButton label={saved ? 'Альбом сохранён' : 'Сохранить альбом'} active={saved} className="collection-action-icon" onClick={() => toggleSaveAlbum(album.id)}>{saved ? <Check size={20} /> : <Heart size={20} />}</IconButton> : isMix ? <Button variant="ghost" onClick={() => { player.setShuffle(true); if (tracks.length) player.playCollection([...tracks].sort(() => Math.random() - 0.5)); }}><Shuffle size={15} />Перемешать</Button> : !remote ? <Button variant="ghost" onClick={() => editPlaylist(collection)}><Pencil size={15} />Изменить</Button> : <Button variant="ghost" onClick={() => void openExternal(`https://music.youtube.com/playlist?list=${encodeURIComponent(collection.id)}`)}>Открыть в YouTube Music <ArrowRight size={14} /></Button>}
      {!album && !remote && !isMix && <IconButton label="Удалить плейлист" onClick={() => setConfirmDelete(true)}><Trash2 size={17} /></IconButton>}
      {!album && !remote && !isMix && <Button variant="ghost" className="add-music-button" onClick={() => openModal('playlist', player.currentTrack)}><Plus size={15} />Добавить текущий трек</Button>}
    </div>
    {confirmDelete && <div className="confirm-inline"><span>Удалить «{collection.title}»? Музыка останется в коллекции.</span><Button variant="primary" onClick={() => deletePlaylist(collection.id)}>Удалить</Button><IconButton label="Отмена" onClick={() => setConfirmDelete(false)}><X size={16} /></IconButton></div>}
    <SectionHeader title={album ? 'Треки из коллекции' : 'Музыка в плейлисте'}>{album && <button type="button" className="text-link" onClick={() => void openExternal(`https://music.youtube.com/search?q=${encodeURIComponent(`${album.artist} ${album.title}`)}`)}>Полный альбом в YouTube <ArrowRight size={14} /></button>}</SectionHeader>
    {remoteLoading ? <div className="library-loading"><Spinner size={24} /><p>Загружаем треки из YouTube Music…</p></div> : remoteError ? <CollectionEmpty title="Плейлист сейчас недоступен" description={remoteError} action={<Button onClick={() => setRetry(previous => previous + 1)}>Попробовать ещё раз</Button>} /> : <TrackList tracks={tracks} showHeader showAlbum={!album} playlistId={album ? undefined : collection.id} emptyTitle={remote ? 'В этом плейлисте пока нет треков' : 'Добавьте первый трек'} emptyDescription={remote ? 'Откройте плейлист в YouTube Music, чтобы увидеть полный список.' : 'Найдите музыку и добавьте её в свой плейлист.'} emptyAction={remote ? <Button onClick={() => void openExternal(`https://music.youtube.com/playlist?list=${encodeURIComponent(collection.id)}`)}>Открыть YouTube Music</Button> : <Button onClick={() => submitSearch()}><Search size={16} />Найти музыку</Button>} />}
    {album && <p className="collection-disclaimer">Здесь собраны доступные вам треки из этого альбома. Полный релиз можно найти в YouTube Music.</p>}
  </div>;
}
