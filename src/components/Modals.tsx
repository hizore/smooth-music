import { useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import type { CSSProperties, FormEvent, ReactNode } from 'react';
import { AlertCircle, ArrowRight, Check, CircleCheck, Download, Expand, ExternalLink, Heart, Info, Keyboard, ListMusic, ListPlus, ListStart, Mic2, Minimize2, Palette, Pause, Play, Plus, ShieldCheck, SkipBack, SkipForward, Trash2, Waves, X } from 'lucide-react';
import type { Playlist, Track } from '../types';
import type { LyricsResult } from '../lib/api';
import { useApp, getCollection } from '../context/AppContext';
import { fetchLyrics } from '../lib/api';
import { classNames, formatTime, pluralTracks, youtubeUrl } from '../lib/utils';
import { Brand, Button, CoverImage, DiscordIcon, Equalizer, GoogleIcon, IconButton, SmoothMark, Spinner, Toggle } from './common';
import { LyricsPanel, QueuePanel } from './NowPlaying';
import { WavePanel } from './WavePanel';
import { PlaylistIcon } from './Sidebar';
import { WordText } from './AnimatedText';

export function DialogShell({ children, className = '', label }: { children: ReactNode; className?: string; label: string }) {
  const { closeModal, modalClosing } = useApp();
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    const first = ref.current?.querySelector<HTMLElement>('[data-autofocus]') || ref.current?.querySelector<HTMLElement>('input:not([type="range"]), textarea') || ref.current?.querySelector<HTMLElement>('button');
    window.setTimeout(() => first?.focus(), 30);
    const trap = (event: KeyboardEvent) => {
      if (event.key !== 'Tab') return;
      const elements = ref.current?.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), textarea, select, a[href]');
      if (!elements?.length) return;
      const firstElement = elements[0]; const lastElement = elements[elements.length - 1];
      if (event.shiftKey && document.activeElement === firstElement) { event.preventDefault(); lastElement.focus(); }
      else if (!event.shiftKey && document.activeElement === lastElement) { event.preventDefault(); firstElement.focus(); }
    };
    document.addEventListener('keydown', trap);
    return () => { document.removeEventListener('keydown', trap); previous?.focus(); };
  }, []);
  return <div className={`modal-backdrop ${modalClosing ? 'is-closing' : ''}`} onMouseDown={event => { if (event.target === event.currentTarget) closeModal(); }}><div className={`dialog ${className} ${modalClosing ? 'is-closing' : ''}`} ref={ref} role="dialog" aria-modal="true" aria-label={label}><IconButton label="Закрыть окно" className="dialog-close" onClick={closeModal}><X size={19} /></IconButton>{children}</div></div>;
}

export function ModalManager() {
  const { modal } = useApp();
  if (!modal?.kind) return null;
  switch (modal.kind) {
    case 'login': return <LoginDialog />;
    case 'createPlaylist': return <CreatePlaylistDialog />;
    case 'playlist': return <AddToPlaylistDialog track={modal.track} />;
    case 'rpc': return <RpcDialog />;
    case 'fullPlayer': return <FullPlayerDialog />;
    case 'track': return <TrackContextMenu track={modal.track} x={modal.x || 0} y={modal.y || 0} />;
    case 'shortcuts': return <ShortcutsDialog />;
    case 'about': return <AboutDialog />;
    default: return null;
  }
}

function LoginDialog() {
  const { signIn, authLoading, closeModal, user } = useApp();
  return <DialogShell className="login-dialog" label="Вход в аккаунт Google"><div className="login-visual"><span className="login-orbit" /><span className="login-orbit second-orbit" /><span className="login-google-orb"><GoogleIcon size={35} /></span><span className="login-mini-note"><Waves size={19} /></span><span className="login-mini-heart"><Heart size={17} /></span></div><p className="eyebrow">ВЫ И ВАША МУЗЫКА</p><h2><WordText text="Ваш YouTube Music" step={40} /><span className="heading-period">.</span></h2><p className="dialog-description">Войдите в YouTube Music, чтобы любимые треки<br />и плейлисты были в одном месте.</p><div className="login-benefits"><span><Heart size={16} />Любимые треки из вашего аккаунта</span><span><ListMusic size={16} />Ваши плейлисты всегда под рукой</span><span><ShieldCheck size={16} />Без передачи пароля приложению</span></div><Button variant="google" className="google-signin-button" onClick={() => void signIn()} disabled={authLoading}>{authLoading ? <Spinner size={19} /> : <GoogleIcon size={20} />}{authLoading ? 'Открываем YouTube Music…' : user.native ? 'Продолжить через Google' : 'Открыть YouTube Music'}</Button><p className="login-disclaimer">{user.native ? 'Вы входите через официальное защищённое окно YouTube Music. Мы не получаем и не храним ваш пароль.' : 'Вход через Google и синхронизация библиотеки доступны в настольной версии. Здесь можно слушать музыку и создавать локальные плейлисты.'}</p><button type="button" className="continue-without-login" onClick={closeModal}>Продолжить без аккаунта <ArrowRight size={13} /></button></DialogShell>;
}

