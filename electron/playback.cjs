const { EventEmitter } = require('node:events');
const { finiteNumber, validateTrack, ServiceError, friendlyError } = require('./validation.cjs');
const { evaluate } = require('./evaluate.cjs');

const EMPTY_STATE = Object.freeze({ track: null, isPlaying: false, position: 0, duration: 0, volume: 0.72 });

function cloneState(state) {
  return { ...state, track: state.track ? { ...state.track } : null };
}

function playbackError(code, mediaCode) {
  if (code === 100) return 'Это видео удалено или недоступно на YouTube Music.';
  if (code === 101 || code === 150) return 'Владелец видео запретил его воспроизведение в стороннем проигрывателе. Попробуйте другой доступный трек.';
  if (code === 153) return 'YouTube Music отклонил настройки проигрывателя. Откройте приложение повторно и попробуйте ещё раз.';
  if (code === 5 || mediaCode === 3) return 'YouTube Music не смог декодировать аудио. Повторите воспроизведение.';
  if (mediaCode === 2) return 'Не удалось загрузить аудио YouTube Music. Проверьте интернет и попробуйте снова.';
  if (mediaCode === 4) return 'YouTube Music не предоставил поддерживаемый аудиопоток.';
  return '';
}

class NativePlayback extends EventEmitter {
  constructor(youtube, { validatePlayback, publicBaseUrl = 'http://localhost:5173', getPlaybackSource = () => 'youtube' } = {}) {
    super();
    this.youtube = youtube;
    this.validatePlayback = validatePlayback;
    this.publicBaseUrl = publicBaseUrl;
    this.getPlaybackSource = getPlaybackSource;
    this.state = { ...EMPTY_STATE };
    this.mode = 'youtube';
    this.localRevision = 0;
    this.endedNotified = false;
    this.requestId = 0;
    this.loading = false;
    this.pollBusy = false;
    this.seeking = false;
    this.closed = false;
    this.lastEmit = 0;
    this.lastEmittedState = '';
    this.timer = setInterval(() => this.tick().catch(() => {}), 450);
    this.timer.unref?.();
  }

  emitState(force = false) {
    const snapshot = cloneState(this.state);
    const signature = JSON.stringify({ ...snapshot, position: Math.floor(snapshot.position * 2) / 2 });
    if (force || signature !== this.lastEmittedState) {
      this.lastEmittedState = signature;
      this.lastEmit = Date.now();
      this.emit('change', snapshot);
    }
  }

  change(patch, force = false) {
    if (patch.error) patch = { ...patch, error: friendlyError(patch.error, 'Не удалось воспроизвести трек YouTube Music.') };
    this.state = { ...this.state, ...patch };
    this.youtube.currentPlaybackActive = this.loading || this.state.isPlaying;
    this.emitState(force);
  }

  inPageSnapshotScript(videoId) {
    return `(() => {
      const player = document.querySelector('ytmusic-player');
      const api = player?.playerApi;
      const video = player?.querySelector('video') || document.querySelector('video');
      let apiState = null, position = 0, duration = 0, volume = null, muted = false, currentVideoId = '', apiError = null;
      try {
        if (api?.getPlayerState) apiState = api.getPlayerState();
        if (api?.getCurrentTime) position = Number(api.getCurrentTime()) || 0;
        if (api?.getDuration) duration = Number(api.getDuration()) || 0;
        if (api?.getVolume) volume = Number(api.getVolume()) / 100;
        if (api?.isMuted) muted = Boolean(api.isMuted());
        if (api?.getVideoData) currentVideoId = api.getVideoData()?.video_id || '';
        if (api?.getError) apiError = api.getError();
      } catch {}
      if (video) {
        if (!position && Number.isFinite(video.currentTime)) position = video.currentTime;
        if (!duration && Number.isFinite(video.duration)) duration = video.duration;
        if (volume === null && Number.isFinite(video.volume)) volume = video.volume;
        muted = video.muted || muted;
      }
      return {
        hasPlayer: Boolean(player), hasApi: Boolean(api), hasVideo: Boolean(video),
        videoPaused: video ? video.paused : null, readyState: video?.readyState || 0,
        ended: video ? video.ended : apiState === 0,
        sourceLoaded: Boolean(video?.currentSrc || video?.src),
        apiState, position, duration, volume: muted ? 0 : volume,
        currentVideoId: typeof currentVideoId === 'string' ? currentVideoId : '',
        videoError: video?.error?.code || null, apiError,
        authRequired: /войд[ий].*(?:не бот|подтверд)|sign in.*(?:not a bot|confirm your age)/i.test((player?.innerText || document.querySelector('#movie_player')?.innerText || '').slice(0, 1200)),
        wantedVideoId: ${JSON.stringify(videoId || '')},
        host: location.hostname,
      };
    })()`;
  }

