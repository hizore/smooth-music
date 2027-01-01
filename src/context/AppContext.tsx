import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import type { AppSettings, AppTheme, AuthStatus, DownloadItem, LibraryKind, ModalKind, Page, Playlist, RpcStatus, Track } from '../types';
import { ALBUMS, CURRENT_TRACK, FEATURED_PLAYLIST, INITIAL_HISTORY, INITIAL_LIKED, INITIAL_PLAYLISTS, TRACKS, tracksByIds } from '../data/catalog';
import { defaultSettings, friendlyMessage, pluralTracks, readStorage, uid, writeStorage } from '../lib/utils';
import { cancelDownload, convertLocalAudioFile, desktop, fetchWaveBatch, getDownloads, scanDownloadsFolder, getRecommendations as fetchRecommendations, getRemotePlaylist, getRpcStatus, openExternal, requestDownload, searchMusic, updateRpc } from '../lib/api';
import { buildLocalMixes } from '../lib/mixes';
import { usePlayback } from '../hooks/usePlayback';

export type NowPlayingView = 'art' | 'queue' | 'wave' | 'lyrics';
export type ToastType = 'success' | 'error' | 'info';
export interface ToastMessage { id: string; message: string; type: ToastType }
export interface ActiveModal { kind: ModalKind; track?: Track; x?: number; y?: number; editPlaylistId?: string }

interface AppContextValue {
  page: Page;
  navigate: (page: Page) => void;
  selectedCollectionId: string;
  openCollection: (id: string) => void;
  playlists: Playlist[];
  createPlaylist: (title: string, description: string, color: string, icon: Playlist['icon']) => string;
  addToPlaylist: (id: string, track: Track) => void;
  removeFromPlaylist: (id: string, trackId: string) => void;
  deletePlaylist: (id: string) => void;
  renamePlaylist: (id: string, title: string, description: string, color: string, icon: Playlist['icon']) => void;
  likedIds: string[];
  toggleLike: (track: Track) => void;
  historyIds: string[];
  hasPlayed: boolean;
  isDemoHistory: boolean;
  clearHistory: () => void;
  savedAlbumIds: string[];
  toggleSaveAlbum: (id: string) => void;
  saveFeatured: () => void;
  isFeaturedSaved: boolean;
  knownTracks: Track[];
  findKnownTrack: (id: string) => Track | undefined;
  libraryTracks: Track[];
  youtubeTracks: Track[];
  youtubePlaylists: Playlist[];
  localTracks: Track[];
  importLocalFiles: (files: FileList) => Promise<void>;
  recommendationTracks: Track[];
  recommendationsLoading: boolean;
  refreshRecommendations: () => Promise<void>;
  libraryLoading: boolean;
  syncYoutubeLibrary: (kind?: LibraryKind) => Promise<void>;
  cacheRemotePlaylistTracks: (id: string, tracks: Track[]) => void;
  user: AuthStatus;
  authLoading: boolean;
  signIn: () => Promise<void>;
  signOut: () => Promise<void>;
  settings: AppSettings;
  updateSettings: (settings: Partial<AppSettings>) => void;
  setTheme: (theme: AppTheme) => void;
  rpcStatus: RpcStatus;
  connectRpc: () => Promise<void>;
  player: ReturnType<typeof usePlayback>;
  searchQuery: string;
  setSearchQuery: (query: string) => void;
  submitSearch: (query?: string) => void;
  searchResults: Track[];
  searchPlaylists: Playlist[];
  searchLoading: boolean;
  searchOnline: boolean;
  searchError: string;
  downloads: DownloadItem[];
  downloadTrack: (track: Track, kind?: 'full' | 'preview') => Promise<void>;
  cancelTrackDownload: (id: string) => Promise<void>;
  modal: ActiveModal | null;
  openModal: (kind: ModalKind, track?: Track) => void;
  showTrackMenu: (track: Track, x: number, y: number) => void;
  editPlaylist: (playlist: Playlist) => void;
  closeModal: () => void;
  modalClosing: boolean;
  mixes: Playlist[];
  wave: { active: boolean; loading: boolean; seedTitle: string; totalLoaded: number };
  startWave: (seed?: Track) => Promise<void>;
  loadMoreWave: () => Promise<Track[]>;
  stopWave: () => void;
  toggleWave: () => void;
  importYoutubeCollection: (input: string, options?: { play?: boolean }) => Promise<Playlist | null>;
  mixImportLoading: boolean;
  nowPlayingView: NowPlayingView;
  setNowPlayingView: (view: NowPlayingView) => void;
  sidebarOpen: boolean;
  setSidebarOpen: (open: boolean) => void;
  showNowPlaying: boolean;
  setShowNowPlaying: (show: boolean) => void;
  notify: (message: string, type?: ToastType) => void;
  dismissToast: (id: string) => void;
  toasts: ToastMessage[];
  openExternal: (url: string) => Promise<void>;
}

const AppContext = createContext<AppContextValue | null>(null);
const DEFAULT_RPC: RpcStatus = { enabled: true, connected: false, clientIdConfigured: false, error: 'Запустите настольную версию и Discord.' };