function CreatePlaylistDialog() {
  const { modal, playlists, createPlaylist, renamePlaylist, addToPlaylist, closeModal } = useApp();
  const editing = modal?.editPlaylistId ? playlists.find(playlist => playlist.id === modal.editPlaylistId) : undefined;
  const [title, setTitle] = useState(editing?.title || '');
  const [description, setDescription] = useState(editing?.description || '');
  const [color, setColor] = useState(editing?.color || '#b39bdd');
  const [icon, setIcon] = useState<Playlist['icon']>(editing?.icon || 'wave');
  const [error, setError] = useState('');
  const colors = ['#b39bdd', '#88bca7', '#d6a0bc', '#d7a984', '#90b5d7', '#d2c186'];
  const icons: NonNullable<Playlist['icon']>[] = ['wave', 'moon', 'car', 'sparkles'];
  const preview: Playlist = { id: 'preview', title: '', description: '', trackIds: [], color, icon };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!title.trim()) { setError('Добавьте название — с него начинается ваше настроение.'); return; }
    if (editing) renamePlaylist(editing.id, title, description, color, icon);
    else { const id = createPlaylist(title, description, color, icon); if (modal?.track) addToPlaylist(id, modal.track); }
  };
  return <DialogShell className="create-playlist-dialog" label={editing ? 'Редактирование плейлиста' : 'Новый плейлист'}><p className="eyebrow">{editing ? 'ВАШЕ НАСТРОЕНИЕ' : 'НОВЫЙ ПЛЕЙЛИСТ'}</p><h2><WordText text={editing ? 'Изменить плейлист' : 'Новый плейлист'} step={40} /><span className="heading-period">.</span></h2><p className="dialog-description">Добавьте название и выберите оформление.</p><form onSubmit={submit}><div className="playlist-form-preview" style={{ background: `radial-gradient(circle at 30% 20%, ${color}70, transparent), #272130` }}><PlaylistIcon playlist={preview} size={41} /></div><label className="dialog-field-label" htmlFor="playlist-title">Название</label><input id="playlist-title" data-autofocus value={title} maxLength={60} onChange={event => { setTitle(event.target.value); setError(''); }} placeholder="Например, «Тёплый вечер»" /><label className="dialog-field-label" htmlFor="playlist-description">Описание <span>необязательно</span></label><textarea id="playlist-description" value={description} onChange={event => setDescription(event.target.value)} maxLength={160} placeholder="Какое настроение у этого плейлиста?" rows={2} /><div className="playlist-customize"><div><label className="dialog-field-label"><Palette size={13} />Цвет настроения</label><div className="playlist-color-options">{colors.map(value => <button type="button" key={value} style={{ background: value }} className={color === value ? 'is-selected' : ''} onClick={() => setColor(value)} aria-label={`Выбрать цвет ${value}`} aria-pressed={color === value}>{color === value && <Check size={13} />}</button>)}</div></div><div><label className="dialog-field-label">Символ</label><div className="playlist-symbol-options">{icons.map(value => <button type="button" key={value} className={icon === value ? 'is-selected' : ''} onClick={() => setIcon(value)} aria-label={`Выбрать символ ${value}`} aria-pressed={icon === value}><PlaylistIcon playlist={{ ...preview, icon: value }} size={17} /></button>)}</div></div></div>{error && <p className="form-validation-message">{error}</p>}<div className="dialog-form-actions"><Button variant="ghost" onClick={closeModal}>Отмена</Button><Button variant="primary" type="submit">{editing ? <Check size={16} /> : <Plus size={16} />}{editing ? 'Сохранить изменения' : 'Создать плейлист'}</Button></div></form></DialogShell>;
}