  async snapshot() {
    const window = this.youtube.getPlayerWindow();
    if (window.isDestroyed() || !window.webContents.getURL().startsWith('https://music.youtube.com')) return null;
    return evaluate(window, this.inPageSnapshotScript(this.state.track?.videoId), false, 2000);
  }

  applySnapshot(snapshot) {
    if (!snapshot || this.mode !== 'youtube' || !this.state.track || this.loading) return;
    // YouTube's internal radio queue can auto-advance between 450ms polls before video.ended is seen.
    // Treat that as the end of OUR track and stop the foreign video instead of ignoring snapshots forever.
    if (snapshot.currentVideoId && snapshot.currentVideoId !== this.state.track.videoId) {
      if (!this.endedNotified) {
        this.endedNotified = true;
        const duration = this.state.duration || this.state.track.duration || 0;
        this.change({ isPlaying: false, ended: true, position: duration }, true);
        this.emit('trackEnded', cloneState(this.state));
        void this.pause().catch(() => {});
      }
      return;
    }
    const naturallyEnded = Boolean(snapshot.ended || snapshot.apiState === 0);
    // Fallback transition signal: position jumped backwards far below the previous position
    // (another video started inside the official player before its video id was readable).
    const jumpedToStart = !this.seeking && this.state.position > 20 && snapshot.position + 8 < this.state.position;
    if (naturallyEnded || jumpedToStart) {
      if (!this.endedNotified) {
        this.endedNotified = true;
        const duration = Math.max(0, finiteNumber(snapshot.duration)) || this.state.duration || this.state.track.duration || 0;
        this.change({ isPlaying: false, position: duration, duration, ended: true, error: undefined }, true);
        this.emit('trackEnded', cloneState(this.state));
      }
      return;
    }
    const isPlaying = Boolean(snapshot.hasVideo && snapshot.sourceLoaded && snapshot.readyState >= 2 && !snapshot.videoPaused);
    const error = playbackError(snapshot.apiError, snapshot.videoError) || this.state.error;
    if (snapshot.position < (snapshot.duration || this.state.duration || 0) - 2) this.endedNotified = false;
    const patch = {
      isPlaying,
      position: Math.max(0, finiteNumber(snapshot.position)),
      duration: Math.max(0, finiteNumber(snapshot.duration)),
      volume: Math.max(0, Math.min(1, finiteNumber(snapshot.volume, this.state.volume))),
      ended: false,
      ...(error ? { error } : { error: undefined }),
    };
    this.change(patch);
  }

  async tick() {
    if (this.closed || this.pollBusy || this.mode !== 'youtube' || !this.state.track || this.loading) return;
    this.pollBusy = true;
    try { this.applySnapshot(await this.snapshot()); } finally { this.pollBusy = false; }
  }

  async loadViaApi(videoId, startSeconds = 0) {
    const window = this.youtube.getPlayerWindow();
    return evaluate(window, `(() => {
      const player = document.querySelector('ytmusic-player');
      const api = player?.playerApi;
      if (!api || typeof api.loadVideoById !== 'function') return false;
      try {
        api.loadVideoById({ videoId: ${JSON.stringify(videoId)}, startSeconds: ${Number(startSeconds) || 0} });
        api.setVolume(${Math.round(this.state.volume * 100)});
        if (api.unMute) api.unMute();
        if (api.playVideo) api.playVideo();
        return true;
      } catch { return false; }
    })()`, true);
  }

  async triggerPlay() {
    const window = this.youtube.getPlayerWindow();
    return evaluate(window, `(async () => {
      const player = document.querySelector('ytmusic-player');
      const api = player?.playerApi;
      const video = player?.querySelector('video') || document.querySelector('video');
      let error = '';
      try {
        if (api?.setVolume) api.setVolume(${Math.round(this.state.volume * 100)});
        if (api?.unMute) api.unMute();
        if (api?.playVideo) api.playVideo();
        if (video && video.paused && !video.ended) {
          video.muted = false;
          video.volume = ${this.state.volume};
          await video.play();
        } else if (video?.ended) { video.currentTime = 0; await video.play(); }
      } catch (cause) { error = String(cause?.message || cause); }
      return error;
    })()`, true);
  }

