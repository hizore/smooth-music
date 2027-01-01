import { useState } from 'react';
import { ArrowRight, Bookmark, Check, Play, RefreshCw, Sunrise } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { CONTINUE_ALBUMS, FEATURED_PLAYLIST, MOOD_TRACKS, findTrack } from '../data/catalog';
import type { Mood } from '../data/catalog';
import { AlbumCard, Button, CoverImage, IconButton, SectionHeader, TextLink } from './common';
import { TrackList } from './TrackList';
import { trackDuration } from '../lib/utils';
import { WordText } from './AnimatedText';
import { MixesSection } from './MixesSection';

export function Home() {
  const { player, knownTracks, saveFeatured, isFeaturedSaved, navigate, user, notify, isDemoHistory, recommendationTracks, recommendationsLoading, refreshRecommendations } = useApp();
  const [mood, setMood] = useState<Mood>('all');
  const [discoveryOffset, setDiscoveryOffset] = useState(0);
  const allDiscovery = MOOD_TRACKS[mood];
  const demoDiscovery = [...allDiscovery.slice(discoveryOffset), ...allDiscovery.slice(0, discoveryOffset)].slice(0, 3);
  const discovery = recommendationTracks.length ? recommendationTracks.slice(0, 12) : demoDiscovery;
  const featuredTracks = FEATURED_PLAYLIST.trackIds.map(id => knownTracks.find(track => track.id === id)).filter((track): track is NonNullable<typeof track> => Boolean(track));
  const featuredCover = findTrack('Midnight City')?.cover;
  const date = new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'long' }).format(new Date());
  const day = new Intl.DateTimeFormat('ru-RU', { weekday: 'long' }).format(new Date());
  const greeting = user.loggedIn ? 'С возвращением' : new Date().getHours() >= 18 ? 'Добрый вечер' : new Date().getHours() < 12 ? 'Доброе утро' : 'Добрый день';

  return <div className="home-page page-enter">
    <div className="home-heading">
      <div><h1><WordText text={greeting} step={45} /><span className="heading-period">.</span></h1></div>
      <div className="home-date"><Sunrise size={16} /><div><span>{day}, {date}</span></div></div>
    </div>

    <section className="daily-hero" aria-label="Вечерний микс">
      <div className="hero-ambient" />
      <div className="hero-copy">
        <span className="daily-label">ПОДБОРКА ДЛЯ ВЕЧЕРА</span>
        <h2>Вечерний микс<span>.</span></h2>
        <p>The Weeknd, Tame Impala, M83<br />{featuredTracks.length} треков <span className="hero-description-dot">·</span> {trackDuration(featuredTracks)}</p>
        <div className="hero-buttons">
          <Button variant="primary" onClick={() => player.playCollection(featuredTracks)}><Play size={15} fill="currentColor" />Слушать</Button>
          <IconButton label={isFeaturedSaved ? 'Подборка сохранена' : 'Сохранить подборку'} active={isFeaturedSaved} className="hero-save" onClick={saveFeatured}>{isFeaturedSaved ? <Check size={18} /> : <Bookmark size={18} />}</IconButton>
        </div>
      </div>
      <div className="hero-art"><CoverImage src={featuredCover} alt="M83 — Hurry Up, We're Dreaming" className="hero-album-full" /><div className="hero-image-fade" /><span className="hero-art-caption">M83 · Midnight City</span></div>
    </section>

    <section className="continue-section">
      <SectionHeader title="Недавно слушали"><>{isDemoHistory && <span className="demo-label">Демо</span>}<TextLink onClick={() => navigate('history')}>Вся история</TextLink></></SectionHeader>
      <div className="continue-albums">{CONTINUE_ALBUMS.map((album, index) => <AlbumCard key={album.id} album={album} progress={[0.46, 0.67, 0.31, 0.58][index]} />)}</div>
    </section>

    <MixesSection compact />

    <section className="discovery-section">
      <SectionHeader title={recommendationTracks.length ? 'Рекомендации YouTube Music' : 'Треки для вас'} subtitle={recommendationTracks.length ? 'Подборка из вашего аккаунта' : undefined}>
        <div className="discovery-filters" aria-label="Настроение музыки">
          {([['all', 'Все'], ['chill', 'Инди'], ['energy', 'Электроника']] as [Mood, string][]).map(([id, label]) => <button type="button" key={id} onClick={() => { setMood(id); setDiscoveryOffset(0); }} className={mood === id ? 'is-active' : ''}>{label}</button>)}
          <IconButton label="Обновить рекомендации" onClick={() => { if (user.loggedIn) void refreshRecommendations(); else { setDiscoveryOffset(previous => (previous + 1) % allDiscovery.length); notify('Подборка обновлена', 'info'); } }}><RefreshCw size={14} /></IconButton>
        </div>
      </SectionHeader>
      {recommendationsLoading && !recommendationTracks.length ? <p className="recommendations-loading">Загружаем рекомендации YouTube Music…</p> : null}
      <TrackList tracks={discovery} showAlbum={false} numbered={false} className="home-track-list" />
      <button type="button" className="discovery-more" onClick={() => navigate('search')}>Открыть больше музыки <ArrowRight size={13} /></button>
    </section>
  </div>;
}