function AddToPlaylistDialog({ track: givenTrack }: { track?: Track }) {
  const { player, playlists, addToPlaylist, openModal } = useApp();
  const track = givenTrack || player.currentTrack;
  return <DialogShell className="add-playlist-dialog" label="Добавить трек в плейлист"><p className="eyebrow">ДОБАВИТЬ ТРЕК</p><h2>В какой плейлист?</h2><div className="add-track-preview"><CoverImage src={track.cover} alt={track.title} /><div><strong>{track.title}</strong><span>{track.artist}</span></div><MusicIcon /></div><div className="add-playlist-options">{playlists.filter(playlist => playlist.source !== 'youtube').map(playlist => <button type="button" key={playlist.id} onClick={() => addToPlaylist(playlist.id, track)}><span className="playlist-icon" style={{ color: playlist.color, background: `${playlist.color}18` }}><PlaylistIcon playlist={playlist} size={20} /></span><span><strong>{playlist.title}</strong><small>{pluralTracks(playlist.trackIds.length)}</small></span>{playlist.trackIds.includes(track.id) ? <Check size={18} /> : <Plus size={18} />}</button>)}</div><button type="button" className="new-playlist-from-add" onClick={() => openModal('createPlaylist', track)}><Plus size={17} />Создать новый плейлист</button></DialogShell>;
}