  async waitForPlayback(videoId, requestId, { timeout = 18_000, startSeconds = 0 } = {}) {
    const deadline = Date.now() + timeout;
    let attempt = 0;
    let lastSnapshot = null;
    while (Date.now() < deadline && requestId === this.requestId && !this.closed) {
      try {
        if (attempt % 3 === 0) await this.triggerPlay();
        const snapshot = await this.snapshot();
        lastSnapshot = snapshot;
        if (snapshot) {
          if (snapshot.authRequired) throw new ServiceError('YouTube Music просит подтвердить вход через Google. Нажмите «Войти» в приложении; после входа полный трек станет доступен.', 401, 'PLAYBACK_SIGN_IN_REQUIRED');
          const actualError = playbackError(snapshot.apiError, snapshot.videoError);
          if (actualError) throw new ServiceError(actualError, 502, 'PLAYBACK_FAILED');
          const correctVideo = !snapshot.currentVideoId || snapshot.currentVideoId === videoId;
          const expectedPosition = snapshot.position >= Math.max(0, startSeconds - 1);
          if (correctVideo && expectedPosition && snapshot.hasVideo && snapshot.sourceLoaded && snapshot.readyState >= 2 && snapshot.duration > 0 && !snapshot.videoPaused && !snapshot.ended) {
            return snapshot;
          }
          if (snapshot.currentVideoId && snapshot.currentVideoId !== videoId && attempt % 4 === 2) await this.loadViaApi(videoId, startSeconds);
          if (!snapshot.hasApi && attempt % 4 === 2) {
            const window = this.youtube.getPlayerWindow();
            await window.loadURL(`https://music.youtube.com/watch?v=${videoId}`);
          }
        }
      } catch (error) {
        if (error instanceof ServiceError) throw error;
        // The official page can replace its player while a track is loading. Retry within the bounded interval.
      }
      attempt += 1;
      await new Promise(resolve => setTimeout(resolve, 350));
    }
    if (requestId !== this.requestId) throw new ServiceError('Воспроизведение заменено другим треком.', 409, 'PLAYBACK_SUPERSEDED');
    if (lastSnapshot?.videoError || lastSnapshot?.apiError) throw new ServiceError(playbackError(lastSnapshot.apiError, lastSnapshot.videoError) || 'YouTube Music сообщил ошибку воспроизведения.', 502);
    if (lastSnapshot?.currentVideoId && lastSnapshot.currentVideoId !== videoId) throw new ServiceError('YouTube Music загрузил другой трек. Повторите воспроизведение.', 502);
    throw new ServiceError('YouTube Music не начал воспроизведение. Проверьте интернет; для ограниченных видео войдите в официальный аккаунт. Это видео также может быть недоступно.', 502, 'PLAYBACK_FAILED');
  }

