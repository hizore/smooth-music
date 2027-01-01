import { useCallback, useEffect, useRef, useState } from 'react';
import type { AppSettings, PlaybackState, Track } from '../types';
import { CURRENT_TRACK, INITIAL_QUEUE, TRACKS, tracksByIds } from '../data/catalog';
import { clamp, readStorage, resolveAudioSource, writeStorage } from '../lib/utils';
import { desktop, convertLocalDownload } from '../lib/api';

export interface YouTubePlayer {
  playVideo(): void;
  pauseVideo(): void;
  loadVideoById(id: string): void;
  seekTo(seconds: number, allowSeekAhead: boolean): void;
  setVolume(volume: number): void;
  getCurrentTime(): number;
  getDuration(): number;
  getPlayerState(): number;
  destroy(): void;
}

interface YouTubeApi {
  Player: new (element: HTMLElement, options: {
    width: string; height: string;
    playerVars: Record<string, string | number>;
    events: {
      onReady: () => void;
      onStateChange: (event: { data: number }) => void;
      onError: (event: { data: number }) => void;
    };
  }) => YouTubePlayer;
}

type PlayerSource = 'audio' | 'youtube' | 'native' | null;
export type RepeatMode = 'off' | 'all' | 'one';
let youtubeApiPromise: Promise<YouTubeApi> | null = null;

function loadYouTubeApi(): Promise<YouTubeApi> {
  if (youtubeApiPromise) return youtubeApiPromise;
  youtubeApiPromise = new Promise((resolve, reject) => {
    const youtubeWindow = window as Window & { YT?: YouTubeApi; onYouTubeIframeAPIReady?: () => void };
    if (youtubeWindow.YT?.Player) { resolve(youtubeWindow.YT); return; }
    const previous = youtubeWindow.onYouTubeIframeAPIReady;
    youtubeWindow.onYouTubeIframeAPIReady = () => { previous?.(); if (youtubeWindow.YT) resolve(youtubeWindow.YT); };
    const script = document.createElement('script');
    script.src = 'https://www.youtube.com/iframe_api';
    script.onerror = () => { youtubeApiPromise = null; reject(new Error('Не удалось подключиться к YouTube. Проверьте подключение к интернету.')); };
    const timeout = window.setTimeout(() => { youtubeApiPromise = null; reject(new Error('YouTube не ответил вовремя. Попробуйте ещё раз.')); }, 15000);
    const finish = youtubeWindow.onYouTubeIframeAPIReady;
    youtubeWindow.onYouTubeIframeAPIReady = () => { window.clearTimeout(timeout); finish?.(); if (youtubeWindow.YT) resolve(youtubeWindow.YT); };
    document.head.appendChild(script);
  });
  return youtubeApiPromise;
}