function MusicIcon() { return <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M9 18V5l11-2v13M9 8l11-2" /><ellipse cx="6" cy="18" rx="3" ry="2" /><ellipse cx="17" cy="16" rx="3" ry="2" /></svg>; }

function RpcDialog() {
  const { rpcStatus, settings, updateSettings, connectRpc, navigate, closeModal } = useApp();
  const [connecting, setConnecting] = useState(false);
  const connect = async () => {
    if (!settings.rpcEnabled) updateSettings({ rpcEnabled: true });
    setConnecting(true);
    await new Promise(resolve => window.setTimeout(resolve, 150));
    await connectRpc(); setConnecting(false);
  };
  return <DialogShell className="rpc-dialog" label="Discord Rich Presence"><span className="rpc-dialog-logo"><DiscordIcon size={37} /></span><p className="eyebrow">НАСТРОЙКИ СТАТУСА</p><h2><WordText text="Discord Rich Presence" step={38} /><span className="heading-period">.</span></h2><p className="dialog-description">Ваши любимые треки — прямо в вашем профиле.<br />Rich Presence покажет, что вы слушаете сейчас.</p><div className="rpc-dialog-toggle"><div><strong>Показывать музыку в Discord</strong><span>Discord Rich Presence</span></div><Toggle checked={settings.rpcEnabled} label="Включить Rich Presence" onChange={enabled => updateSettings({ rpcEnabled: enabled })} /></div><div className="rpc-preview-label">ПРЕДПРОСМОТР СТАТУСА</div><div className="discord-status-preview"><div className="discord-profile-header"><span className="discord-profile-avatar"><SmoothMark size={22} /></span><div><strong>Ваш профиль</strong><span>Играет в Smooth Music</span></div><DiscordIcon size={20} /></div><DiscordActivity /></div><div className={classNames('rpc-dialog-status', rpcStatus.connected && 'is-connected')}><span className="status-dot" /><div><strong>{rpcStatus.connected ? 'Discord подключён' : 'Ваш следующий шаг — запустить Discord'}</strong><p>{rpcStatus.connected ? 'Сейчас играющая музыка видна в вашем профиле.' : 'Для подключения откройте Discord на этом компьютере и запустите настольную версию Smooth Music.'}</p></div></div><Button variant="primary" className="rpc-dialog-connect" onClick={() => void connect()} disabled={connecting}>{connecting ? <Spinner size={16} /> : <DiscordIcon size={17} />}{connecting ? 'Подключаем Discord…' : 'Проверить подключение'}</Button><button type="button" className="rpc-settings-link" onClick={() => { navigate('settings'); closeModal(); }}>Настройки Rich Presence <ArrowRight size={13} /></button></DialogShell>;
}

function DiscordActivity() {
  const { player } = useApp();
  return <div className="discord-activity"><CoverImage src={player.currentTrack.cover} alt="" /><div><strong>{player.currentTrack.title}</strong><span>{player.currentTrack.artist}</span><small>{player.isPlaying ? 'Слушает YouTube Music' : 'На паузе · YouTube Music'}</small></div><span className="discord-activity-logo"><MusicIcon /></span></div>;
}

function FullPlayerDialog() {
  const { player, likedIds, toggleLike, downloadTrack, downloads, openExternal, notify, submitSearch, settings, wave, toggleWave } = useApp();
  const [tab, setTab] = useState('queue');
  const [immersive, setImmersive] = useState(false);
  const prevTabIndex = useRef(0);
  const tabIndex = tab === 'queue' ? 0 : tab === 'wave' ? 1 : 2;
  const tabDir = tabIndex >= prevTabIndex.current ? 'right' : 'left';
  useEffect(() => { prevTabIndex.current = tabIndex; }, [tabIndex]);
  const track = player.currentTrack;
  const liked = likedIds.includes(track.id);
  const downloaded = downloads.some(item => item.trackId === track.id && item.status === 'completed');
  const share = async () => {
    try {
      if (navigator.share) await navigator.share({ title: `${track.title} — ${track.artist}`, url: youtubeUrl(track) });
      else { await navigator.clipboard.writeText(youtubeUrl(track)); notify('Ссылка на трек скопирована'); }
    } catch (error) { if (error instanceof Error && error.name === 'AbortError') return; notify('Не удалось скопировать ссылку. Попробуйте ещё раз.', 'info'); }
  };
  // Smooth FLIP morph between the centered card and full-window view — without an instant DWM jump.
  const fullscreen = () => {
    const element = document.querySelector<HTMLElement>('.full-player-dialog');
    const next = !immersive;
    if (!element || settings.reduceMotion) { setImmersive(next); return; }
    const first = element.getBoundingClientRect();
    flushSync(() => setImmersive(next));
    const last = element.getBoundingClientRect();
    const dx = first.left - last.left;
    const dy = first.top - last.top;
    const sx = first.width / Math.max(1, last.width);
    const sy = first.height / Math.max(1, last.height);
    element.animate([
      { transform: `translate(${dx}px, ${dy}px) scale(${sx}, ${sy})`, transformOrigin: 'top left', borderRadius: '21px' },
      { transform: 'translate(0, 0) scale(1, 1)', transformOrigin: 'top left', borderRadius: next ? '0px' : '21px' },
    ], { duration: 420, easing: 'cubic-bezier(.2, .85, .25, 1)' });
    const art = element.querySelector<HTMLElement>('.full-player-art-wrap');
    art?.animate([{ transform: `scale(${Math.max(0.85, Math.min(1.12, sx))})` }, { transform: 'scale(1)' }], { duration: 420, easing: 'cubic-bezier(.2, .85, .25, 1)' });
  };
  return <DialogShell className={`full-player-dialog ${immersive ? 'is-immersive' : ''}`} label="Полноэкранный плеер"><div className="full-player-art-column" style={{ '--track-accent': track.accent || '#a995db' } as CSSProperties}><div className="full-player-art-wrap"><span className="full-player-vinyl" /><CoverImage src={track.cover} alt={track.title} color={track.accent} /></div><div className="full-player-heading"><h2><WordText text={track.title} step={38} maxWords={24} /></h2><button type="button" onClick={() => { submitSearch(track.artist); document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); }}><WordText text={track.artist} step={28} maxWords={12} /></button></div><p className="full-player-album"><WordText text={track.album || 'Сингл'} step={20} maxWords={12} />{player.isPreview && <span className="preview-badge">Предпросмотр</span>}</p><div className="full-player-actions"><Button variant={wave.active ? 'primary' : 'secondary'} className={`full-player-wave-button ${wave.active ? 'is-active' : ''}`} onClick={toggleWave} aria-label={wave.active ? 'Остановить волну' : 'Запустить бесконечную волну'}><Waves size={16} />{wave.active ? 'Волна играет' : 'Волна'}</Button><IconButton label={liked ? 'Убрать из любимых' : 'В любимые'} active={liked} onClick={() => toggleLike(track)}><Heart size={20} fill={liked ? 'currentColor' : 'none'} /></IconButton><IconButton label={downloaded ? 'Трек уже сохранён' : 'Скачать трек'} onClick={() => !downloaded && void downloadTrack(track)}>{downloaded ? <Check size={20} /> : <Download size={20} />}</IconButton><IconButton label="Поделиться треком" onClick={() => void share()}><ExternalLink size={19} /></IconButton><IconButton label="Открыть в YouTube Music" onClick={() => void openExternal(youtubeUrl(track))}><Waves size={19} /></IconButton><IconButton label={immersive ? 'Выйти из полноэкранного режима' : 'На весь экран'} active={immersive} onClick={fullscreen}>{immersive ? <Minimize2 size={19} /> : <Expand size={19} />}</IconButton></div><div className="full-player-controls"><IconButton label="Предыдущий трек" onClick={player.previous}><SkipBack size={23} fill="currentColor" /></IconButton><button type="button" className="main-play-button" onClick={player.togglePlay} aria-label={player.isPlaying ? 'Пауза' : 'Воспроизвести'}>{player.isLoading ? <Spinner size={22} /> : player.isPlaying ? <Pause size={22} fill="currentColor" /> : <Play size={22} fill="currentColor" />}</button><IconButton label="Следующий трек" onClick={player.next}><SkipForward size={23} fill="currentColor" /></IconButton></div><div className="player-timeline full-player-timeline"><span>{formatTime(player.position)}</span><input type="range" className="music-range" min={0} max={player.duration || 1} step={0.1} value={Math.min(player.position, player.duration || 1)} onChange={event => player.seek(Number(event.target.value))} style={{ '--range-progress': `${player.duration ? player.position / player.duration * 100 : 0}%` } as CSSProperties} aria-label="Позиция в треке" /><span>{formatTime(player.duration)}</span></div></div><div className="full-player-right"><div className="full-player-right-heading"><Equalizer playing={player.isPlaying} /><span>Ваш музыкальный момент</span></div><div className="full-player-tabs"><button type="button" className={tab === 'queue' ? 'is-active' : ''} onClick={() => setTab('queue')}><ListMusic size={16} />Очередь</button><button type="button" className={tab === 'wave' ? 'is-active' : ''} onClick={() => setTab('wave')}><Waves size={16} />Волна</button><button type="button" className={tab === 'lyrics' ? 'is-active' : ''} onClick={() => setTab('lyrics')}><Mic2 size={16} />Текст песни</button></div><div className={`full-player-tab-body dir-${tabDir}`} key={tab}>{tab === 'queue' ? <QueuePanel /> : tab === 'wave' ? <WavePanel /> : <FullPlayerLyrics />}</div></div></DialogShell>;
}

