export interface Track {
  id: string;
  title: string;
  artist: string;
  album: string;
  cover: string;
  videoId: string;
  duration: number;
  previewUrl?: string;
  audioUrl?: string;
  isPreview?: boolean;
  accent?: string;
  localItemId?: string;
}

export interface Album {
  id: string;
  title: string;
  artist: string;
  cover: string;
  trackIds: string[];
  description?: string;
  color?: string;
  kind?: 'album' | 'playlist';
}

export interface Playlist {
  id: string;
  title: string;
  description: string;
  cover?: string;
  trackIds: string[];
  color?: string;
  icon?: 'moon' | 'wave' | 'sparkles' | 'car';
  isCustom?: boolean;
  kind?: 'album' | 'playlist';
  source?: 'local' | 'youtube' | 'mix';
}

export interface User {
  name: string;
  email?: string;
  avatar?: string;
}

export interface AuthStatus {
  loggedIn: boolean;
  user: User | null;
  native: boolean;
  error?: string;
}

export interface PlaybackState {
  track: Track | null;
  isPlaying: boolean;
  position: number;
  duration: number;
  volume: number;
  error?: string;
  ended?: boolean;
  revision?: number;
}

export interface RpcStatus {
  enabled: boolean;
  connected: boolean;
  clientIdConfigured: boolean;
  error?: string;
  username?: string;
}

export type DownloadStatus = 'queued' | 'downloading' | 'completed' | 'error' | 'cancelled';

export interface DownloadItem {
  id: string;
  trackId: string;
  title: string;
  artist: string;
  cover: string;
  progress: number;
  status: DownloadStatus;
  createdAt: number;
  filePath?: string;
  url?: string;
  error?: string;
  format: string;
  isPreview?: boolean;
  duration?: number;
  discovered?: boolean;
  album?: string;
}

export type AppTheme = 'dark' | 'light' | 'system';
export type PaletteId = 'lavender' | 'ocean' | 'mint' | 'rose' | 'amber' | 'sunset' | 'crimson' | 'mono';

export interface AppSettings {
  theme: AppTheme;
  palette: PaletteId;
  rpcEnabled: boolean;
  rpcClientId: string;
  showPaused: boolean;
  downloadFormat: 'auto' | 'mp3' | 'm4a';
  downloadDirectory?: string;
  reduceMotion: boolean;
  sidebarCollapsed: boolean;
  playbackSource: 'preview' | 'youtube';
}

export interface WaveRequest {
  videoId?: string;
  title?: string;
  artist?: string;
  continuation?: string;
  excludeIds?: string[];
}

export interface WaveBatch {
  tracks: Track[];
  continuation: string;
  source: string;
}

export type LibraryKind = 'liked' | 'playlists' | 'history';

export interface DesktopBridge {
  isDesktop: true;
  platform?: string;
  login(): Promise<AuthStatus>;
  logout(): Promise<AuthStatus>;
  getAuthStatus(): Promise<AuthStatus>;
  search(query: string): Promise<{ tracks: Track[]; playlists: Playlist[] }>;
  getRecommendations?(): Promise<{ tracks: Track[]; error?: string }>;
  getLibrary(kind: LibraryKind): Promise<{ tracks: Track[]; playlists?: Playlist[]; error?: string }>;
  getPlaylist?(id: string): Promise<{ tracks: Track[]; playlist?: Playlist; error?: string }>;
  getWaveBatch?(payload: WaveRequest): Promise<WaveBatch>;
  play(track: Track): Promise<{ mode: 'youtube' | 'local'; error?: string }>;
  pause(): Promise<void>;
  resume(): Promise<void>;
  seek(position: number): Promise<void>;
  setVolume(volume: number): Promise<void>;
  getPlayback(): Promise<PlaybackState>;
  getRpcStatus(): Promise<RpcStatus>;
  setRpcSettings(enabled: boolean, clientId: string, showPaused: boolean): Promise<RpcStatus>;
  updatePresence(state: PlaybackState, enabled: boolean, clientId: string, showPaused: boolean): Promise<RpcStatus>;
  download(track: Track, format?: 'auto' | 'mp3' | 'm4a', kind?: 'full' | 'preview'): Promise<DownloadItem>;
  getDownloads(): Promise<DownloadItem[]>;
  cancelDownload(id: string): Promise<void>;
  scanDownloadsFolder?(): Promise<{ directory: string; downloads: DownloadItem[] }>;
  openDownloadFolder?(): Promise<boolean>;
  convertLocalDownload?(id: string): Promise<{ url: string; duration: number }>;
  onDownloadLibraryChanged?(callback: (items: DownloadItem[]) => void): () => void;
  getSettings(): Promise<Partial<AppSettings>>;
  setSettings(settings: Partial<AppSettings>): Promise<void>;
  chooseDownloadDirectory(): Promise<string | null>;
  revealFile(path: string): Promise<void>;
  openExternal(url: string): Promise<void>;
  onAuthChanged(callback: (status: AuthStatus) => void): () => void;
  onPlaybackChanged(callback: (state: PlaybackState) => void): () => void;
  onPlaybackTrackEnded?(callback: (state: PlaybackState) => void): () => void;
  onDownloadChanged(callback: (item: DownloadItem) => void): () => void;
  syncLocalPlayback?(state: PlaybackState): Promise<PlaybackState>;
  onLocalPlaybackCommand?(callback: (command: { type: 'pause' | 'resume' | 'seek' | 'volume'; position?: number; volume?: number }) => void): () => void;
  onRpcChanged?(callback: (status: RpcStatus) => void): () => void;
  minimizeWindow?(): Promise<void>;
  toggleMaximizeWindow?(): Promise<void>;
  closeWindow?(): Promise<void>;
  getWindowState?(): Promise<{ maximized: boolean; minimized: boolean; focused: boolean }>;
  onWindowStateChanged?(callback: (state: { maximized: boolean; minimized: boolean; focused: boolean }) => void): () => void;
  getUiState?(): Promise<Record<string, unknown>>;
  setUiState?(key: string, value: unknown): Promise<void>;
}

export type Page = 'home' | 'search' | 'library' | 'liked' | 'history' | 'downloads' | 'playlist' | 'settings';
export type ModalKind = 'login' | 'playlist' | 'createPlaylist' | 'rpc' | 'track' | 'fullPlayer' | 'shortcuts' | 'about' | null;

declare global {
  interface Window {
    smoothDesktop?: DesktopBridge;
  }
}
