import { useEffect, useState } from 'react';
import type { ButtonHTMLAttributes, ReactNode } from 'react';
import { LoaderCircle, Music2, Play } from 'lucide-react';
import type { Album } from '../types';
import { useApp } from '../context/AppContext';
import { classNames } from '../lib/utils';
import { WordText } from './AnimatedText';

export function SmoothMark({ size = 36 }: { size?: number }) {
  return <svg width={size} height={size} viewBox="0 0 40 40" fill="none" aria-hidden="true" className="smooth-mark">
    <path d="M5 17v6M12 10v20M20 5v30M28 11v18M35 16v8" stroke="currentColor" strokeWidth="3.8" strokeLinecap="round" />
  </svg>;
}

export function Brand({ small = false }: { small?: boolean }) {
  return <div className={classNames('brand', small && 'brand-small')}>
    <SmoothMark size={small ? 29 : 34} />
    <div><span className="brand-name">smooth<span className="brand-period">.</span></span>{!small && <span className="brand-subtitle">Y O U T U B E &nbsp; M U S I C</span>}</div>
  </div>;
}

export function GoogleIcon({ size = 18 }: { size?: number }) {
  return <svg width={size} height={size} viewBox="0 0 48 48" aria-hidden="true">
    <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5Z" />
    <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.23 5.48-4.74 7.18l7.73 6C44.44 38.03 46.98 31.83 46.98 24.55Z" />
    <path fill="#FBBC05" d="M10.53 28.59A14.4 14.4 0 0 1 9.75 24c0-1.59.27-3.13.76-4.59l-7.98-6.19A23.86 23.86 0 0 0 0 24c0 3.88.93 7.54 2.56 10.78l7.97-6.19Z" />
    <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.9-5.8l-7.73-6c-2.15 1.45-4.92 2.3-8.17 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48Z" />
  </svg>;
}

export function DiscordIcon({ size = 22 }: { size?: number }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
    <path d="M20.3 4.37a19.8 19.8 0 0 0-4.89-1.52c-.21.37-.45.87-.62 1.27a18.3 18.3 0 0 0-5.58 0c-.17-.4-.42-.9-.63-1.27a19.7 19.7 0 0 0-4.89 1.53C.6 8.91-.23 13.34.18 17.71a19.9 19.9 0 0 0 5.99 3.02c.48-.65.91-1.35 1.28-2.09-.71-.26-1.39-.59-2.03-.97.17-.13.34-.26.5-.39a14.2 14.2 0 0 0 12.16 0c.16.13.33.26.5.39-.64.38-1.33.71-2.04.97.37.74.8 1.44 1.29 2.09a19.9 19.9 0 0 0 5.99-3.02c.49-5.07-.83-9.46-3.52-13.34ZM8.02 15.02c-1.18 0-2.15-1.08-2.15-2.4s.95-2.4 2.15-2.4 2.17 1.09 2.15 2.4c0 1.32-.95 2.4-2.15 2.4Zm7.96 0c-1.18 0-2.15-1.08-2.15-2.4s.95-2.4 2.15-2.4 2.17 1.09 2.15 2.4c0 1.32-.95 2.4-2.15 2.4Z" />
  </svg>;
}

export function IconButton({ label, active, className, children, ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { label: string; active?: boolean }) {
  return <button type="button" aria-label={label} title={label} className={classNames('icon-button', active && 'is-active', className)} {...props}>{children}</button>;
}

export function Button({ children, variant = 'secondary', className, ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: 'primary' | 'secondary' | 'ghost' | 'google' }) {
  return <button type="button" className={classNames('button', `button-${variant}`, className)} {...props}>{children}</button>;
}

export function Toggle({ checked, onChange, label, disabled }: { checked: boolean; onChange: (checked: boolean) => void; label: string; disabled?: boolean }) {
  return <button type="button" className={classNames('toggle', checked && 'is-on')} role="switch" aria-checked={checked} aria-label={label} onClick={() => onChange(!checked)} disabled={disabled}><span /></button>;
}

export function Equalizer({ playing = false, small = false }: { playing?: boolean; small?: boolean }) {
  return <span className={classNames('equalizer', playing && 'is-playing', small && 'is-small')} aria-label={playing ? 'Воспроизводится' : 'На паузе'}><i /><i /><i /><i /></span>;
}

export function CoverImage({ src, alt, className, color }: { src?: string; alt: string; className?: string; color?: string }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [src]);
  return <div className={classNames('cover-image', className)} style={{ backgroundColor: color || '#302a3d' }}>
    {src && !failed ? <img key={src} src={src} alt={alt} loading="lazy" onError={() => setFailed(true)} /> : <Music2 className="cover-fallback" size={28} strokeWidth={1.4} />}
  </div>;
}

export function SectionHeader({ title, subtitle, children }: { title: string; subtitle?: string; children?: ReactNode }) {
  return <div className="section-heading"><div><h2><WordText text={title} /></h2>{subtitle && <p><WordText text={subtitle} step={24} /></p>}</div><div className="section-heading-action">{children}</div></div>;
}

export function TextLink({ children, onClick }: { children: ReactNode; onClick: () => void }) {
  return <button type="button" className="text-link" onClick={onClick}>{children}<span aria-hidden="true">↗</span></button>;
}

export function AlbumCard({ album, progress, compact = false }: { album: Album; progress?: number; compact?: boolean }) {
  const { openCollection, player, knownTracks } = useApp();
  const playing = player.isPlaying && player.currentTrack.album.toLowerCase() === album.title.toLowerCase();
  const playAlbum = () => {
    const tracks = album.trackIds.map(id => knownTracks.find(item => item.id === id)).filter((track): track is NonNullable<typeof track> => Boolean(track));
    player.playCollection(tracks);
  };
  return <article className={classNames('album-card', compact && 'is-compact')}>
    <div className="album-art-wrap">
      <button type="button" className="album-art-button" onClick={() => openCollection(album.id)} aria-label={`Открыть ${album.title}`}>
        <CoverImage src={album.cover} alt={`Обложка ${album.title}`} color={album.color} />
        <span className="album-art-shade" />
      </button>
      <button type="button" className={classNames('album-play-button', playing && 'is-playing')} onClick={playAlbum} aria-label={`Слушать ${album.title}`}><Play size={17} fill="currentColor" strokeWidth={1.5} /></button>
      {playing && <span className="album-playing-indicator"><Equalizer playing small /></span>}
      {typeof progress === 'number' && <span className="album-progress"><i style={{ width: `${Math.max(6, Math.min(progress, 1) * 100)}%` }} /></span>}
    </div>
    <button type="button" className="album-title" onClick={() => openCollection(album.id)}>{album.title}</button>
    <p className="album-artist">{album.artist}</p>
  </article>;
}

export function Spinner({ size = 20 }: { size?: number }) {
  return <LoaderCircle size={size} className="spinner" aria-label="Загрузка" />;
}