function FullPlayerLyrics() {
  const { player } = useApp();
  const [lyrics, setLyrics] = useState<LyricsResult | null>(null);
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    let active = true; setLoading(true); setLyrics(null);
    void fetchLyrics(player.currentTrack).then(result => { if (active) { setLyrics(result); setLoading(false); } }).catch(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [player.currentTrack.id]);
  return <LyricsPanel lyrics={lyrics} loading={loading} position={player.position} seek={player.seek} />;
}

function TrackContextMenu({ track: givenTrack, x, y }: { track?: Track; x: number; y: number }) {
  const { player, closeModal, modalClosing, startWave, likedIds, toggleLike, openModal, downloadTrack, openExternal, notify, page, playlists, selectedCollectionId, removeFromPlaylist } = useApp();
  const track = givenTrack || player.currentTrack;
  const liked = likedIds.includes(track.id);
  const collection = getCollection(selectedCollectionId, playlists);
  const canRemove = page === 'playlist' && collection?.isCustom && collection.trackIds.includes(track.id);
  const menuX = Math.max(12, Math.min(x, window.innerWidth - 275));
  const menuY = Math.max(12, Math.min(y, window.innerHeight - 355));
  const actions: { label: string; icon: typeof Play; action: () => void; danger?: boolean; keepOpen?: boolean }[] = [
    { label: 'Волна от этого трека', icon: Waves, action: () => { closeModal(); void startWave(track); } },
    { label: 'Слушать сейчас', icon: Play, action: () => player.playTrack(track) },
    { label: 'Слушать следующим', icon: ListStart, action: () => { player.enqueue(track, true); notify('Трек будет следующим'); } },
    { label: 'Добавить в очередь', icon: ListPlus, action: () => { player.enqueue(track); notify('Трек добавлен в очередь'); } },
    { label: liked ? 'Убрать из любимых' : 'Добавить в любимые', icon: Heart, action: () => toggleLike(track) },
    { label: 'Добавить в плейлист', icon: ListMusic, action: () => openModal('playlist', track), keepOpen: true },
    { label: !window.smoothDesktop && track.isPreview ? 'Скачать предпросмотр' : 'Скачать трек', icon: Download, action: () => void downloadTrack(track) },
    { label: 'Открыть в YouTube Music', icon: ExternalLink, action: () => void openExternal(youtubeUrl(track)) },
    ...(canRemove ? [{ label: 'Убрать из плейлиста', icon: Trash2, action: () => removeFromPlaylist(collection.id, track.id), danger: true }] : []),
  ];
  return <div className={`context-menu-backdrop ${modalClosing ? 'is-closing' : ''}`} onMouseDown={event => { if (event.target === event.currentTarget) closeModal(); }}><div className={`track-context-menu ${modalClosing ? 'is-closing' : ''}`} style={{ left: menuX, top: menuY }} role="menu" aria-label={`Действия: ${track.title}`}><div className="context-menu-track"><CoverImage src={track.cover} alt="" /><div><strong>{track.title}</strong><span>{track.artist}</span></div></div>{actions.map(({ label, icon: Icon, action, danger, keepOpen }) => <button type="button" role="menuitem" key={label} className={danger ? 'is-danger' : ''} onClick={() => { action(); if (!keepOpen) closeModal(); }}><Icon size={16} /><span>{label}</span></button>)}</div></div>;
}

