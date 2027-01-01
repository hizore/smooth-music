import { useEffect, useRef, useState } from 'react';
import { Play, Sparkles, Waves } from 'lucide-react';
import type { Track } from '../types';
import { useApp } from '../context/AppContext';
import { fetchWaveBatch } from '../lib/api';
import { formatTime, pluralTracks } from '../lib/utils';
import { CoverImage, Equalizer, Spinner } from './common';
import { WordText } from './AnimatedText';

export function WavePanel({ compact = false }: { compact?: boolean }) {
  const { wave, startWave, stopWave, loadMoreWave, player } = useApp();
  const [previewTracks, setPreviewTracks] = useState<Track[]>([]);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewHasMore, setPreviewHasMore] = useState(true);
  const previewCont = useRef('');
  const previewSeen = useRef<Set<string>>(new Set());
  const previewLoadingRef = useRef(false);
  const feedRef = useRef<HTMLDivElement>(null);

  const seed = player.currentTrack;

  // Live preview of recommendations when Wave is off, so opening the tab immediately shows similar tracks.
  useEffect(() => {
    if (wave.active) return;
    let cancelled = false;
    previewCont.current = '';
    previewSeen.current = new Set([seed.id, seed.videoId].filter(Boolean) as string[]);
    setPreviewTracks([]);
    setPreviewHasMore(true);
    setPreviewLoading(true);
    previewLoadingRef.current = true;
    void fetchWaveBatch({ videoId: seed.videoId, title: seed.title, artist: seed.artist, excludeIds: [...previewSeen.current] })
      .then(batch => {
        if (cancelled) return;
        const fresh = (batch.tracks || []).filter(track => track?.title && track.id !== seed.id);
        previewCont.current = batch.continuation || '';
        for (const track of fresh) { previewSeen.current.add(track.id); if (track.videoId) previewSeen.current.add(track.videoId); }
        setPreviewTracks(fresh);
        if (!fresh.length) setPreviewHasMore(false);
      })
      .catch(() => { if (!cancelled) setPreviewHasMore(false); })
      .finally(() => { if (!cancelled) { previewLoadingRef.current = false; setPreviewLoading(false); } });
    return () => { cancelled = true; };
  }, [wave.active, seed.id, seed.videoId]);

  const loadMorePreview = async () => {
    if (previewLoadingRef.current || !previewHasMore || wave.active) return;
    previewLoadingRef.current = true;
    setPreviewLoading(true);
    try {
      const batch = await fetchWaveBatch({
        videoId: seed.videoId, title: seed.title, artist: seed.artist,
        continuation: previewCont.current, excludeIds: [...previewSeen.current],
      });
      let fresh = (batch.tracks || []).filter(track => {
        if (!track?.title || track.id === seed.id) return false;
        return !previewSeen.current.has(track.id) && !(track.videoId && previewSeen.current.has(track.videoId));
      });
      if (!fresh.length && previewCont.current) {
        previewCont.current = '';
        const next = await fetchWaveBatch({ videoId: seed.videoId, title: seed.title, artist: seed.artist, excludeIds: [...previewSeen.current] });
        fresh = (next.tracks || []).filter(track => track?.title && !previewSeen.current.has(track.id));
        previewCont.current = next.continuation || '';
      } else previewCont.current = batch.continuation || '';
      if (!fresh.length) setPreviewHasMore(false);
      for (const track of fresh) { previewSeen.current.add(track.id); if (track.videoId) previewSeen.current.add(track.videoId); }
      setPreviewTracks(previous => [...previous, ...fresh]);
    } catch { setPreviewHasMore(false); }
    finally { previewLoadingRef.current = false; setPreviewLoading(false); }
  };

  const items = wave.active ? player.queue : previewTracks;
  const loading = wave.active ? wave.loading : previewLoading;

  const onScroll = () => {
    const el = feedRef.current;
    if (!el) return;
    if (el.scrollTop + el.clientHeight >= el.scrollHeight - 260) {
      if (wave.active) void loadMoreWave();
      else void loadMorePreview();
    }
  };

  // Scroll current track into view once when opening the tab while Wave is already playing.
  useEffect(() => {
    const el = feedRef.current;
    if (!el || !wave.active) return;
    const current = el.querySelector('.wave-feed-row.is-current');
    if (current) current.scrollIntoView({ block: 'center' });
    // Only on mount: do not yank scroll while the user browses recommendations.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return <div className={`wave-panel ${compact ? 'is-compact' : ''}`}>
    <div className={`wave-panel-hero ${wave.active ? 'is-active' : ''}`}>
      <div className="wave-panel-hero-top">
        <span className="wave-panel-mark"><Waves size={compact ? 18 : 21} /></span>
        <div>
          <h3><WordText text="Волна рекомендаций" step={24} /></h3>
          <p>Бесконечный поток от «{wave.active ? wave.seedTitle : seed.title}»</p>
        </div>
      </div>
      <button type="button" className={`wave-panel-toggle ${wave.active ? 'is-on' : ''}`} onClick={() => { if (wave.active) stopWave(); else void startWave(seed); }} disabled={wave.loading && !wave.active}>
        {wave.loading && !wave.active ? <Spinner size={15} /> : <Waves size={16} />}
        <span>{wave.loading && !wave.active ? 'Подбираем рекомендации…' : wave.active ? 'Волна играет · остановить' : 'Включить бесконечную волну'}</span>
      </button>
      <div className="wave-panel-stats">
        <Sparkles size={12} />
        <span>{wave.active
          ? `Загружено ${pluralTracks(wave.totalLoaded)} · пополняется бесконечно`
          : `${pluralTracks(items.length)} похожих по жанру и настроению — превью`}</span>
      </div>
    </div>

    <div className="wave-feed" ref={feedRef} onScroll={onScroll}>
      {items.map((track, index) => {
        const current = track.id === player.currentTrack.id;
        return <div key={`${track.id}-${index}`} className={`wave-feed-row ${current ? 'is-current' : ''}`}>
          <span className="wave-feed-num">{current ? <Equalizer playing={player.isPlaying} small /> : index + 1}</span>
          <button type="button" className="wave-feed-track" onClick={() => {
            if (wave.active) player.playQueueItem(track.id);
            else player.playTrack(track, items);
          }}>
            <CoverImage src={track.cover} alt="" />
            <span><strong>{track.title}</strong><small>{track.artist}</small></span>
          </button>
          <span className="wave-feed-duration">{track.duration > 0 ? formatTime(track.duration) : ''}</span>
          <button type="button" className="wave-feed-play" aria-label={`Слушать ${track.title}`} onClick={() => {
            if (wave.active) player.playQueueItem(track.id);
            else player.playTrack(track, items);
          }}><Play size={12} fill="currentColor" /></button>
        </div>;
      })}
      {loading && <div className="wave-feed-status"><Spinner size={14} />Загружаем ещё рекомендации…</div>}
      {!loading && items.length > 0 && <div className="wave-feed-status">Прокрутите вниз — рекомендации идут бесконечно</div>}
      {!loading && !items.length && <div className="wave-feed-status">Нажмите «Включить бесконечную волну» — начнём от этого трека</div>}
    </div>
  </div>;
}