  async play(trackValue) {
    let track;
    try { track = validateTrack(trackValue); }
    catch (error) { return { mode: 'youtube', error: error.message }; }
    if (this.getPlaybackSource() === 'preview' && track.previewUrl) {
      try { return await this.useLocal(track, { preview: true }); }
      catch (error) { return { mode: 'local', error: friendlyError(error) }; }
    }
    if (track.audioUrl && !track.isPreview) {
      try { return await this.useLocal(track); }
      catch (error) { return { mode: 'local', error: friendlyError(error) }; }
    }
    const requestId = ++this.requestId;
    this.loading = true;
    this.mode = 'youtube';
    this.localRevision = 0;
    this.endedNotified = false;
    this.change({ track, isPlaying: false, position: 0, duration: track.duration || 0, ended: false, error: undefined }, true);
    try {
      const window = await this.youtube.ensureLoaded();
      if (requestId !== this.requestId) return { mode: 'youtube', error: 'Воспроизведение заменено другим треком.' };
      // Stop the previous official player before requesting a different full-length video.
      await evaluate(window, `(() => {
        const player = document.querySelector('ytmusic-player');
        player?.playerApi?.pauseVideo?.();
        (player?.querySelector('video') || document.querySelector('video'))?.pause();
      })()`, false).catch(() => {});
      let snapshot;
      let apiLoaded = await this.loadViaApi(track.videoId);
      const currentId = (await this.snapshot().catch(() => null))?.currentVideoId;
      if (apiLoaded && (!currentId || currentId === track.videoId)) {
        try { snapshot = await this.waitForPlayback(track.videoId, requestId, { timeout: 4500 }); }
        catch (error) { if (error.code === 'PLAYBACK_SUPERSEDED') throw error; }
      }
      if (!snapshot) {
        await window.loadURL(`https://music.youtube.com/watch?v=${track.videoId}`);
        // This is the actual official full YouTube Music watch page, not a generated preview.
        await evaluate(window, `(() => {
          const config = window.ytcfg;
          const previous = config?.get?.('PLAYER_VARS') || {};
          if (config?.set) {
            config.set('VIDEO_ID', ${JSON.stringify(track.videoId)});
            config.set('PLAYER_VARS', { ...previous, video_id: ${JSON.stringify(track.videoId)}, autoplay: 1 });
          }
        })()`, true).catch(() => {});
        snapshot = await this.waitForPlayback(track.videoId, requestId);
      }
      if (requestId !== this.requestId) return { mode: 'youtube', error: 'Воспроизведение заменено другим треком.' };
      this.loading = false;
      this.applySnapshot(snapshot);
      this.change({ error: undefined }, true);
      return { mode: 'youtube' };
    } catch (error) {
      if (requestId !== this.requestId) return { mode: 'youtube', error: 'Воспроизведение заменено другим треком.' };
      this.loading = false;
      // An existing licensed short preview is an honest fallback, never a claim of full playback.
      if (track.previewUrl) {
        try { return await this.useLocal(track, { preview: true }); } catch { /* No usable local audio exists. */ }
      }
      this.change({ isPlaying: false, error: friendlyError(error, 'Не удалось включить полный трек YouTube Music.') }, true);
      return { mode: 'youtube', error: friendlyError(error, 'Не удалось включить полный трек YouTube Music.') };
    } finally {
      if (requestId === this.requestId) {
        this.loading = false;
        this.youtube.currentPlaybackActive = this.state.isPlaying;
      }
    }
  }

  async pause() {
    if (this.mode === 'local') { this.emit('localCommand', { type: 'pause' }); return; }
    if (!this.state.track) return;
    const window = this.youtube.getPlayerWindow();
    await evaluate(window, `(() => {
      const player = document.querySelector('ytmusic-player');
      player?.playerApi?.pauseVideo?.();
      (player?.querySelector('video') || document.querySelector('video'))?.pause();
    })()`, true);
    await this.tick();
  }

  async resume() {
    if (this.mode === 'local') { this.emit('localCommand', { type: 'resume' }); return; }
    if (!this.state.track) throw new ServiceError('Сначала выберите трек.');
    if (this.state.error) {
      const result = await this.play(this.state.track);
      if (result.error) throw new ServiceError(result.error, 502);
      return;
    }
    const requestId = this.requestId;
    const wasLoading = this.loading;
    this.loading = true;
    try {
      await this.triggerPlay();
      const snapshot = await this.waitForPlayback(this.state.track.videoId, requestId, { timeout: 7000, startSeconds: this.state.position });
      this.loading = false;
      this.applySnapshot(snapshot);
      this.change({ error: undefined }, true);
    } catch (error) { this.loading = wasLoading; throw new ServiceError(`Не удалось продолжить воспроизведение: ${error.message}`, 502); }
  }

  async seek(positionValue) {
    const position = Math.max(0, finiteNumber(Number(positionValue), NaN));
    if (!Number.isFinite(position)) throw new ServiceError('Некорректная позиция воспроизведения.');
    const target = this.state.duration > 0 ? Math.min(position, this.state.duration) : position;
    if (this.mode === 'local') { this.emit('localCommand', { type: 'seek', position: target }); return; }
    if (!this.state.track) throw new ServiceError('Сначала выберите трек.');
    this.seeking = true;
    try {
      const window = this.youtube.getPlayerWindow();
      await evaluate(window, `(() => {
        const player = document.querySelector('ytmusic-player');
        if (player?.playerApi?.seekTo) player.playerApi.seekTo(${target}, true);
        const video = player?.querySelector('video') || document.querySelector('video');
        if (video && Number.isFinite(video.duration)) video.currentTime = ${target};
      })()`, true);
      await new Promise(resolve => setTimeout(resolve, 180));
      this.change({ position: target, ended: false }, true);
    } finally { this.seeking = false; }
  }