function ShortcutsDialog() {
  const shortcuts = [
    ['Пробел', 'Воспроизведение / пауза'], ['Ctrl + K', 'Найти музыку'], ['Ctrl + ← / →', 'Предыдущий / следующий трек'],
    ['M', 'Выключить / включить звук'], ['L', 'Добавить текущий трек в любимые'], ['Q', 'Показать очередь'], ['/', 'Перейти к поиску'], ['Esc', 'Закрыть окно'],
  ];
  return <DialogShell className="shortcuts-dialog" label="Горячие клавиши"><span className="shortcuts-logo"><Keyboard size={31} /></span><p className="eyebrow">МУЗЫКА ПОД РУКОЙ</p><h2><WordText text="Горячие клавиши" step={40} /><span className="heading-period">.</span></h2><p className="dialog-description">Меньше кликов. Больше музыки.</p><div className="shortcuts-list">{shortcuts.map(([key, label]) => <div key={key}><span>{label}</span><kbd>{key}</kbd></div>)}</div><p className="shortcuts-note">Горячие клавиши не срабатывают, когда вы вводите текст.</p></DialogShell>;
}

function AboutDialog() {
  const { openExternal } = useApp();
  return <DialogShell className="about-dialog" label="О Smooth Music"><Brand /><h2><WordText text="Smooth Music" step={45} /><span className="heading-period">.</span></h2><p className="dialog-description">Спокойное пространство для любимой музыки,<br />вдохновлённое проектом Smooth.</p><div className="about-features"><span><MusicIcon />YouTube Music и ваша коллекция</span><span><Download size={18} />Музыка офлайн</span><span><DiscordIcon size={18} />Discord Rich Presence</span></div><p className="about-privacy">Без рекламы и аналитики. Ваши плейлисты и настройки остаются на устройстве. Вход в Google выполняется только на официальном сайте.</p><button type="button" className="about-reference" onClick={() => void openExternal('https://github.com/fursonek/smooth')}><Waves size={17} /><span>Вдохновение — fursonek/smooth</span><ExternalLink size={14} /></button><span className="about-version">Smooth Music 1.0 · Сделано для вашего ритма</span></DialogShell>;
}

export function ToastContainer() {
  const { toasts, dismissToast } = useApp();
  return <div className="toast-container" aria-live="polite" aria-atomic="false">{toasts.map(toast => <div className={`toast toast-${toast.type}`} key={toast.id} role="status"><span className="toast-icon">{toast.type === 'success' ? <CircleCheck size={19} /> : toast.type === 'error' ? <AlertCircle size={19} /> : <Info size={19} />}</span><p><WordText text={toast.message} step={22} maxWords={32} /></p><IconButton label="Скрыть сообщение" onClick={() => dismissToast(toast.id)}><X size={15} /></IconButton></div>)}</div>;
}
