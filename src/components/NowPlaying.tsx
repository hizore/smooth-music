import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowUpRight, Check, Download, Disc3, Expand, Heart, ListMusic, Mic2, Music2, Play, Quote, Trash2, Waves } from 'lucide-react';
import type { CSSProperties } from 'react';
import type { LyricsResult } from '../lib/api';
import { useApp } from '../context/AppContext';
import { fetchLyrics } from '../lib/api';
import { getAlbumForTrack } from '../data/catalog';
import { classNames, formatTime, pluralTracks, trackDuration, youtubeUrl } from '../lib/utils';
import { CoverImage, DiscordIcon, Equalizer, IconButton, Toggle } from './common';
import { WordText } from './AnimatedText';
import { WavePanel } from './WavePanel';

export function NowPlaying() {
  const { player, likedIds, toggleLike, downloadTrack, downloads, nowPlayingView, setNowPlayingView, openModal, updateSettings, settings, rpcStatus, submitSearch, navigate } = useApp();
  const track = player.currentTrack;
  const liked = likedIds.includes(track.id);
  const downloaded = downloads.some(item => item.trackId === track.id && item.status === 'completed');
  const album = getAlbumForTrack(track);
  const currentIndex = player.queue.findIndex(item => item.id === track.id);
  const nextTracks = [...player.queue.slice(currentIndex + 1), ...player.queue.slice(0, Math.max(currentIndex, 0))].slice(0, 2);
  const [lyrics, setLyrics] = useState<LyricsResult | null>(null);
  const [lyricsLoading, setLyricsLoading] = useState(false);

  useEffect(() => {
    if (nowPlayingView !== 'lyrics' && !openModal) return;
    let active = true;
    setLyrics(null); setLyricsLoading(true);
    void fetchLyrics(track).then(result => { if (active) { setLyrics(result); setLyricsLoading(false); } }).catch(() => { if (active) setLyricsLoading(false); });
    return () => { active = false; };
  }, [track.id, nowPlayingView]);

  const viewOrder = ['art', 'queue', 'wave', 'lyrics'];
  const viewIndex = Math.max(0, viewOrder.indexOf(nowPlayingView));
  const prevViewIndex = useRef(viewIndex);
  const viewDir = viewIndex >= prevViewIndex.current ? 'right' : 'left';
  useEffect(() => { prevViewIndex.current = viewIndex; }, [viewIndex]);

  return <aside className="now-playing-column">
    <section className={`now-playing-card now-playing-view-${nowPlayingView}`} style={{ '--track-accent': track.accent || '#aa91de' } as CSSProperties}>
      <div className="now-playing-heading"><div><Equalizer playing={player.isPlaying} small /><h2>Сейчас играет</h2></div><IconButton label="Развернуть плеер" onClick={() => openModal('fullPlayer')}><Expand size={16} /></IconButton></div>
      <div className="now-playing-tabs" role="tablist" aria-label="Вид плеера">
        <span className="tab-glider" aria-hidden="true" style={{ transform: `translateX(calc(${viewIndex} * (100% + 3px)))` }} />
        <button type="button" role="tab" aria-selected={nowPlayingView === 'art'} className={nowPlayingView === 'art' ? 'is-active' : ''} onClick={() => setNowPlayingView('art')}><span className="now-playing-tab-label">Обложка</span></button>
        <button type="button" role="tab" aria-selected={nowPlayingView === 'queue'} className={nowPlayingView === 'queue' ? 'is-active' : ''} onClick={() => setNowPlayingView('queue')}><span className="now-playing-tab-label">Очередь</span></button>
        <button type="button" role="tab" aria-selected={nowPlayingView === 'wave'} className={nowPlayingView === 'wave' ? 'is-active' : ''} onClick={() => setNowPlayingView('wave')}><span className="now-playing-tab-label">Волна</span></button>
        <button type="button" role="tab" aria-selected={nowPlayingView === 'lyrics'} className={nowPlayingView === 'lyrics' ? 'is-active' : ''} onClick={() => setNowPlayingView('lyrics')}><span className="now-playing-tab-label">Текст</span></button>
      </div>
      {nowPlayingView === 'art' && <div className={`now-playing-tab-panel dir-${viewDir}`} key="panel-art">
        <div className="now-playing-art"><CoverImage src={track.cover} alt={`${track.album} — ${track.artist}`} color={track.accent} /><span className="now-playing-art-shade" /><span className="now-playing-art-status"><span className={player.isPlaying ? 'status-dot' : 'status-dot paused-dot'} />{player.isLoading ? 'Подключаем звук' : player.isPlaying ? 'В своём ритме' : 'На паузе'}</span><IconButton label="Большой плеер" className="art-expand-button" onClick={() => openModal('fullPlayer')}><Expand size={15} /></IconButton></div>
        <div className="now-playing-track"><div className="now-playing-track-text"><h3><WordText text={track.title} step={34} /></h3><button type="button" className="now-playing-artist" onClick={() => submitSearch(track.artist)}><WordText text={track.artist} step={26} /></button></div><div className="now-playing-track-actions"><IconButton label={liked ? 'Убрать из любимых' : 'В любимые'} active={liked} onClick={() => toggleLike(track)}><Heart size={18} fill={liked ? 'currentColor' : 'none'} /></IconButton><IconButton label={downloaded ? 'Открыть загрузки' : !window.smoothDesktop && track.isPreview ? 'Скачать предпросмотр' : 'Скачать трек'} onClick={() => downloaded ? navigate('downloads') : void downloadTrack(track)}>{downloaded ? <Check size={17} /> : <Download size={17} />}</IconButton></div></div>
        <div className="now-playing-album"><Disc3 size={12} /><span>{album?.title || track.album || 'Сингл'}</span>{player.isPreview && <span className="preview-badge">Предпросмотр</span>}</div>
        <div className="up-next"><div className="up-next-heading"><span>Далее в очереди</span><IconButton label="Показать очередь" onClick={() => setNowPlayingView('queue')}><ListMusic size={15} /></IconButton></div>{nextTracks.map(next => <button type="button" className="next-track" key={next.id} onClick={() => player.playTrack(next)}><CoverImage src={next.cover} alt="" /><span><strong>{next.title}</strong><small>{next.artist}</small></span><Play size={13} fill="currentColor" /></button>)}</div>
        <button type="button" className="lyrics-link" onClick={() => setNowPlayingView('lyrics')}><Mic2 size={15} /><span>Погрузитесь в текст</span><ArrowUpRight size={14} /></button>
      </div>}
      {nowPlayingView === 'queue' && <div className={`queue-panel now-playing-tab-panel dir-${viewDir}`} key="panel-queue">
        <div className="queue-current"><CoverImage src={track.cover} alt={track.title} /><div><span>СЕЙЧАС ИГРАЕТ</span><strong><WordText text={track.title} step={28} /></strong><small><WordText text={track.artist} step={22} /></small></div><Equalizer playing={player.isPlaying} small /></div>
        <div className="queue-heading"><span>Ваша очередь <i>{player.queue.length}</i></span><button type="button" onClick={player.clearQueue} disabled={player.queue.length <= 1}>Очистить</button></div>
        <div className="queue-list">{player.queue.map((item, index) => <div className={classNames('queue-item', item.id === track.id && 'is-current')} key={`${item.id}-${index}`}><span className="queue-item-number">{item.id === track.id ? <Equalizer playing={player.isPlaying} small /> : index + 1}</span><button type="button" className="queue-item-track" onClick={() => player.playQueueItem(item.id)}><CoverImage src={item.cover} alt="" /><span><strong>{item.title}</strong><small>{item.artist}</small></span></button><IconButton label="Убрать из очереди" disabled={item.id === track.id} onClick={() => player.removeFromQueue(item.id)}><XIcon /></IconButton></div>)}</div>
        <div className="queue-footer">{pluralTracks(player.queue.length)}<span>·</span>{trackDuration(player.queue)}</div>
      </div>}
      {nowPlayingView === 'wave' && <div className={`now-playing-tab-panel dir-${viewDir}`} key="panel-wave"><WavePanel compact /></div>}
      {nowPlayingView === 'lyrics' && <div className={`now-playing-tab-panel dir-${viewDir}`} key="panel-lyrics"><LyricsPanel lyrics={lyrics} loading={lyricsLoading} position={player.position} seek={player.seek} /></div>}
    </section>
    <section className="discord-presence-card">
      <div className="discord-card-top"><span className="discord-icon-box"><DiscordIcon size={23} /></span><div><h3>Музыка в Discord</h3><p>Делитесь тем, что слушаете</p></div><Toggle checked={settings.rpcEnabled} label="Показывать музыку в Discord" onChange={enabled => updateSettings({ rpcEnabled: enabled })} /></div>
      <div className="discord-card-bottom"><span><i className={rpcStatus.connected ? 'status-dot' : 'status-dot disconnected-dot'} />{rpcStatus.connected ? 'Появляется в вашем профиле' : settings.rpcEnabled ? 'Готов к подключению' : 'Rich Presence выключен'}</span><button type="button" onClick={() => openModal('rpc')} aria-label="Настроить Discord"><ArrowUpRight size={14} /></button></div>
    </section>
    
  </aside>;

}