export function usePlayback(settings: AppSettings, notify: (message: string, type?: 'success' | 'error' | 'info') => void, waveBridge?: { current: { isActive: () => boolean; ensureMore: () => Promise<Track[]> } }) {
  const savedTrack = readStorage<string>('current-track-id', CURRENT_TRACK.id);
  const savedCurrent = readStorage<Track | null>('current-track', null);
  const savedQueue = readStorage<string[]>('queue', []);
  const savedQueueTracks = readStorage<Track[]>('queue-tracks', []);
  const validTrack = (track: Track | null) => track && typeof track.id === 'string' && typeof track.title === 'string' && typeof track.cover === 'string';
  const [currentTrack, setCurrentTrack] = useState<Track>(() => validTrack(savedCurrent) ? savedCurrent! : TRACKS.find(track => track.id === savedTrack) || CURRENT_TRACK);
  const [queue, setQueue] = useState<Track[]>(() => Array.isArray(savedQueueTracks) && savedQueueTracks.length && savedQueueTracks.every(validTrack) ? savedQueueTracks : savedQueue.length ? tracksByIds(savedQueue) : INITIAL_QUEUE);
  const [isPlaying, setIsPlaying] = useState(false);
  const [position, setPosition] = useState(0);
  const [duration, setDuration] = useState(currentTrack.duration || 236);
  const [volume, setVolumeState] = useState(() => readStorage('volume', 0.68));
  const [muted, setMuted] = useState(false);
  const [shuffle, setShuffle] = useState(false);
  const [repeat, setRepeat] = useState<RepeatMode>('off');
  const [isPreview, setIsPreview] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const youtubeRef = useRef<YouTubePlayer | null>(null);
  const sourceRef = useRef<PlayerSource>(null);
  const startedRef = useRef(false);
  const settingsRef = useRef(settings);
  const notifyRef = useRef(notify);
  const currentRef = useRef(currentTrack);
  const queueRef = useRef(queue);
  const playingRef = useRef(isPlaying);
  const positionRef = useRef(position);
  const durationRef = useRef(duration);
  const volumeRef = useRef(volume);
  const shuffleRef = useRef(shuffle);
  const repeatRef = useRef(repeat);
  const advanceRef = useRef<(direction: number, ended?: boolean) => void>(() => {});
  const fallbackRef = useRef<(track: Track, preview: boolean) => void>(() => {});
  const playYoutubeRef = useRef<(track: Track) => Promise<void>>(async () => {});
  const nativeEventRef = useRef<((state: PlaybackState) => void) | null>(null);
  const expectedAudioSrcRef = useRef('');
  const localRevisionRef = useRef(0);
  const lastEndedRef = useRef({ id: '', at: 0 });
  const endedAdvanceRef = useRef<() => void>(() => {});
  settingsRef.current = settings;
  notifyRef.current = notify;
  currentRef.current = currentTrack;
  queueRef.current = queue;
  playingRef.current = isPlaying;
  positionRef.current = position;
  durationRef.current = duration;
  volumeRef.current = volume;
  shuffleRef.current = shuffle;
  repeatRef.current = repeat;

  const updateVolume = useCallback((value: number) => {
    const next = clamp(value, 0, 1);
    setVolumeState(next);
    setMuted(next === 0);
    writeStorage('volume', next);
    if (audioRef.current) audioRef.current.volume = next;
    youtubeRef.current?.setVolume(next * 100);
    if (sourceRef.current === 'native') void desktop()?.setVolume(next);
  }, []);

  const convertingLocalRef = useRef<string | null>(null);
  const tryLocalConversionRef = useRef<(track: Track) => boolean>(() => false);
  // Returns true when conversion is already running or has just been started for this track,
  // so callers never show a premature playback-error toast while FFmpeg is preparing audio.
  const tryLocalConversion = useCallback((track: Track): boolean => {
    const localId = track.localItemId;
    const audio = audioRef.current;
    if (!localId || !audio || currentRef.current.id !== track.id) return false;
    if (convertingLocalRef.current === localId) return true;
    convertingLocalRef.current = localId;
    setIsLoading(true);
    void convertLocalDownload(localId).then(converted => {
      if (sourceRef.current !== 'audio' || currentRef.current.id !== track.id || !audioRef.current) return;
      const targetAudio = audioRef.current;
      const nextTrack = { ...currentRef.current, audioUrl: converted.url, duration: converted.duration || currentRef.current.duration };
      currentRef.current = nextTrack;
      setCurrentTrack(nextTrack);
      if (converted.duration > 0) { setDuration(converted.duration); durationRef.current = converted.duration; }
      const resolved = new URL(converted.url, window.location.href).href;
      expectedAudioSrcRef.current = resolved;
      targetAudio.src = resolved;
      targetAudio.currentTime = 0;
      targetAudio.volume = volumeRef.current;
      void targetAudio.play().catch(() => {
        if (targetAudio.src !== expectedAudioSrcRef.current) return;
        setIsLoading(false); setIsPlaying(false); playingRef.current = false;
        notifyRef.current('Не удалось включить этот аудиофайл.', 'error');
      });
    }).catch(() => {
      if (currentRef.current.id !== track.id) return;
      setIsPlaying(false); setIsLoading(false); playingRef.current = false;
      notifyRef.current('Не удалось декодировать этот аудиофайл.', 'error');
    });
    return true;
  }, []);
  tryLocalConversionRef.current = tryLocalConversion;
  const playLocal = useCallback((track: Track, preview: boolean) => {
    const audio = audioRef.current;
    const url = resolveAudioSource(track, preview);
    convertingLocalRef.current = null;
    if (!audio || !url) {
      setIsLoading(false);
      notifyRef.current('Для этого трека нет доступного аудио. Откройте его в YouTube Music.', 'error');
      return;
    }
    const resolvedUrl = new URL(url, window.location.href).href;
    expectedAudioSrcRef.current = resolvedUrl;
    localRevisionRef.current += 1;
    const revision = localRevisionRef.current;
    youtubeRef.current?.pauseVideo();
    sourceRef.current = 'audio';
    currentRef.current = track;
    positionRef.current = 0;
    playingRef.current = false;
    setCurrentTrack(track);
    setPosition(0);
    setIsPreview(preview);
    setIsLoading(true);
    // Tell the native bridge immediately which local track is now active, before play() resolves.
    if (desktop()?.syncLocalPlayback) {
      void desktop()!.syncLocalPlayback!({
        track: { ...track, isPreview: preview }, isPlaying: false, position: 0,
        duration: track.duration || 0, volume: volumeRef.current, revision,
      }).catch(() => {});
    }
    pendingSeekRef.current = null;
    audio.src = resolvedUrl;
    audio.volume = volumeRef.current;
    audio.currentTime = 0;
    void audio.play().then(() => {
      if (audio.src !== expectedAudioSrcRef.current) return;
      setIsPlaying(true);
      playingRef.current = true;
      setIsLoading(false);
    }).catch(() => {
      if (audio.src !== expectedAudioSrcRef.current) return;
      // Local folder files that Chromium cannot decode are converted to AAC/M4A first — stay silent meanwhile.
      if (track.localItemId && tryLocalConversionRef.current(track)) return;
      setIsLoading(false);
      setIsPlaying(false);
      playingRef.current = false;
      notifyRef.current('Не удалось включить звук. Нажмите «Воспроизвести» ещё раз.', 'error');
    });
  }, []);
  fallbackRef.current = playLocal;

  const playYoutube = useCallback(async (track: Track) => {
    if (!track.videoId) throw new Error('У этого трека нет YouTube-идентификатора.');
    audioRef.current?.pause();
    sourceRef.current = 'youtube';
    setIsPreview(false);
    setIsLoading(true);
    const api = await loadYouTubeApi();
    if (!youtubeRef.current) {
      const host = document.createElement('div');
      host.id = 'smooth-youtube-player';
      host.setAttribute('aria-hidden', 'true');
      document.body.appendChild(host);
      await new Promise<void>((resolve, reject) => {
        try {
          youtubeRef.current = new api.Player(host, {
            width: '320', height: '180',
            playerVars: { autoplay: 1, controls: 0, playsinline: 1, origin: window.location.origin, rel: 0 },
            events: {
              onReady: () => { youtubeRef.current?.setVolume(volumeRef.current * 100); resolve(); },
              onStateChange: event => {
                if (event.data === 1) {
                  setIsPlaying(true); setIsLoading(false);
                  const value = youtubeRef.current?.getDuration() || 0;
                  if (value > 0) setDuration(value);
                } else if (event.data === 2) { setIsPlaying(false); setIsLoading(false); }
                else if (event.data === 3) { setIsLoading(true); }
                else if (event.data === 0) { setIsPlaying(false); advanceRef.current(1, true); }
              },
              onError: () => {
                setIsPlaying(false); setIsLoading(false);
                const fallback = currentRef.current.previewUrl;
                if (fallback) {
                  fallbackRef.current(currentRef.current, true);
                  notifyRef.current('YouTube ограничил воспроизведение. Включён короткий предпросмотр.', 'info');
                } else {
                  notifyRef.current('YouTube не разрешил воспроизведение. Попробуйте открыть трек в YouTube Music.', 'error');
                }
                reject(new Error('YouTube playback unavailable'));
              },
            },
          });
        } catch (error) { reject(error); }
      });
    }
    const youtubePlayer = youtubeRef.current;
    if (!youtubePlayer) throw new Error('Не удалось подключить YouTube.');
    youtubePlayer.setVolume(volumeRef.current * 100);
    youtubePlayer.loadVideoById(track.videoId);
    youtubePlayer.playVideo();
  }, []);
  playYoutubeRef.current = playYoutube;

  const playTrack = useCallback(async (track: Track, newQueue?: Track[]) => {
    if (!track) return;
    // Invalidate previous local audio callbacks immediately so async pause/timeupdate events
    // from the outgoing source cannot overwrite the incoming track's state.
    expectedAudioSrcRef.current = '';
    sourceRef.current = null;
    startedRef.current = true;
    setCurrentTrack(track);
    setPosition(0);
    setDuration(track.duration || 0);
    setIsPlaying(false);
    setIsLoading(true);
    setIsPreview(false);
    if (newQueue?.length) { setQueue(newQueue); queueRef.current = newQueue; }
    else setQueue(previous => {
      const nextQueue = previous.some(item => item.id === track.id) ? previous : [...previous, track];
      queueRef.current = nextQueue;
      return nextQueue;
    });
    currentRef.current = track;
    positionRef.current = 0;
    durationRef.current = track.duration || 0;
    playingRef.current = false;
    audioRef.current?.pause();
    youtubeRef.current?.pauseVideo();
    try {
      if (desktop() && track.audioUrl) {
        playLocal(track, false);
        return;
      }
      if (desktop()) {
        const result = await desktop()!.play(track);
        if (result.error) throw new Error(result.error);
        sourceRef.current = result.mode === 'youtube' ? 'native' : 'audio';
        if (result.mode === 'local') playLocal(track, !track.audioUrl || Boolean(track.isPreview));
        else setIsPreview(false);
      } else if ((settingsRef.current.playbackSource === 'youtube' || !track.previewUrl) && track.videoId) {
        try { await playYoutubeRef.current(track); }
        catch (error) {
          if (!track.previewUrl) throw error;
          fallbackRef.current(track, true);
          notifyRef.current('Полное воспроизведение недоступно. Включён короткий предпросмотр.', 'info');
        }
      } else {
        playLocal(track, Boolean(track.isPreview));
      }
    } catch (error) {
      setIsLoading(false);
      setIsPlaying(false);
      if (track.previewUrl && !desktop() && sourceRef.current !== 'audio') {
        fallbackRef.current(track, true);
        notifyRef.current('Полное воспроизведение недоступно. Включён короткий предпросмотр.', 'info');
      } else notifyRef.current(error instanceof Error ? error.message : 'Не удалось включить трек.', 'error');
    }
  }, [playLocal]);

  const advance = useCallback((direction: number, ended = false) => {
    if (ended && repeatRef.current === 'one') {
      if (audioRef.current && sourceRef.current === 'audio') { audioRef.current.currentTime = 0; void audioRef.current.play(); }
      else if (youtubeRef.current && sourceRef.current === 'youtube') { youtubeRef.current.seekTo(0, true); youtubeRef.current.playVideo(); }
      else if (sourceRef.current === 'native') { void desktop()?.seek(0); void desktop()?.resume(); }
      return;
    }
    const items = queueRef.current;
    if (!items.length) return;
    let nextIndex = items.findIndex(track => track.id === currentRef.current.id) + direction;
    if (shuffleRef.current && items.length > 1) {
      const available = items.filter(track => track.id !== currentRef.current.id);
      void playTrack(available[Math.floor(Math.random() * available.length)]);
      return;
    }
    if (nextIndex >= items.length) {
      if (waveBridge?.current.isActive() && (ended || direction > 0)) {
        void waveBridge.current.ensureMore().then(added => {
          const queue = queueRef.current;
          const index = queue.findIndex(track => track.id === currentRef.current.id);
          const nextItem = (index >= 0 && queue[index + 1]) || added[0];
          if (nextItem) void playTrack(nextItem);
        });
        return;
      }
      if (!ended || repeatRef.current === 'all') nextIndex = 0;
      else { setIsPlaying(false); return; }
    }
    if (nextIndex < 0) nextIndex = repeatRef.current === 'all' ? items.length - 1 : 0;
    void playTrack(items[nextIndex]);
  }, [playTrack]);
  advanceRef.current = advance;
  endedAdvanceRef.current = () => {
    const id = currentRef.current.id;
    const now = Date.now();
    if (lastEndedRef.current.id === id && now - lastEndedRef.current.at < 2500) return;
    lastEndedRef.current = { id, at: now };
    advanceRef.current(1, true);
  };

  const togglePlay = useCallback(() => {
    if (playingRef.current) {
      setIsPlaying(false);
      playingRef.current = false;
      if (sourceRef.current === 'audio') audioRef.current?.pause();
      if (sourceRef.current === 'youtube') youtubeRef.current?.pauseVideo();
      if (sourceRef.current === 'native') void desktop()?.pause();
    } else if (!startedRef.current) {
      void playTrack(currentRef.current);
    } else {
      setIsPlaying(true);
      playingRef.current = true;
      if (sourceRef.current === 'audio' && audioRef.current) void audioRef.current.play().catch(() => { setIsPlaying(false); notifyRef.current('Не удалось включить воспроизведение.', 'error'); });
      if (sourceRef.current === 'youtube') youtubeRef.current?.playVideo();
      if (sourceRef.current === 'native') void desktop()?.resume();
    }
  }, [playTrack]);

  const pendingSeekRef = useRef<number | null>(null);
  const seek = useCallback((seconds: number) => {
    const maxDuration = durationRef.current || currentRef.current.duration || 0;
    const next = maxDuration > 0 ? clamp(seconds, 0, maxDuration) : Math.max(0, seconds);
    setPosition(next);
    positionRef.current = next;
    if (sourceRef.current === 'audio' && audioRef.current?.src) {
      if (audioRef.current.readyState >= 1) {
        audioRef.current.currentTime = next;
      } else {
        // Metadata not ready yet: apply seek as soon as duration becomes known instead of dropping it.
        pendingSeekRef.current = next;
      }
    } else if (sourceRef.current === 'youtube') youtubeRef.current?.seekTo(next, true);
    else if (sourceRef.current === 'native') void desktop()?.seek(next);
  }, []);

  const toggleMute = useCallback(() => {
    if (muted) {
      setMuted(false);
      const next = volumeRef.current || 0.68;
      setVolumeState(next);
      if (audioRef.current) audioRef.current.volume = next;
      youtubeRef.current?.setVolume(next * 100);
      if (sourceRef.current === 'native') void desktop()?.setVolume(next);
    } else {
      setMuted(true);
      if (audioRef.current) audioRef.current.volume = 0;
      youtubeRef.current?.setVolume(0);
      if (sourceRef.current === 'native') void desktop()?.setVolume(0);
    }
  }, [muted]);

  const enqueue = useCallback((track: Track, next = false) => {
    setQueue(previous => {
      const filtered = previous.filter(item => item.id !== track.id);
      if (!next) return [...filtered, track];
      const index = filtered.findIndex(item => item.id === currentRef.current.id);
      return [...filtered.slice(0, index + 1), track, ...filtered.slice(index + 1)];
    });
  }, []);

  const removeFromQueue = useCallback((id: string) => setQueue(previous => previous.filter(track => track.id !== id)), []);
  const clearQueue = useCallback(() => setQueue([currentRef.current]), []);
  const setQueueTracks = useCallback((tracks: Track[]) => {
    queueRef.current = tracks;
    setQueue(tracks);
  }, []);
  const appendQueueTracks = useCallback((tracks: Track[]) => {
    if (!tracks.length) return;
    const seen = new Set(queueRef.current.map(item => item.videoId || item.id));
    const merged = [...queueRef.current];
    for (const track of tracks) {
      const key = track.videoId || track.id;
      if (!key || seen.has(key) || (track.videoId && seen.has(track.videoId))) continue;
      seen.add(key);
      if (track.videoId) seen.add(track.videoId);
      merged.push(track);
    }
    queueRef.current = merged;
    setQueue(merged);
  }, []);

  useEffect(() => {
    const audio = new Audio();
    audio.preload = 'metadata';
    audio.volume = volumeRef.current;
    audioRef.current = audio;
    const isCurrentAudio = () => Boolean(expectedAudioSrcRef.current && audio.src === expectedAudioSrcRef.current);
    const syncLocal = () => {
      if (sourceRef.current !== 'audio' || !desktop()?.syncLocalPlayback || !isCurrentAudio()) return;
      const actualDuration = Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : currentRef.current.isPreview ? 0 : currentRef.current.duration;
      void desktop()!.syncLocalPlayback!({ track: currentRef.current, isPlaying: playingRef.current, position: audio.currentTime || 0, duration: actualDuration, volume: audio.volume, revision: localRevisionRef.current }).catch(() => {});
    };
    audio.onloadedmetadata = () => {
      if (!isCurrentAudio()) return;
      if (pendingSeekRef.current !== null) {
        const target = Math.min(pendingSeekRef.current, Number.isFinite(audio.duration) ? audio.duration : pendingSeekRef.current);
        pendingSeekRef.current = null;
        audio.currentTime = Math.max(0, target);
        setPosition(audio.currentTime); positionRef.current = audio.currentTime;
      }
      if (Number.isFinite(audio.duration) && audio.duration > 0) { setDuration(audio.duration); durationRef.current = audio.duration; syncLocal(); }
    };
    let lastSync = 0;
    audio.ontimeupdate = () => {
      if (!isCurrentAudio()) return;
      setPosition(audio.currentTime); positionRef.current = audio.currentTime;
      if (Date.now() - lastSync > 1500) { lastSync = Date.now(); syncLocal(); }
    };
    audio.onplay = () => { if (!isCurrentAudio()) return; setIsPlaying(true); playingRef.current = true; setIsLoading(false); syncLocal(); };
    audio.onpause = () => { if (!isCurrentAudio()) return; setIsPlaying(false); playingRef.current = false; syncLocal(); };
    audio.onwaiting = () => { if (isCurrentAudio()) setIsLoading(true); };
    audio.onplaying = () => { if (!isCurrentAudio()) return; setIsPlaying(true); playingRef.current = true; setIsLoading(false); syncLocal(); };
    audio.onended = () => { if (!isCurrentAudio()) return; setIsPlaying(false); playingRef.current = false; syncLocal(); endedAdvanceRef.current(); };
    audio.onerror = () => {
      if (!audio.src || !isCurrentAudio()) return;
      // Local folder files with codecs Chromium cannot decode (WMA, APE, AC-3, AIFF...) are
      // transparently transcoded to AAC/M4A on our local backend and played without losing queue.
      const localId = currentRef.current.localItemId;
      if (localId && tryLocalConversionRef.current(currentRef.current)) return;
      setIsPlaying(false); setIsLoading(false); playingRef.current = false;
      notifyRef.current(localId ? 'Не удалось декодировать этот аудиофайл.' : 'Аудио недоступно. Попробуйте включить полный трек через YouTube.', 'error');
    };
    const native = desktop();
    let unsubPlayback: (() => void) | undefined;
    if (native) {
      const handleState = (state: PlaybackState) => {
        if (!state.track) return;
        // While local HTMLAudio owns playback, native mirror events for a previous track are stale.
        if (sourceRef.current === 'audio' && state.track.id !== currentRef.current.id) return;
        const localEvent = sourceRef.current === 'audio' && state.track.id === currentRef.current.id;
        if (!localEvent) sourceRef.current = 'native';
        startedRef.current = true;
        const oldTrackId = currentRef.current.id;
        if (state.track.id !== oldTrackId && state.track.title) { currentRef.current = state.track; setCurrentTrack(state.track); }
        setIsPreview(Boolean(state.track.isPreview));
        setIsPlaying(state.isPlaying);
        playingRef.current = state.isPlaying;
        setIsLoading(false);
        setPosition(state.position || 0);
        positionRef.current = state.position || 0;
        const nextDuration = localEvent ? state.duration || durationRef.current : state.duration || state.track.duration || 0;
        setDuration(nextDuration);
        durationRef.current = nextDuration;
        if (state.error) notifyRef.current(state.error, 'error');
        if (state.ended && oldTrackId === state.track.id) { endedAdvanceRef.current(); return; }
        if (state.duration > 0 && state.position >= state.duration - 1 && oldTrackId === state.track.id && !state.isPlaying) endedAdvanceRef.current();
      };
      nativeEventRef.current = handleState;
      unsubPlayback = native.onPlaybackChanged(handleState);
      const unsubTrackEnded = native.onPlaybackTrackEnded?.(state => {
        if (sourceRef.current !== 'audio' && (!state.track || state.track.id === currentRef.current.id)) endedAdvanceRef.current();
      });
      const unsubLocalCommand = native.onLocalPlaybackCommand?.(command => {
        if (sourceRef.current !== 'audio') return;
        if (command.type === 'pause') audio.pause();
        else if (command.type === 'resume') void audio.play().catch(() => {});
        else if (command.type === 'seek' && typeof command.position === 'number') {
          audio.currentTime = clamp(command.position, 0, audio.duration || currentRef.current.duration);
          setPosition(audio.currentTime); positionRef.current = audio.currentTime;
        } else if (command.type === 'volume' && typeof command.volume === 'number') {
          const next = clamp(command.volume, 0, 1);
          audio.volume = next; setVolumeState(next); setMuted(next === 0); writeStorage('volume', next);
        }
      });
      const originalUnsub = unsubPlayback;
      unsubPlayback = () => { originalUnsub(); unsubLocalCommand?.(); unsubTrackEnded?.(); };
      void native.getPlayback().then(handleState);
      void native.setVolume(volumeRef.current);
    }
    if ('mediaSession' in navigator) {
      const safeHandler = (action: MediaSessionAction, handler: MediaSessionActionHandler) => {
        try { navigator.mediaSession.setActionHandler(action, handler); } catch { /* Optional action unsupported */ }
      };
      safeHandler('play', () => {
        if (sourceRef.current === 'audio' && audioRef.current) void audioRef.current.play().catch(() => {});
        else void desktop()?.resume().catch(() => {});
      });
      safeHandler('pause', () => {
        if (sourceRef.current === 'audio') audioRef.current?.pause();
        else void desktop()?.pause().catch(() => {});
      });
      safeHandler('previoustrack', () => advanceRef.current(-1, false));
      safeHandler('nexttrack', () => advanceRef.current(1, false));
    }
    return () => {
      audio.pause(); audio.src = ''; unsubPlayback?.();
      youtubeRef.current?.destroy();
      if ('mediaSession' in navigator) {
        for (const action of ['play', 'pause', 'previoustrack', 'nexttrack'] as MediaSessionAction[]) {
          try { navigator.mediaSession.setActionHandler(action, null); } catch { /* Ignore */ }
        }
      }
    };
  }, []);

  // Publish local <audio> tracks to Windows/Smooth media controls so the system widget shows
  // the same track the app is actually playing (instead of stale hidden YouTube metadata).
  useEffect(() => {
    if (!('mediaSession' in navigator) || sourceRef.current !== 'audio') return;
    try {
      const artwork = currentTrack.cover ? [{ src: new URL(currentTrack.cover, window.location.href).href }] : [];
      navigator.mediaSession.metadata = new MediaMetadata({ title: currentTrack.title, artist: currentTrack.artist, album: currentTrack.album || 'Smooth Music', artwork });
      navigator.mediaSession.playbackState = isPlaying ? 'playing' : 'paused';
    } catch { /* Ignore artwork URL errors */ }
  }, [currentTrack, isPlaying]);

  useEffect(() => {
    if (sourceRef.current !== 'youtube' || !isPlaying) return;
    const timer = window.setInterval(() => {
      const player = youtubeRef.current;
      if (player) { const next = player.getCurrentTime(); setPosition(next); positionRef.current = next; }
    }, 500);
    return () => window.clearInterval(timer);
  }, [isPlaying]);

  useEffect(() => { writeStorage('current-track-id', currentTrack.id); writeStorage('current-track', currentTrack); }, [currentTrack]);
  useEffect(() => { writeStorage('queue', queue.map(track => track.id)); writeStorage('queue-tracks', queue); }, [queue]);

  return {
    currentTrack, queue, isPlaying, position, duration, volume, muted, shuffle, repeat, isPreview, isLoading,
    playTrack, togglePlay, seek, updateVolume, toggleMute, setShuffle, setRepeat,
    next: () => advance(1), previous: () => {
      if (positionRef.current > 4) seek(0);
      else advance(-1);
    },
    enqueue, removeFromQueue, clearQueue, setQueueTracks, appendQueueTracks,
    playQueueItem: (id: string) => { const track = queueRef.current.find(item => item.id === id); if (track) void playTrack(track); },
    playCollection: (tracks: Track[], index = 0) => { if (tracks.length) void playTrack(tracks[index] || tracks[0], tracks); },
  };
}