  // Silences the hidden official YouTube player so it cannot keep playing the previous track
  // (and keep publishing it to Windows SMTC / media widgets and Discord RPC) over local audio.
  stopYoutubeWindowPlayback() {
    const window = this.youtube.getPlayerWindow?.();
    if (!window || window.isDestroyed() || !window.webContents?.getURL?.().startsWith('https://music.youtube.com')) return Promise.resolve();
    return evaluate(window, `(() => {
      const player = document.querySelector('ytmusic-player');
      const api = player?.playerApi;
      try { api?.pauseVideo?.(); } catch {}
      try { api?.stopVideo?.(); } catch {}
      const video = player?.querySelector('video') || document.querySelector('video');
      if (video) { try { video.pause(); } catch {} }
    })()`, false).catch(() => {});
  }

  async setVolume(volumeValue) {
    const value = Number(volumeValue);
    if (!Number.isFinite(value)) throw new ServiceError('Некорректная громкость.');
    const volume = Math.max(0, Math.min(1, value));
    this.change({ volume }, true);
    if (this.mode === 'local') { this.emit('localCommand', { type: 'volume', volume }); return; }
    if (!this.state.track) return;
    const window = this.youtube.getPlayerWindow();
    await evaluate(window, `(() => {
      const player = document.querySelector('ytmusic-player');
      if (player?.playerApi?.setVolume) player.playerApi.setVolume(${Math.round(volume * 100)});
      if (${volume} === 0) player?.playerApi?.mute?.();
      else player?.playerApi?.unMute?.();
      const video = player?.querySelector('video') || document.querySelector('video');
      if (video) { video.volume = ${volume}; video.muted = ${volume === 0}; }
    })()`, true);
  }

  async getPlayback() {
    await this.tick().catch(() => {});
    return cloneState(this.state);
  }

  async useLocal(trackValue, { preview = false } = {}) {
    let track = validateTrack(trackValue, { allowLocal: true });
    let audioUrl = track.audioUrl || track.previewUrl;
    if (typeof audioUrl === 'string' && audioUrl.startsWith('/')) {
      if (!/^\/(?:audio)\/[A-Za-z0-9_./-]+$/.test(audioUrl) || audioUrl.split('/').includes('..')) throw new ServiceError('Некорректная ссылка на аудиофайл приложения.');
      audioUrl = new URL(audioUrl, this.publicBaseUrl).href;
    }
    if (typeof audioUrl !== 'string' || !/^https?:\/\//.test(audioUrl) && !audioUrl.startsWith('file:')) throw new ServiceError('Для этого трека нет доступного локального аудио.');
    track = { ...track, audioUrl, ...(preview ? { isPreview: true, duration: 0 } : {}) };
    ++this.requestId;
    this.localRevision = 0;
    this.endedNotified = false;
    this.loading = false;
    if (this.state.track && this.mode === 'youtube') await this.pause().catch(() => {});
    this.mode = 'local';
    this.change({ track, isPlaying: false, position: 0, duration: preview ? 0 : track.duration || 0, ended: false, error: undefined }, true);
    return { mode: 'local' };
  }

  updateLocalPlayback(value) {
    const revision = Math.max(0, Math.floor(Number(value?.revision) || 0));
    let next;
    try { next = this.validatePlayback ? this.validatePlayback(value) : value; }
    catch { return cloneState(this.state); }
    if (!next?.track) return cloneState(this.state);

    if (this.mode !== 'local') {
      // Renderer switched from full YouTube playback to local HTMLAudio: hand ownership over.
      // Cancel pending native play() calls and silence the hidden YouTube player window immediately.
      this.mode = 'local';
      this.localRevision = revision || 1;
      ++this.requestId;
      this.loading = false;
      this.endedNotified = false;
      void this.stopYoutubeWindowPlayback();
      this.change({ ...next, track: next.track, ended: false }, true);
      return cloneState(this.state);
    }

    if (revision && this.localRevision && revision < this.localRevision) return cloneState(this.state);
    if (revision && revision === this.localRevision && this.state.track && next.track.id !== this.state.track.id) return cloneState(this.state);
    if (revision) this.localRevision = Math.max(this.localRevision, revision);
    if (next.isPlaying) this.endedNotified = false;
    this.change({ ...next, track: next.track, ended: false }, true);
    return cloneState(this.state);
  }

  async clear() {
    ++this.requestId;
    this.loading = false;
    if (this.state.track && this.mode === 'youtube') await this.pause().catch(() => {});
    this.mode = 'youtube';
    this.change({ ...EMPTY_STATE, volume: this.state.volume }, true);
  }

  destroy() {
    this.closed = true;
    ++this.requestId;
    clearInterval(this.timer);
  }
}

module.exports = { NativePlayback, cloneState };