function XIcon() { return <span aria-hidden="true" style={{ fontSize: 17, lineHeight: 1 }}>×</span>; }

export function LyricsPanel({ lyrics, loading, position, seek }: { lyrics: LyricsResult | null; loading: boolean; position: number; seek: (position: number) => void }) {
  const { player, openExternal, settings } = useApp();
  const syncedLines = useMemo(() => lyrics?.syncedLyrics?.split('\n').map(line => {
    const match = line.match(/\[(\d+):(\d+(?:\.\d+)?)\](.*)/);
    return match ? { time: Number(match[1]) * 60 + Number(match[2]), text: match[3].trim() } : null;
  }).filter((line): line is { time: number; text: string } => Boolean(line)) || [], [lyrics]);
  const plainLines = useMemo(() => lyrics?.plainLyrics && !syncedLines.length ? lyrics.plainLyrics.split('\n') : [], [lyrics, syncedLines]);

  const [activeIndex, setActiveIndex] = useState(0);
  const [showJump, setShowJump] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const timesRef = useRef<number[]>([]);
  timesRef.current = useMemo(() => syncedLines.map(line => line.time), [syncedLines]);
  const plainCountRef = useRef(0);
  plainCountRef.current = plainLines.length;
  const posRef = useRef({ position, duration: player.duration || 0, playing: player.isPlaying, stamp: performance.now() });
  if (posRef.current.position !== position || posRef.current.playing !== player.isPlaying) {
    posRef.current = { position, duration: player.duration || 0, playing: player.isPlaying, stamp: performance.now() };
  } else posRef.current.duration = player.duration || posRef.current.duration;
  const activeIndexRef = useRef(0);
  const userHoldUntilRef = useRef(0);
  const pointerDownRef = useRef(false);
  const touchActiveRef = useRef(false);
  const recoveringRef = useRef(false);
  const showJumpRef = useRef(false);
  const reducedRef = useRef(Boolean(settings.reduceMotion));
  reducedRef.current = Boolean(settings.reduceMotion);

  // Ultra-smooth centered auto-scroll: rAF loop interpolates playback position between player
  // polls and eases scrollTop toward center of the highlighted line with exponential smoothing.
  // Manual scrolling completely owns the position: auto-scroll pauses while the mouse button is
  // held / finger is on the screen / wheel is spinning and resumes only 1s after the last input.
  useEffect(() => {
    let raf = 0;
    let lastTime = performance.now();
    let firstFrame = true;
    const tick = (now: number) => {
      raf = requestAnimationFrame(tick);
      const dt = Math.min(0.08, Math.max(0.001, (now - lastTime) / 1000));
      lastTime = now;
      const container = containerRef.current;
      if (!container) return;
      const p = posRef.current;
      const livePosition = p.playing ? Math.max(0, Math.min(p.duration || Infinity, p.position + (now - p.stamp) / 1000)) : p.position;

      const times = timesRef.current;
      let targetIndex = 0;
      if (times.length) {
        let lo = 0, hi = times.length - 1, found = -1;
        while (lo <= hi) { const mid = (lo + hi) >> 1; if (times[mid] <= livePosition) { found = mid; lo = mid + 1; } else hi = mid - 1; }
        targetIndex = Math.max(0, found);
      } else if (plainCountRef.current) {
        const duration = p.duration || 180;
        targetIndex = Math.min(plainCountRef.current - 1, Math.max(0, Math.floor((livePosition / duration) * plainCountRef.current)));
      } else return;

      if (activeIndexRef.current !== targetIndex) {
        activeIndexRef.current = targetIndex;
        setActiveIndex(targetIndex);
      }

      const children = container.querySelectorAll<HTMLElement>('.lyric-line, .lyrics-plain-line');
      const targetEl = children[targetIndex];
      if (!targetEl) return;
      const maxScroll = Math.max(0, container.scrollHeight - container.clientHeight);
      const desired = Math.max(0, Math.min(maxScroll, targetEl.offsetTop - container.clientHeight / 2 + targetEl.offsetHeight / 2));

      if (firstFrame) { container.scrollTop = desired; firstFrame = false; }

      const away = Math.abs(container.scrollTop - desired) > 110;
      if (away !== showJumpRef.current) { showJumpRef.current = away; setShowJump(away); }

      // Never fight the user's manual scroll: paused while button/touch held AND for 1000ms after.
      if (pointerDownRef.current || touchActiveRef.current || now < userHoldUntilRef.current) {
        recoveringRef.current = true;
        return;
      }
      if (reducedRef.current) { container.scrollTop = desired; recoveringRef.current = false; return; }
      const diff = desired - container.scrollTop;
      // Time constant ~115ms while following; slightly softer + velocity-capped glide (~2100 px/s)
      // when returning after manual scrolling so even a far jump glides smoothly with no snap.
      const tau = recoveringRef.current ? 0.16 : 0.115;
      let step = diff * (1 - Math.exp(-dt / tau));
      const maxStep = (recoveringRef.current ? 2100 : 3200) * dt;
      if (Math.abs(step) > maxStep) step = Math.sign(step) * maxStep;
      if (Math.abs(diff) < 0.25) {
        container.scrollTop = desired;
        recoveringRef.current = false;
      } else container.scrollTop += step;
    };
    raf = requestAnimationFrame(tick);

    // Releasing the mouse outside the lyrics panel must still end the drag and start the 1s timer.
    const onWindowPointerUp = (e: PointerEvent) => {
      if (e.pointerType !== 'mouse' || !pointerDownRef.current) return;
      pointerDownRef.current = false;
      userHoldUntilRef.current = performance.now() + 1000;
    };
    window.addEventListener('pointerup', onWindowPointerUp, true);
    window.addEventListener('pointercancel', onWindowPointerUp, true);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('pointerup', onWindowPointerUp, true);
      window.removeEventListener('pointercancel', onWindowPointerUp, true);
    };
  }, [lyrics, loading]);

  const recenterNow = () => {
    userHoldUntilRef.current = 0;
    pointerDownRef.current = false;
    touchActiveRef.current = false;
  };
  const noteManualWheel = () => {
    // Every wheel tick pushes the return deadline 1s further, so auto-scroll never pulls back mid-scroll.
    userHoldUntilRef.current = performance.now() + 1000;
  };
  const noteKeyScroll = (key: string) => {
    if (['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' '].includes(key)) noteManualWheel();
  };

  if (loading) return <div className="lyrics-empty"><span className="empty-icon"><Mic2 size={28} /></span><h3>Загружаем текст…</h3><p>У каждого трека своя история.</p></div>;
  if (!lyrics || (!lyrics.plainLyrics && !lyrics.syncedLyrics && !lyrics.instrumental)) return <div className="lyrics-empty"><span className="empty-icon"><Quote size={28} /></span><h3>Текст недоступен.</h3><p>Для этого трека пока нет текста.<br />Иногда слова и не нужны.</p><button type="button" onClick={() => void openExternal(youtubeUrl(player.currentTrack))}>Открыть в YouTube Music <ArrowUpRight size={13} /></button></div>;
  if (lyrics.instrumental) return <div className="lyrics-empty"><span className="empty-icon"><Music2 size={30} /></span><h3>Только музыка</h3><p>Этот трек — instrumental.<br />Наслаждайтесь каждым звуком.</p></div>;

  return <div className="lyrics-content">
    <div className="lyrics-track-mini"><CoverImage src={player.currentTrack.cover} alt="" /><span><strong>{player.currentTrack.title}</strong><small>{player.currentTrack.artist}</small></span><Mic2 size={15} /></div>
    <div className="lyrics-scroll-wrap">
      <div
        className={`lyrics-lines ${syncedLines.length ? 'is-synced' : 'is-plain'}`}
        ref={containerRef}
        onWheel={noteManualWheel}
        onKeyDown={e => noteKeyScroll(e.key)}
        onTouchStart={() => { touchActiveRef.current = true; userHoldUntilRef.current = performance.now() + 1000; }}
        onTouchMove={() => { touchActiveRef.current = true; userHoldUntilRef.current = performance.now() + 1000; }}
        onTouchEnd={() => { touchActiveRef.current = false; userHoldUntilRef.current = performance.now() + 1000; }}
        onTouchCancel={() => { touchActiveRef.current = false; userHoldUntilRef.current = performance.now() + 1000; }}
        onPointerDown={e => { if (e.pointerType === 'mouse') { pointerDownRef.current = true; userHoldUntilRef.current = Infinity; } }}
        onPointerUp={e => { if (e.pointerType === 'mouse' && pointerDownRef.current) { pointerDownRef.current = false; userHoldUntilRef.current = performance.now() + 1000; } }}
        onPointerCancel={() => { if (pointerDownRef.current) { pointerDownRef.current = false; userHoldUntilRef.current = performance.now() + 1000; } }}
      >
        {syncedLines.length
          ? syncedLines.map((line, index) => <button type="button" style={{ animationDelay: `${Math.min(index, 18) * 20}ms` }} key={`${line.time}-${index}`} className={`lyric-line lyric-fade ${index === activeIndex ? 'is-current' : ''}`} onClick={() => { recenterNow(); posRef.current.position = line.time; posRef.current.stamp = performance.now(); seek(line.time); }}>{line.text || '♪'}</button>)
          : plainLines.map((line, index) => <p key={index} className={`lyrics-plain-line ${index === activeIndex ? 'is-current' : ''}`}>{line.trim() ? line : ' '}</p>)}
      </div>
      {showJump && <button type="button" className="lyrics-recenter-button" onClick={recenterNow}>К текущей строке</button>}
    </div>
    <span className="lyrics-attribution">Текст предоставлен LRCLIB</span>
  </div>;
}

export function QueuePanel() {
  const { player, wave, toggleWave } = useApp();
  return <div className="expanded-queue">
    <button type="button" className={`queue-wave-cta ${wave.active ? 'is-active' : ''}`} onClick={toggleWave}>
      <span className="queue-wave-cta-icon"><Waves size={18} /></span>
      <span className="queue-wave-cta-text"><strong>{wave.active ? 'Волна включена — рекомендации бесконечные' : 'Включить волну — бесконечные рекомендации'}</strong><small>{wave.active ? `Подобрано ${pluralTracks(wave.totalLoaded)} · очередь растёт бесконечно` : 'Подобрать похожие треки от «' + player.currentTrack.title.slice(0, 28) + '»'}</small></span>
    </button>
    <div className="expanded-queue-header"><h3>{wave.active ? 'Очередь и рекомендации' : 'Ваша очередь'}</h3><span>{pluralTracks(player.queue.length)}</span></div>
    {player.queue.map((track, index) => <div className={`expanded-queue-row queue-row-enter ${track.id === player.currentTrack.id ? 'is-current' : ''}`} style={{ animationDelay: `${Math.min(index, 14) * 22}ms` }} key={`${track.id}-${index}`}><span>{track.id === player.currentTrack.id ? <Equalizer playing small /> : String(index + 1).padStart(2, '0')}</span><button type="button" onClick={() => player.playQueueItem(track.id)}><CoverImage src={track.cover} alt="" /><div><strong>{track.title}</strong><small>{track.artist}</small></div></button><span>{track.duration > 0 ? formatTime(track.duration) : '—'}</span><IconButton label="Убрать из очереди" disabled={track.id === player.currentTrack.id} onClick={() => player.removeFromQueue(track.id)}><Trash2 size={15} /></IconButton></div>)}
  </div>;
}
