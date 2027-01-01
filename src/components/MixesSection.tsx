import { useState, type FormEvent } from 'react';
import { Download, Link2, Play, Waves } from 'lucide-react';
import type { Playlist, Track } from '../types';
import { useApp } from '../context/AppContext';
import { pluralTracks } from '../lib/utils';
import { Button, CoverImage, SectionHeader, Spinner } from './common';

export function MixCard({ mix }: { mix: Playlist }) {
  const { findKnownTrack, openCollection, player, startWave } = useApp();
  const tracks = mix.trackIds.map(findKnownTrack).filter((track): track is Track => Boolean(track));
  const previewCovers = tracks.slice(0, 4);
  const open = () => openCollection(mix.id);
  return <article className="mix-card">
    <div className="mix-card-art">
      <button type="button" className="mix-card-art-button" onClick={open} aria-label={`Открыть ${mix.title}`}>
        {previewCovers.length >= 4
          ? <div className="mix-collage">{previewCovers.map(track => <CoverImage key={track.id} src={track.cover} alt="" />)}</div>
          : <CoverImage src={mix.cover || tracks[0]?.cover} alt={mix.title} />}
      </button>
      <span className="mix-card-badge"><Waves size={12} />Микс</span>
      <button type="button" className="mix-card-play" aria-label={`Слушать ${mix.title}`} disabled={!tracks.length} onClick={() => player.playCollection(tracks)}><Play size={18} fill="currentColor" /></button>
      <button type="button" className="mix-card-wave" aria-label={`Волна от ${mix.title}`} title="Запустить бесконечную волну от этого микса" disabled={!tracks.length} onClick={() => { if (tracks[0]) void startWave(tracks[0]); }}><Waves size={15} /></button>
    </div>
    <button type="button" className="mix-card-title" onClick={open}>{mix.title}</button>
    <p>{pluralTracks(mix.trackIds.length)} · Микс плеера</p>
  </article>;
}

export function MixesSection({ compact = false }: { compact?: boolean }) {
  const { mixes, importYoutubeCollection, mixImportLoading, player } = useApp();
  const [input, setInput] = useState('');
  const submit = (event: FormEvent) => {
    event.preventDefault();
    void importYoutubeCollection(input).then(item => { if (item) setInput(''); });
  };
  return <section className={`mixes-section ${compact ? 'is-compact' : ''}`}>
    <SectionHeader title="Миксы и подборки" subtitle="Готовые миксы из треков плеера и подборки из YouTube Music">
      <Waves size={18} className="mixes-header-icon" />
    </SectionHeader>
    <div className="mix-import-box">
      <form className="mix-import-form" onSubmit={submit}>
        <div className="mix-import-input">
          <Link2 size={16} />
          <input value={input} onChange={event => setInput(event.target.value)} placeholder="Ссылка на плейлист или микс YouTube Music (…list=…)" aria-label="Ссылка или ID подборки YouTube Music" autoComplete="off" />
        </div>
        <Button variant="primary" type="submit" disabled={mixImportLoading}>{mixImportLoading ? <Spinner size={14} /> : <Download size={15} />}Загрузить</Button>
      </form>
      <div className="mix-import-hints">
        <button type="button" disabled={mixImportLoading || !player.currentTrack.videoId} onClick={() => void importYoutubeCollection(`RDAMVM${player.currentTrack.videoId}`)}><Waves size={13} />Радио-микс от «{player.currentTrack.title.slice(0, 32)}»</button>
        <span>Поддерживаются плейлисты и миксы YTM — можно сразу слушать или сохранить в библиотеку.</span>
      </div>
    </div>
    <div className="mix-card-grid">{mixes.map(mix => <MixCard key={mix.id} mix={mix} />)}</div>
  </section>;
}