export function AppProvider({ children }: { children: ReactNode }) {
  const [page, setPage] = useState<Page>('home');
  const [selectedCollectionId, setSelectedCollectionId] = useState('your-rhythm');
  const [playlists, setPlaylists] = useState<Playlist[]>(() => readStorage('playlists', INITIAL_PLAYLISTS));
  const [likedIds, setLikedIds] = useState<string[]>(() => readStorage('liked', INITIAL_LIKED));
  const [historyIds, setHistoryIds] = useState<string[]>(() => readStorage('history', INITIAL_HISTORY));
  const [hasPlayed, setHasPlayed] = useState<boolean>(() => readStorage('has-played', false));
  const [savedAlbumIds, setSavedAlbumIds] = useState<string[]>(() => readStorage('saved-albums', ['currents', 'am']));
  const [libraryTracks, setLibraryTracks] = useState<Track[]>(() => readStorage('library-tracks', []));
  const [youtubeTracks, setYoutubeTracks] = useState<Track[]>([]);
  const [youtubePlaylists, setYoutubePlaylists] = useState<Playlist[]>([]);
  const [localTracks, setLocalTracks] = useState<Track[]>([]);
  const [recommendationTracks, setRecommendationTracks] = useState<Track[]>([]);
  const [recommendationsLoading, setRecommendationsLoading] = useState(false);
  const localObjectUrls = useRef(new Set<string>());
  const [libraryLoading, setLibraryLoading] = useState(false);
  const [user, setUser] = useState<AuthStatus>({ loggedIn: false, user: null, native: Boolean(desktop()) });
  const [authLoading, setAuthLoading] = useState(false);
  const [settings, setSettings] = useState<AppSettings>(() => ({ ...defaultSettings(), ...readStorage<Partial<AppSettings>>('settings', {}) }));
  const [rpcStatus, setRpcStatus] = useState<RpcStatus>(DEFAULT_RPC);
  const [downloads, setDownloads] = useState<DownloadItem[]>(() => readStorage<DownloadItem[]>('downloads', []).filter(item => item && !item.discovered));
  const [modal, setModal] = useState<ActiveModal | null>(null);
  const [modalClosing, setModalClosing] = useState(false);
  const [mixImportLoading, setMixImportLoading] = useState(false);
  const [wave, setWave] = useState({ active: false, loading: false, seedTitle: '', totalLoaded: 0 });
  const waveActiveRef = useRef(false);
  const waveLoadingRef = useRef(false);
  const waveInflightRef = useRef<Promise<Track[]> | null>(null);
  const waveTotalLoadedRef = useRef(0);
  const waveContinuationRef = useRef('');
  const wavePlayedRef = useRef<Set<string>>(new Set());
  const waveSessionRef = useRef(0);
  const modalRef = useRef<ActiveModal | null>(modal);
  const modalClosingRef = useRef(false);
  const modalCloseTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  modalRef.current = modal;
  const [nowPlayingView, setNowPlayingView] = useState<NowPlayingView>('art');
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [showNowPlaying, setShowNowPlaying] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<Track[]>([]);
  const [searchPlaylists, setSearchPlaylists] = useState<Playlist[]>([]);
  const [searchLoading, setSearchLoading] = useState(false);
  const [searchOnline, setSearchOnline] = useState(true);
  const [searchError, setSearchError] = useState('');
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const toastTimers = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());
  const completedDownloads = useRef(new Set<string>(downloads.filter(item => item.status === 'completed').map(item => item.id)));
  const lastRecorded = useRef(CURRENT_TRACK.id);
  const notify = useCallback((message: string, type: ToastType = 'success') => {
    const id = uid('toast');
    const safeMessage = friendlyMessage(message, type);
    setToasts(previous => previous.some(toast => toast.message === safeMessage) ? previous : [...previous.slice(-2), { id, message: safeMessage, type }]);
    const timer = setTimeout(() => {
      setToasts(previous => previous.filter(toast => toast.id !== id));
      toastTimers.current.delete(id);
    }, type === 'error' ? 7000 : 4500);
    toastTimers.current.set(id, timer);
  }, []);
  const dismissToast = useCallback((id: string) => {
    clearTimeout(toastTimers.current.get(id));
    toastTimers.current.delete(id);
    setToasts(previous => previous.filter(toast => toast.id !== id));
  }, []);
  const waveBridgeRef = useRef<{ isActive: () => boolean; ensureMore: () => Promise<Track[]> }>({ isActive: () => false, ensureMore: async () => [] });
  const player = usePlayback(settings, notify, waveBridgeRef);
  const playerRef = useRef(player);
  playerRef.current = player;

  const knownTracks = useMemo(() => {
    const all = [...TRACKS, ...libraryTracks, ...youtubeTracks, ...localTracks, ...searchResults, ...downloads.map(item => ({
      id: item.trackId, title: item.title, artist: item.artist, album: item.album || (item.discovered ? 'Локальная папка' : 'Загруженные треки'), cover: item.cover,
      videoId: '', duration: item.duration || 0, audioUrl: item.url, isPreview: Boolean(item.isPreview),
      localItemId: item.discovered ? item.id : undefined,
    })), player.currentTrack];
    return all.filter((track, index) => track && all.findIndex(item => item.id === track.id) === index);
  }, [libraryTracks, youtubeTracks, localTracks, searchResults, downloads, player.currentTrack]);
  const knownTracksRef = useRef(knownTracks);
  knownTracksRef.current = knownTracks;
  const cacheTrack = useCallback((track: Track) => {
    if (TRACKS.some(item => item.id === track.id) || track.id.startsWith('local-') || track.audioUrl?.startsWith('blob:')) return;
    setLibraryTracks(previous => previous.some(item => item.id === track.id) ? previous : [...previous, track]);
  }, []);
  const importLocalFiles = useCallback(async (files: FileList) => {
    const selected = Array.from(files).filter(file => file.size > 0 && file.size <= 2_000_000_000);
    if (!selected.length) { notify('Выберите аудиофайл размером до 2 ГБ.', 'info'); return; }
    const imported = await Promise.all(selected.map(file => new Promise<Track | null>(resolve => {
      const blobUrl = URL.createObjectURL(file);
      localObjectUrls.current.add(blobUrl);
      const audio = new Audio();
      audio.preload = 'metadata';
      const title = file.name.replace(/\.[^.]+$/, '').trim() || 'Локальный аудиофайл';
      const extLabel = file.name.split('.').pop()?.toUpperCase() || 'Аудио';
      let settled = false;
      const timer = setTimeout(() => { void decodeWithFfmpeg(); }, 10_000);
      const finish = (track: Track | null, releaseBlob: boolean) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        audio.src = '';
        if (releaseBlob) {
          localObjectUrls.current.delete(blobUrl);
          URL.revokeObjectURL(blobUrl);
        }
        resolve(track);
      };
      const decodeWithFfmpeg = async () => {
        if (settled) return;
        try {
          const converted = await convertLocalAudioFile(file);
          finish({ id: uid('local'), title, artist: 'Локальный файл', album: extLabel, cover: '', videoId: '', duration: converted.duration || audio.duration || 0, audioUrl: converted.url }, true);
        } catch { finish(null, true); }
      };
      audio.onloadedmetadata = () => {
        if (Number.isFinite(audio.duration) && audio.duration > 0) {
          finish({ id: uid('local'), title, artist: 'Локальный файл', album: extLabel, cover: '', videoId: '', duration: audio.duration, audioUrl: blobUrl }, false);
        } else void decodeWithFfmpeg();
      };
      audio.onerror = () => { void decodeWithFfmpeg(); };
      audio.src = blobUrl;
    })));
    const tracks = imported.filter((track): track is Track => Boolean(track));
    setLocalTracks(previous => [...tracks, ...previous]);
    if (tracks.length) notify(`${tracks.length} ${tracks.length === 1 ? 'файл добавлен' : tracks.length < 5 ? 'файла добавлено' : 'файлов добавлено'} — формат распознан автоматически`);
    else notify('Не удалось декодировать выбранные файлы.', 'error');
  }, [notify]);
  const findKnownTrack = useCallback((id: string) => knownTracksRef.current.find(track => track.id === id) || tracksByIds([id])[0], []);

  const navigate = useCallback((next: Page) => {
    setPage(next); setSidebarOpen(false);
    if (next !== 'search') setSearchQuery('');
  }, []);
  const openCollection = useCallback((id: string) => { setSelectedCollectionId(id); setPage('playlist'); setSidebarOpen(false); }, []);
  const openModal = useCallback((kind: ModalKind, track?: Track) => {
    if (modalCloseTimer.current) { clearTimeout(modalCloseTimer.current); modalCloseTimer.current = null; }
    modalClosingRef.current = false;
    setModalClosing(false);
    setModal({ kind, track });
  }, []);
  const closeModal = useCallback(() => {
    if (!modalRef.current || modalClosingRef.current) return;
    modalClosingRef.current = true;
    setModalClosing(true);
    modalCloseTimer.current = setTimeout(() => {
      modalCloseTimer.current = null;
      setModal(null);
      modalClosingRef.current = false;
      setModalClosing(false);
    }, 360);
  }, []);
  const closeModalRef = useRef(closeModal);
  closeModalRef.current = closeModal;
  useEffect(() => {
    // Direct setModal(null) from navigation/actions cancels any pending close animation state.
    if (!modal && modalCloseTimer.current) {
      clearTimeout(modalCloseTimer.current);
      modalCloseTimer.current = null;
      modalClosingRef.current = false;
      setModalClosing(false);
    }
  }, [modal]);
  const showTrackMenu = useCallback((track: Track, x: number, y: number) => {
    setModal({ kind: 'track', track, x, y });
  }, []);

  const toggleLike = useCallback((track: Track) => {
    cacheTrack(track);
    setLikedIds(previous => {
      const exists = previous.includes(track.id);
      notify(exists ? 'Трек удалён из любимых' : 'Трек добавлен в любимые');
      return exists ? previous.filter(id => id !== track.id) : [...previous, track.id];
    });
  }, [cacheTrack, notify]);

  const createPlaylist = useCallback((title: string, description: string, color: string, icon: Playlist['icon']) => {
    const playlist: Playlist = { id: uid('playlist'), title: title.trim(), description: description.trim(), color, icon: icon || 'wave', trackIds: [], isCustom: true };
    setPlaylists(previous => [...previous, playlist]);
    setSelectedCollectionId(playlist.id); setPage('playlist'); setModal(null); setSidebarOpen(false);
    notify('Плейлист создан. Добавьте в него любимые треки.');
    return playlist.id;
  }, [notify]);
  const editPlaylist = useCallback((playlist: Playlist) => setModal({ kind: 'createPlaylist', editPlaylistId: playlist.id }), []);
  const renamePlaylist = useCallback((id: string, title: string, description: string, color: string, icon: Playlist['icon']) => {
    setPlaylists(previous => previous.map(playlist => playlist.id === id ? { ...playlist, title: title.trim(), description: description.trim(), color, icon } : playlist));
    setModal(null); notify('Плейлист обновлён');
  }, [notify]);
  const addToPlaylist = useCallback((id: string, track: Track) => {
    const playlist = playlists.find(item => item.id === id);
    if (!playlist || playlist.source === 'youtube') return;
    if (playlist.trackIds.includes(track.id)) { notify('Этот трек уже есть в плейлисте', 'info'); setModal(null); return; }
    cacheTrack(track);
    setPlaylists(previous => previous.map(item => item.id === id ? { ...item, trackIds: [...item.trackIds, track.id] } : item));
    setModal(null); notify(`Добавлено в «${playlist.title}»`);
  }, [playlists, cacheTrack, notify]);
  const removeFromPlaylist = useCallback((id: string, trackId: string) => {
    setPlaylists(previous => previous.map(playlist => playlist.id === id ? { ...playlist, trackIds: playlist.trackIds.filter(item => item !== trackId) } : playlist));
    notify('Трек удалён из плейлиста');
  }, [notify]);
  const deletePlaylist = useCallback((id: string) => {
    setPlaylists(previous => previous.filter(playlist => playlist.id !== id));
    if (selectedCollectionId === id) setPage('library');
    notify('Плейлист удалён. Треки остались в вашей коллекции.');
  }, [selectedCollectionId, notify]);
  const clearHistory = useCallback(() => { setHistoryIds([]); notify('История прослушивания очищена'); }, [notify]);
  const toggleSaveAlbum = useCallback((id: string) => {
    setSavedAlbumIds(previous => {
      const saved = previous.includes(id);
      notify(saved ? 'Альбом удалён из коллекции' : 'Альбом сохранён в коллекцию');
      return saved ? previous.filter(item => item !== id) : [...previous, id];
    });
  }, [notify]);
  const isFeaturedSaved = playlists.some(playlist => playlist.title === FEATURED_PLAYLIST.title);
  const saveFeatured = useCallback(() => {
    if (isFeaturedSaved) { notify('Эта подборка уже в вашей коллекции', 'info'); return; }
    setPlaylists(previous => [...previous, { ...FEATURED_PLAYLIST, id: uid('playlist'), isCustom: true }]);
    notify('Подборка сохранена в вашу библиотеку');
  }, [isFeaturedSaved, notify]);

  const signIn = useCallback(async () => {
    if (!desktop()) {
      await openExternal('https://music.youtube.com');
      notify('Вход через Google и синхронизация доступны в настольной версии Smooth Music.', 'info');
      return;
    }
    setAuthLoading(true);
    try {
      const status = await desktop()!.login();
      setUser(status);
      if (status.error) notify(status.error, 'error');
      else if (status.loggedIn) { notify(`Добро пожаловать, ${status.user?.name || 'в Smooth Music'}!`); setModal(null); }
    } catch (error) { notify(error instanceof Error ? error.message : 'Не удалось войти в аккаунт', 'error'); }
    finally { setAuthLoading(false); }
  }, [notify]);
  const signOut = useCallback(async () => {
    try {
      if (desktop()) setUser(await desktop()!.logout());
      else setUser({ loggedIn: false, user: null, native: false });
      setYoutubeTracks([]); setYoutubePlaylists([]);
      notify('Вы вышли из аккаунта YouTube Music');
    } catch { notify('Не удалось выйти из аккаунта', 'error'); }
  }, [notify]);

  const cacheRemotePlaylistTracks = useCallback((id: string, tracks: Track[]) => {
    setPlaylists(previous => previous.map(playlist => playlist.id === id ? { ...playlist, trackIds: tracks.map(track => track.id) } : playlist));
    setYoutubeTracks(previous => {
      const all = [...previous, ...tracks];
      return all.filter((track, index) => all.findIndex(item => item.id === track.id) === index);
    });
    setLibraryTracks(previous => {
      const all = [...previous, ...tracks];
      return all.filter((track, index) => all.findIndex(item => item.id === track.id) === index);
    });
  }, []);

  const syncYoutubeLibrary = useCallback(async (kind: LibraryKind = 'liked') => {
    if (!desktop() || !user.loggedIn) { openModal('login'); return; }
    setLibraryLoading(true);
    try {
      const result = await desktop()!.getLibrary(kind);
      if (result.error) throw new Error(result.error);
      if (kind === 'playlists') {
        const remote = (result.playlists || []).map(playlist => ({ ...playlist, source: 'youtube' as const, isCustom: false, color: playlist.color || '#b5a3dc', icon: playlist.icon || 'wave' as const }));
        setYoutubePlaylists(remote);
        setPlaylists(previous => {
          const merged = [...previous];
          for (const playlist of remote) {
            const index = merged.findIndex(item => item.id === playlist.id);
            if (index < 0) merged.push(playlist);
            else if (merged[index].source === 'youtube') merged[index] = { ...merged[index], ...playlist, trackIds: playlist.trackIds.length ? playlist.trackIds : merged[index].trackIds };
          }
          return merged;
        });
        if (result.tracks.length) {
          setYoutubeTracks(previous => [...previous, ...result.tracks].filter((track, index, all) => all.findIndex(item => item.id === track.id) === index));
          setLibraryTracks(previous => [...previous, ...result.tracks].filter((track, index, all) => all.findIndex(item => item.id === track.id) === index));
        }
      }
      else {
        setYoutubeTracks(result.tracks);
        setLibraryTracks(previous => {
          const all = [...previous, ...result.tracks];
          return all.filter((track, index) => all.findIndex(item => item.id === track.id) === index);
        });
        if (kind === 'liked') setLikedIds(previous => [...new Set([...result.tracks.map(track => track.id), ...previous])]);
        if (kind === 'history') setHistoryIds(previous => [...new Set([...result.tracks.map(track => track.id), ...previous])].slice(0, 100));
      }
      notify(kind === 'playlists' ? 'Плейлисты YouTube Music обновлены' : kind === 'history' ? 'История YouTube Music загружена' : 'Любимые треки YouTube Music загружены');
    } catch (error) { notify(error instanceof Error ? error.message : 'Не удалось загрузить библиотеку', 'error'); }
    finally { setLibraryLoading(false); }
  }, [user.loggedIn, openModal, notify]);

  const updateSettings = useCallback((partial: Partial<AppSettings>) => {
    setSettings(previous => ({ ...previous, ...partial }));
    if (desktop()) void desktop()!.setSettings(partial).catch(() => notify('Не удалось сохранить настройки приложения', 'error'));
  }, [notify]);
  const setTheme = useCallback((theme: AppTheme) => updateSettings({ theme }), [updateSettings]);
  const connectRpc = useCallback(async () => {
    try {
      const status = await updateRpc(settings.rpcEnabled, settings.rpcClientId, settings.showPaused);
      setRpcStatus(status);
      notify(status.connected ? `Discord подключён${status.username ? `: ${status.username}` : ''}` : status.error || 'Запустите Discord, чтобы Rich Presence появился в профиле.', status.connected ? 'success' : 'info');
    } catch (error) { notify(error instanceof Error ? error.message : 'Не удалось подключиться к Discord', 'error'); }
  }, [settings.rpcEnabled, settings.rpcClientId, settings.showPaused, notify]);

  const mixes = useMemo(() => buildLocalMixes(knownTracks, likedIds, historyIds, playlists), [knownTracks, likedIds, historyIds, playlists]);

  const cacheTracksBatch = useCallback((tracks: Track[]) => {
    const clean = tracks.filter(track => track && track.id && track.title);
    if (!clean.length) return;
    setLibraryTracks(previous => {
      const existing = new Set([...TRACKS.map(item => item.id), ...previous.map(item => item.id)]);
      const fresh = clean.filter(item => !item.id.startsWith('local-') && !existing.has(item.id));
      return fresh.length ? [...previous, ...fresh] : previous;
    });
    setYoutubeTracks(previous => {
      const existing = new Set(previous.map(item => item.id));
      const fresh = clean.filter(item => !existing.has(item.id));
      return fresh.length ? [...fresh, ...previous] : previous;
    });
  }, []);

  const markWavePlayed = (tracks: Track[]) => {
    const next = new Set(wavePlayedRef.current);
    for (const track of tracks) {
      next.add(track.id);
      if (track.videoId) next.add(track.videoId);
    }
    wavePlayedRef.current = next;
  };

  const startWave = useCallback(async (seedTrack?: Track) => {
    const seed = seedTrack || playerRef.current.currentTrack;
    if (!seed) return;
    waveSessionRef.current += 1;
    const session = waveSessionRef.current;
    waveActiveRef.current = true;
    waveLoadingRef.current = true;
    waveContinuationRef.current = '';
    wavePlayedRef.current = new Set([seed.id, seed.videoId].filter(Boolean) as string[]);
    waveTotalLoadedRef.current = 0;
    setWave({ active: true, loading: true, seedTitle: seed.title, totalLoaded: 0 });
    notify(`Волна от «${seed.title}» — подбираем похожую музыку…`, 'info');

    if (playerRef.current.currentTrack.id !== seed.id || !playerRef.current.isPlaying) void playerRef.current.playTrack(seed, [seed]);
    else playerRef.current.setQueueTracks([seed]);

    let batch: { tracks: Track[]; continuation: string; source: string };
    try {
      batch = await fetchWaveBatch({ videoId: seed.videoId, title: seed.title, artist: seed.artist, excludeIds: [...wavePlayedRef.current] });
    } catch { batch = { tracks: [], continuation: '', source: 'error' }; }
    if (session !== waveSessionRef.current || !waveActiveRef.current) return;

    let waveTracks = (batch.tracks || []).filter(track => track && track.title && track.id && track.id !== seed.id);
    if (waveTracks.length < 4) {
      const artistName = seed.artist.toLowerCase();
      const localSimilar = knownTracksRef.current.filter(track => track.id !== seed.id && track.artist.toLowerCase() === artistName);
      waveTracks = [...waveTracks, ...localSimilar].filter((track, index, list) => list.findIndex(item => item.id === track.id) === index).slice(0, 30);
    }
    waveContinuationRef.current = batch.continuation || '';
    markWavePlayed(waveTracks);
    cacheTracksBatch(waveTracks);
    playerRef.current.setQueueTracks([seed, ...waveTracks.filter(track => track.id !== seed.id)]);
    waveLoadingRef.current = false;
    waveTotalLoadedRef.current = waveTracks.length;
    setWave({ active: true, loading: false, seedTitle: seed.title, totalLoaded: waveTracks.length });
    notify(waveTracks.length ? `Волна играет: бесконечные рекомендации от «${seed.title}»` : 'Волна запущена — ищем следующие похожие треки');
    // Immediately prefetch a second batch so the endless queue is already deep.
    if (waveTracks.length) window.setTimeout(() => { void ensureWaveMoreRef.current(); }, 150);
  }, [cacheTracksBatch, notify]);

  const runLoadMoreWave = useCallback(async (): Promise<Track[]> => {
    if (!waveActiveRef.current) return [];
    if (waveLoadingRef.current) return [];
    waveLoadingRef.current = true;
    const session = waveSessionRef.current;
    setWave(previous => ({ ...previous, loading: true }));
    let appended: Track[] = [];
    try {
      const current = playerRef.current.currentTrack;
      const isOwnWaveTrack = wavePlayedRef.current.has(current.id) || Boolean(current.videoId && wavePlayedRef.current.has(current.videoId));
      const exclude = new Set([...wavePlayedRef.current, ...playerRef.current.queue.map(item => item.videoId || item.id)]);
      const baseRequest = { videoId: current.videoId || '', title: current.title, artist: current.artist, excludeIds: [...exclude] };
      let batch = await fetchWaveBatch({ ...baseRequest, continuation: isOwnWaveTrack ? waveContinuationRef.current : '' }).catch(() => null);
      if (session !== waveSessionRef.current || !waveActiveRef.current) return [];
      if (!batch || !batch.tracks.length) {
        waveContinuationRef.current = '';
        batch = await fetchWaveBatch({ ...baseRequest, continuation: '' }).catch(() => null);
        if (session !== waveSessionRef.current || !waveActiveRef.current) return [];
      }
      const queueIds = new Set(playerRef.current.queue.flatMap(item => [item.id, item.videoId].filter(Boolean)));
      const fresh = (batch?.tracks || []).filter(track => {
        if (!track || !track.title || !track.id) return false;
        return !wavePlayedRef.current.has(track.id) && !(track.videoId && wavePlayedRef.current.has(track.videoId)) && !queueIds.has(track.id) && !(track.videoId && queueIds.has(track.videoId));
      });
      if (batch) waveContinuationRef.current = batch.continuation || '';
      if (fresh.length) {
        markWavePlayed(fresh);
        cacheTracksBatch(fresh);
        playerRef.current.appendQueueTracks(fresh);
        appended = fresh;
        waveTotalLoadedRef.current += fresh.length;
      }
      return appended;
    } finally {
      if (session === waveSessionRef.current) {
        waveLoadingRef.current = false;
        if (waveActiveRef.current) setWave(previous => ({ ...previous, loading: false, totalLoaded: waveTotalLoadedRef.current }));
      }
    }
  }, [cacheTracksBatch]);

  const ensureWaveMore = useCallback((): Promise<Track[]> => {
    if (waveInflightRef.current) return waveInflightRef.current;
    const run = runLoadMoreWave().finally(() => { if (waveInflightRef.current === run) waveInflightRef.current = null; });
    waveInflightRef.current = run;
    return run;
  }, [runLoadMoreWave]);

  const ensureWaveMoreRef = useRef(ensureWaveMore);
  ensureWaveMoreRef.current = ensureWaveMore;
  waveBridgeRef.current = { isActive: () => waveActiveRef.current, ensureMore: ensureWaveMore };

  useEffect(() => {
    if (!wave.active || waveInflightRef.current) return;
    const queue = player.queue;
    const index = queue.findIndex(item => item.id === player.currentTrack.id);
    const remaining = index >= 0 ? queue.length - 1 - index : 0;
    const outsideManualTrack = !wavePlayedRef.current.has(player.currentTrack.id) && !(player.currentTrack.videoId && wavePlayedRef.current.has(player.currentTrack.videoId));
    if (outsideManualTrack) { void startWave(player.currentTrack); return; }
    if (remaining < 30) void ensureWaveMore();
  }, [wave.active, player.currentTrack.id, player.queue, ensureWaveMore, startWave]);

  const stopWave = useCallback(() => {
    if (!waveActiveRef.current) return;
    waveSessionRef.current += 1;
    waveActiveRef.current = false;
    waveLoadingRef.current = false;
    waveInflightRef.current = null;
    waveContinuationRef.current = '';
    setWave({ active: false, loading: false, seedTitle: '', totalLoaded: waveTotalLoadedRef.current });
    notify('Волна остановлена — текущая очередь продолжит играть', 'info');
  }, [notify]);

  const toggleWave = useCallback(() => {
    if (waveActiveRef.current) stopWave();
    else void startWave();
  }, [startWave, stopWave]);

  const importYoutubeCollection = useCallback(async (rawInput: string, options?: { play?: boolean }) => {
    const trimmed = rawInput.trim();
    if (!trimmed) { notify('Вставьте ссылку или ID плейлиста/микса YouTube Music.', 'info'); return null; }
    let id = trimmed;
    try {
      const url = trimmed.includes('://') ? new URL(trimmed) : trimmed.includes('youtube.com') || trimmed.includes('youtu.be') ? new URL(`https://${trimmed}`) : null;
      if (url) {
        id = url.searchParams.get('list') || '';
        if (!id) {
          const parts = url.pathname.split('/').filter(Boolean);
          const last = parts[parts.length - 1] || '';
          if (/^(?:OLAK5uy_|MPREb_)/.test(last) || url.searchParams.get('v') && parts[0] === 'watch') id = url.searchParams.get('list') || '';
        }
      }
    } catch { /* Treat as raw ID below */ }
    if (!id) id = trimmed.replace(/^list=/i, '').trim();
    if (!/^[A-Za-z0-9_-]{1,200}$/.test(id) || id.startsWith('FE')) {
      notify('Вставьте ссылку вида music.youtube.com/playlist?list=…, ссылку на микс или его ID.', 'error');
      return null;
    }
    setMixImportLoading(true);
    try {
      const result = await getRemotePlaylist(id);
      const tracks = (result.tracks || []).filter(track => track && track.title);
      if (!tracks.length) throw new Error(result.error || 'YouTube Music не отдал треки этой подборки. Возможно, она приватная.');
      cacheTracksBatch(tracks);
      const isRadio = id.startsWith('RD');
      const item: Playlist = {
        id,
        title: result.playlist?.title || (isRadio ? `Микс YouTube Music` : `Подборка YouTube Music`),
        description: isRadio ? 'Радио-микс из YouTube Music · сохранён в вашу библиотеку' : 'Подборка из YouTube Music · сохранена в вашу библиотеку',
        cover: result.playlist?.cover || tracks[0]?.cover || '',
        trackIds: tracks.map(track => track.id),
        color: '#9ec5f0', icon: isRadio ? 'wave' : 'sparkles', isCustom: false, source: 'youtube',
      };
      setPlaylists(previous => {
        const index = previous.findIndex(entry => entry.id === id);
        if (index >= 0) return previous.map((entry, i) => i === index ? { ...entry, ...item, trackIds: item.trackIds } : entry);
        return [...previous, item];
      });
      if (options?.play) playerRef.current.playCollection(tracks);
      else openCollection(id);
      notify(`${isRadio ? 'Микс' : 'Подборка'} загружен: ${pluralTracks(tracks.length)}`);
      return item;
    } catch (error) {
      notify(error instanceof Error ? error.message : 'Не удалось загрузить подборку YouTube Music.', 'error');
      return null;
    } finally { setMixImportLoading(false); }
  }, [cacheTracksBatch, notify, openCollection]);

  const submitSearch = useCallback((query?: string) => {
    if (typeof query === 'string') setSearchQuery(query);
    setPage('search'); setSidebarOpen(false);
  }, []);

  const downloadTrack = useCallback(async (track: Track, requestedKind?: 'full' | 'preview') => {
    const kind = requestedKind || (!desktop() && track.isPreview && track.previewUrl ? 'preview' : 'full');
    const existing = downloads.find(item => item.trackId === track.id && ['queued', 'downloading', 'completed'].includes(item.status) && (item.status !== 'completed' || Boolean(item.isPreview) === (kind === 'preview')));
    if (existing) { notify(existing.status === 'completed' ? 'Этот трек уже есть в ваших загрузках' : 'Этот трек уже скачивается', 'info'); return; }
    cacheTrack(track);
    const id = uid('download');
    const pending: DownloadItem = { id, trackId: track.id, title: track.title, artist: track.artist, cover: track.cover, progress: 0, status: 'queued', createdAt: Date.now(), format: settings.downloadFormat, isPreview: kind === 'preview' };
    setDownloads(previous => [pending, ...previous]);
    notify(`«${track.title}» добавлен в загрузки`, 'info');
    try {
      const item = await requestDownload(track, settings.downloadFormat, kind);
      setDownloads(previous => previous.map(download => download.id === id ? item : download));
      if (item.status === 'completed') notify(`«${track.title}» сохранён на устройстве`);
      else if (item.status === 'error') notify(item.error || 'Не удалось скачать трек', 'error');
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Не удалось скачать трек';
      setDownloads(previous => previous.map(item => item.id === id ? { ...item, status: 'error', error: message } : item));
      notify(message, 'error');
    }
  }, [downloads, cacheTrack, settings.downloadFormat, notify]);
  const cancelTrackDownload = useCallback(async (id: string) => {
    try {
      await cancelDownload(id);
      setDownloads(previous => previous.map(item => item.id === id ? { ...item, status: 'cancelled' } : item));
      notify('Загрузка отменена', 'info');
    } catch (error) { notify(error instanceof Error ? error.message : 'Не удалось отменить загрузку', 'error'); }
  }, [notify]);

  useEffect(() => {
    const native = desktop();
    if (!native) {
      void getRpcStatus().then(setRpcStatus);
      return;
    }
    void native.getSettings().then(partial => setSettings(previous => ({ ...previous, ...partial })));
    void native.getAuthStatus().then(setUser);
    const unsubAuth = native.onAuthChanged(setUser);
    const unsubRpc = native.onRpcChanged?.(setRpcStatus);
    const unsubDownloads = native.onDownloadChanged(item => setDownloads(previous => {
      const index = previous.findIndex(download => download.id === item.id || (download.trackId === item.trackId && download.status !== 'completed'));
      return index < 0 ? [item, ...previous] : previous.map((download, i) => i === index ? item : download);
    }));
    const unsubLibrary = native.onDownloadLibraryChanged?.(items => setDownloads(items));
    return () => { unsubAuth(); unsubDownloads(); unsubRpc?.(); unsubLibrary?.(); };
  }, []);

  useEffect(() => {
    void getDownloads().then(items => setDownloads(items));
    // Sync watched folder with the client's actual download directory and pick up any files dropped there.
    void scanDownloadsFolder().then(result => {
      if (Array.isArray(result.downloads)) setDownloads(result.downloads);
      if (result.directory) setSettings(previous => previous.downloadDirectory === result.directory ? previous : { ...previous, downloadDirectory: result.directory });
    }).catch(() => {});
  }, []);

  useEffect(() => {
    if (!downloads.some(item => ['queued', 'downloading'].includes(item.status)) || desktop()) return;
    const timer = window.setInterval(() => { void getDownloads().then(items => { if (items.length) setDownloads(items); }); }, 1500);
    return () => window.clearInterval(timer);
  }, [downloads]);

  useEffect(() => {
    for (const item of downloads) {
      if (item.status === 'completed' && !completedDownloads.current.has(item.id)) {
        completedDownloads.current.add(item.id);
        if (!item.discovered) notify(`«${item.title}» готов к прослушиванию офлайн`);
      }
    }
  }, [downloads, notify]);

  useEffect(() => { writeStorage('playlists', playlists); }, [playlists]);
  useEffect(() => { writeStorage('liked', likedIds); }, [likedIds]);
  useEffect(() => { writeStorage('history', historyIds); }, [historyIds]);
  useEffect(() => { writeStorage('has-played', hasPlayed); }, [hasPlayed]);
  useEffect(() => { writeStorage('saved-albums', savedAlbumIds); }, [savedAlbumIds]);
  useEffect(() => { writeStorage('library-tracks', libraryTracks); }, [libraryTracks]);
  useEffect(() => { writeStorage('settings', settings); }, [settings]);
  useEffect(() => { writeStorage('downloads', downloads.filter(item => !item.discovered && (!item.id.startsWith('download-') || item.status === 'completed'))); }, [downloads]);

  useEffect(() => {
    const query = searchQuery.trim();
    if (query.length < 2) { setSearchResults([]); setSearchPlaylists([]); setSearchLoading(false); setSearchOnline(true); setSearchError(''); return; }
    setSearchLoading(true);
    const timer = window.setTimeout(() => {
      void searchMusic(query).then(result => {
        setSearchResults(result.tracks); setSearchPlaylists(result.playlists); setSearchOnline(result.online); setSearchError(result.error || ''); setSearchLoading(false);
      });
    }, 450);
    return () => window.clearTimeout(timer);
  }, [searchQuery]);

  const refreshRecommendations = useCallback(async () => {
    if (!user.loggedIn || !desktop()?.getRecommendations) { setRecommendationTracks([]); return; }
    setRecommendationsLoading(true);
    try {
      const result = await fetchRecommendations();
      setRecommendationTracks(result.tracks);
      if (result.tracks.length) setLibraryTracks(previous => {
        const all = [...result.tracks, ...previous];
        return all.filter((track, index) => all.findIndex(item => item.id === track.id) === index);
      });
    } finally { setRecommendationsLoading(false); }
  }, [user.loggedIn]);

  useEffect(() => {
    if (user.loggedIn) void refreshRecommendations();
    else { setRecommendationTracks([]); setRecommendationsLoading(false); }
  }, [user.loggedIn, refreshRecommendations]);

  useEffect(() => {
    if (lastRecorded.current === player.currentTrack.id) return;
    lastRecorded.current = player.currentTrack.id;
    setHasPlayed(true);
    cacheTrack(player.currentTrack);
    setHistoryIds(previous => [player.currentTrack.id, ...previous.filter(id => id !== player.currentTrack.id)].slice(0, 100));
  }, [player.currentTrack, cacheTrack]);

  useEffect(() => {
    const media = window.matchMedia('(prefers-color-scheme: light)');
    const applyTheme = () => {
      const theme = settings.theme === 'system' ? (media.matches ? 'light' : 'dark') : settings.theme;
      document.documentElement.dataset.theme = theme;
      document.documentElement.dataset.palette = settings.palette || 'lavender';
      document.documentElement.dataset.motion = settings.reduceMotion ? 'reduced' : 'full';
      document.documentElement.style.colorScheme = theme;
      document.querySelector('meta[name="theme-color"]')?.setAttribute('content', theme === 'light' ? '#f6f2fa' : '#10141c');
    };
    applyTheme(); media.addEventListener('change', applyTheme);
    return () => media.removeEventListener('change', applyTheme);
  }, [settings.theme, settings.palette, settings.reduceMotion]);

  // In desktop the native bridge is the single source of truth for playback Presence
  // (main pushes every playback change straight to Discord). React only updates RPC settings
  // there so a stale renderer snapshot can never overwrite a freshly changed track.
  useEffect(() => {
    const native = desktop();
    if (!native) return;
    void native.setRpcSettings(settings.rpcEnabled, settings.rpcClientId, settings.showPaused).then(setRpcStatus).catch(() => {});
  }, [settings.rpcEnabled, settings.rpcClientId, settings.showPaused]);

  useEffect(() => {
    if (desktop()) return;
    const sendPresence = () => {
      const state = { track: playerRef.current.currentTrack, isPlaying: playerRef.current.isPlaying, position: playerRef.current.position, duration: playerRef.current.duration, volume: playerRef.current.volume };
      void fetch('/api/rpc', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ state, enabled: settings.rpcEnabled, clientId: settings.rpcClientId, showPaused: settings.showPaused }) })
        .then(response => response.ok ? response.json() : null).then(status => { if (status) setRpcStatus(status); }).catch(() => {});
    };
    sendPresence();
    const timer = player.isPlaying ? window.setInterval(sendPresence, 20000) : undefined;
    return () => window.clearInterval(timer);
  }, [player.currentTrack, player.isPlaying, settings.rpcEnabled, settings.rpcClientId, settings.showPaused]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement;
      const typing = target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable;
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        document.querySelector<HTMLInputElement>('#global-search')?.focus();
        return;
      }
      if (event.key === 'Escape') { closeModalRef.current(); setSidebarOpen(false); return; }
      if (typing || modal?.kind === 'login' || modal?.kind === 'createPlaylist') return;
      if (event.code === 'Space') { event.preventDefault(); playerRef.current.togglePlay(); }
      else if (event.key === 'ArrowRight' && event.ctrlKey) { event.preventDefault(); playerRef.current.next(); }
      else if (event.key === 'ArrowLeft' && event.ctrlKey) { event.preventDefault(); playerRef.current.previous(); }
      else if (event.key.toLowerCase() === 'm' && !event.ctrlKey && !event.metaKey) playerRef.current.toggleMute();
      else if (event.key.toLowerCase() === 'l' && !event.ctrlKey && !event.metaKey) {
        const track = playerRef.current.currentTrack; setLikedIds(previous => previous.includes(track.id) ? previous.filter(id => id !== track.id) : [...previous, track.id]);
      }
      else if (event.key.toLowerCase() === 'q' && !event.ctrlKey && !event.metaKey) setNowPlayingView(previous => previous === 'queue' ? 'art' : 'queue');
      else if (event.key === '/') { event.preventDefault(); document.querySelector<HTMLInputElement>('#global-search')?.focus(); }
      else if (event.key === '?') setModal({ kind: 'shortcuts' });
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [modal?.kind]);

  useEffect(() => () => {
    toastTimers.current.forEach(timer => clearTimeout(timer));
    localObjectUrls.current.forEach(url => URL.revokeObjectURL(url));
    if (modalCloseTimer.current) clearTimeout(modalCloseTimer.current);
  }, []);

  const value: AppContextValue = {
    page, navigate, selectedCollectionId, openCollection, playlists, createPlaylist, addToPlaylist, removeFromPlaylist, deletePlaylist, editPlaylist, renamePlaylist,
    likedIds, toggleLike, historyIds, hasPlayed, isDemoHistory: !hasPlayed && !user.loggedIn, clearHistory, savedAlbumIds, toggleSaveAlbum, saveFeatured, isFeaturedSaved,
    knownTracks, findKnownTrack, libraryTracks, youtubeTracks, youtubePlaylists, localTracks, importLocalFiles, recommendationTracks, recommendationsLoading, refreshRecommendations, libraryLoading, syncYoutubeLibrary, cacheRemotePlaylistTracks,
    user, authLoading, signIn, signOut, settings, updateSettings, setTheme, rpcStatus, connectRpc, player,
    searchQuery, setSearchQuery, submitSearch, searchResults, searchPlaylists, searchLoading, searchOnline, searchError,
    downloads, downloadTrack, cancelTrackDownload, modal, modalClosing, openModal, showTrackMenu, closeModal,
    mixes, wave, startWave, loadMoreWave: ensureWaveMore, stopWave, toggleWave, importYoutubeCollection, mixImportLoading,
    nowPlayingView, setNowPlayingView, sidebarOpen, setSidebarOpen, showNowPlaying, setShowNowPlaying,
    notify, dismissToast, toasts, openExternal,
  };

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

export function useApp(): AppContextValue {
  const value = useContext(AppContext);
  if (!value) throw new Error('useApp must be used inside AppProvider');
  return value;
}

export function getCollection(id: string, playlists: Playlist[], mixes: Playlist[] = []): Playlist | undefined {
  const playlist = playlists.find(item => item.id === id) || mixes.find(item => item.id === id);
  if (playlist) return playlist;
  if (id === FEATURED_PLAYLIST.id) return FEATURED_PLAYLIST;
  const album = ALBUMS.find(item => item.id === id);
  if (album) return { id: album.id, title: album.title, description: album.description || '', cover: album.cover, trackIds: album.trackIds, color: album.color, icon: 'wave', isCustom: false };
  return undefined;
}
