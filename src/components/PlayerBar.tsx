import { Download, Heart, ListMusic, Maximize2, Mic2, Pause, Play, Repeat, Repeat1, Shuffle, SkipBack, SkipForward, Volume2, VolumeX, Waves } from 'lucide-react';
import type { CSSProperties } from 'react';
import { useApp } from '../context/AppContext';
import { classNames, formatTime } from '../lib/utils';
import { CoverImage, IconButton, Spinner } from './common';
import { WordText } from './AnimatedText';

export function PlayerBar() {
  const { player, likedIds, toggleLike, openModal, nowPlayingView, setNowPlayingView, setShowNowPlaying, downloadTrack, downloads, wave, toggleWave } = useApp();
  const liked = likedIds.includes(player.currentTrack.id);
  const downloaded = downloads.some(item => item.trackId === player.currentTrack.id && item.status === 'completed');
  const rangeStyle = { '--range-progress': `${player.duration > 0 ? Math.min(player.position / player.duration * 100, 100) : 0}%` } as CSSProperties;
  const volumeStyle = { '--range-progress': `${player.muted ? 0 : player.volume * 100}%` } as CSSProperties;

  return <footer className="player-bar" aria-label="Музыкальный плеер">
    <div className="player-track">
      <button type="button" className="player-track-art" onClick={() => openModal('fullPlayer')} aria-label="Развернуть обложку"><CoverImage src={player.currentTrack.cover} alt={player.currentTrack.title} color={player.currentTrack.accent} /></button>
      <button type="button" className="player-track-info" onClick={() => openModal('fullPlayer')}><strong><WordText text={player.currentTrack.title} step={34} /></strong><span><WordText text={player.currentTrack.artist} step={26} maxWords={10} /><i>·</i>{player.isPreview ? 'Предпросмотр' : player.currentTrack.localItemId ? 'Локальная папка' : 'YouTube Music'}</span></button>
      <IconButton label={liked ? 'Убрать из любимых' : 'В любимые'} active={liked} className="player-like-button" onClick={() => toggleLike(player.currentTrack)}><Heart size={18} fill={liked ? 'currentColor' : 'none'} /></IconButton>
      <IconButton label={downloaded ? 'Трек уже загружен' : !window.smoothDesktop && player.currentTrack.isPreview ? 'Скачать предпросмотр' : 'Скачать трек'} className="player-download-button" onClick={() => !downloaded && void downloadTrack(player.currentTrack)}><Download size={18} /></IconButton>
    </div>
    <div className="player-center">
      <div className="player-controls">
        <button type="button" className={classNames('wave-toggle-button', wave.active && 'is-active')} onClick={toggleWave} aria-label={wave.active ? 'Остановить волну' : 'Запустить волну от текущего трека'} title={wave.active ? 'Остановить волну' : 'Волна — следующие треки будут похожи на этот'} aria-pressed={wave.active}><Waves size={15} /><span>{wave.loading ? 'Ищем…' : 'Волна'}</span></button>
        <IconButton label={player.shuffle ? 'Выключить случайный порядок' : 'Случайный порядок'} active={player.shuffle} onClick={() => player.setShuffle(!player.shuffle)} className="shuffle-button"><Shuffle size={16} />{player.shuffle && <i className="control-active-dot" />}</IconButton>
        <IconButton label="Предыдущий трек (Ctrl + ←)" onClick={player.previous}><SkipBack size={19} fill="currentColor" strokeWidth={1.5} /></IconButton>
        <button type="button" className={classNames('main-play-button', player.isPlaying && 'is-playing')} aria-label={player.isPlaying ? 'Пауза (Пробел)' : 'Воспроизвести (Пробел)'} title={player.isPlaying ? 'Пауза' : 'Воспроизвести'} onClick={player.togglePlay}>{player.isLoading ? <Spinner size={19} /> : player.isPlaying ? <Pause size={18} fill="currentColor" /> : <Play size={18} fill="currentColor" />}</button>
        <IconButton label="Следующий трек (Ctrl + →)" onClick={player.next}><SkipForward size={19} fill="currentColor" strokeWidth={1.5} /></IconButton>
        <IconButton label={player.repeat === 'off' ? 'Повтор выключен' : player.repeat === 'one' ? 'Повторять один трек' : 'Повторять очередь'} active={player.repeat !== 'off'} onClick={() => player.setRepeat(player.repeat === 'off' ? 'all' : player.repeat === 'all' ? 'one' : 'off')} className="repeat-button">{player.repeat === 'one' ? <Repeat1 size={17} /> : <Repeat size={17} />}{player.repeat !== 'off' && <i className="control-active-dot" />}</IconButton>
      </div>
      <div className="player-timeline"><span>{formatTime(player.position)}</span><input type="range" className="music-range" min={0} max={player.duration || 1} step={0.1} value={Math.min(player.position, player.duration || 1)} onChange={event => player.seek(Number(event.target.value))} style={rangeStyle} aria-label="Позиция воспроизведения" /><span>{formatTime(player.duration)}</span></div>
    </div>
    <div className="player-extras">
      <IconButton label="Текст песни" active={nowPlayingView === 'lyrics'} onClick={() => { setNowPlayingView(nowPlayingView === 'lyrics' ? 'art' : 'lyrics'); setShowNowPlaying(true); }}><Mic2 size={17} /></IconButton>
      <IconButton label="Очередь воспроизведения (Q)" active={nowPlayingView === 'queue'} onClick={() => { setNowPlayingView(nowPlayingView === 'queue' ? 'art' : 'queue'); setShowNowPlaying(true); }}><ListMusic size={18} /></IconButton>
      <div className="volume-controls"><IconButton label={player.muted ? 'Включить звук (M)' : 'Выключить звук (M)'} onClick={player.toggleMute}>{player.muted || player.volume === 0 ? <VolumeX size={18} /> : <Volume2 size={18} />}</IconButton><input type="range" className="music-range volume-range" min={0} max={1} step={0.01} value={player.muted ? 0 : player.volume} onChange={event => player.updateVolume(Number(event.target.value))} style={volumeStyle} aria-label="Громкость" /></div>
      <span className="player-extras-divider" /><IconButton label="Развернуть плеер" onClick={() => openModal('fullPlayer')}><Maximize2 size={16} /></IconButton>
    </div>
  </footer>;
}
