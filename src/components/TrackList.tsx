import { Clock3, Download, Heart, ListMusic, MoreHorizontal, Play } from 'lucide-react';
import type { ReactNode } from 'react';
import type { Track } from '../types';
import { useApp } from '../context/AppContext';
import { getAlbumForTrack } from '../data/catalog';
import { formatTime } from '../lib/utils';
import { CoverImage, Equalizer, IconButton } from './common';
import { WordText } from './AnimatedText';

interface TrackListProps {
  tracks: Track[];
  showHeader?: boolean;
  showAlbum?: boolean;
  numbered?: boolean;
  className?: string;
  playlistId?: string;
  emptyTitle?: string;
  emptyDescription?: string;
  emptyAction?: ReactNode;
}

export function TrackList({ tracks, showHeader = false, showAlbum = true, numbered = true, className, emptyTitle = 'Здесь пока нет треков', emptyDescription = 'Добавьте немного музыки в свою коллекцию.', emptyAction }: TrackListProps) {
  const { player, likedIds, toggleLike, downloadTrack, downloads, showTrackMenu, openCollection, submitSearch, navigate } = useApp();
  if (!tracks.length) return <div className="empty-state compact-empty"><span className="empty-icon"><ListMusic size={29} /></span><h3>{emptyTitle}</h3><p>{emptyDescription}</p>{emptyAction}</div>;
  return <div className={`track-list ${showAlbum ? '' : 'hide-albums'} ${className || ''}`}>
    {showHeader && <div className="track-table-header"><span>#</span><span>НАЗВАНИЕ</span>{showAlbum && <span>АЛЬБОМ</span>}<span><Clock3 size={15} /></span><span /></div>}
    {tracks.map((track, index) => {
      const current = player.currentTrack.id === track.id;
      const playing = current && player.isPlaying;
      const liked = likedIds.includes(track.id);
      const downloaded = downloads.some(item => item.trackId === track.id && item.status === 'completed');
      const localFile = track.id.startsWith('local-') || track.audioUrl?.startsWith('blob:');
      return <div key={`${track.id}-${index}`} style={{ animationDelay: `${Math.min(index, 10) * 24}ms` }} className={`track-row track-row-enter ${current ? 'is-current' : ''}`} onClick={() => player.playTrack(track, tracks)} onContextMenu={event => { event.preventDefault(); showTrackMenu(track, event.clientX, event.clientY); }}>
        <div className="track-number">{playing ? <Equalizer playing small /> : <span>{numbered ? String(index + 1).padStart(2, '0') : '·'}</span>}</div>
        <button type="button" className="track-info" onClick={event => { event.stopPropagation(); player.playTrack(track, tracks); }}>
          <div className="track-thumb"><CoverImage src={track.cover} alt={track.title} color={track.accent} /><span className="track-thumb-play"><Play size={13} fill="currentColor" /></span></div>
          <span className="track-info-text"><span className="track-title">{index < 12 ? <WordText text={track.title} step={22} maxWords={10} /> : track.title}</span><span className="track-artist">{index < 12 ? <WordText text={track.artist} step={18} maxWords={6} /> : track.artist}{track.isPreview && <span className="preview-dot" title="Короткий предпросмотр" />}</span></span>
        </button>
        {showAlbum && <button type="button" className="track-album" onClick={event => { event.stopPropagation(); const album = getAlbumForTrack(track); if (album) openCollection(album.id); else submitSearch(track.album); }}>{track.album || 'Сингл'}</button>}
        <span className="track-duration">{formatTime(track.duration)}</span>
        <div className="track-actions" onClick={event => event.stopPropagation()}>
          <IconButton label={liked ? 'Убрать из любимых' : 'В любимые'} active={liked} onClick={() => toggleLike(track)}><Heart size={16} fill={liked ? 'currentColor' : 'none'} /></IconButton>
          <IconButton disabled={localFile} label={localFile ? 'Локальный файл уже находится на устройстве' : downloaded ? 'Трек загружен' : !window.smoothDesktop && track.isPreview ? 'Скачать предпросмотр' : 'Скачать трек'} className={downloaded ? 'is-downloaded' : ''} onClick={() => downloaded ? navigate('downloads') : void downloadTrack(track)}><Download size={16} /></IconButton>
          <IconButton label="Действия с треком" onClick={event => { const rect = event.currentTarget.getBoundingClientRect(); showTrackMenu(track, rect.right - 220, rect.bottom + 5); }}><MoreHorizontal size={19} /></IconButton>
        </div>
      </div>;
    })}
  </div>;
}
