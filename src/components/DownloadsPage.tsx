import { useState } from 'react';
import { Check, Download, FolderOpen, Headphones, Music2, Play, RefreshCw, Search, ShieldCheck, SlidersHorizontal, X } from 'lucide-react';
import type { DownloadItem, Track } from '../types';
import { useApp } from '../context/AppContext';
import { pluralTracks } from '../lib/utils';
import { openDownloadFolderInShell, scanDownloadsFolder } from '../lib/api';
import { Button, CoverImage, IconButton, SectionHeader, Spinner } from './common';
import { PageHeading } from './Library';

export function DownloadsPage() {
  const { downloads, navigate, settings, player, findKnownTrack, downloadTrack, cancelTrackDownload, notify, openExternal, updateSettings } = useApp();
  const [scanningFolder, setScanningFolder] = useState(false);
  const active = downloads.filter(item => ['queued', 'downloading', 'error'].includes(item.status));
  const completed = downloads.filter(item => item.status === 'completed');

  const downloadToTrack = (item: DownloadItem): Track => {
    const known = !item.discovered ? findKnownTrack(item.trackId) : undefined;
    return {
      id: item.trackId,
      title: item.title || known?.title || 'Локальный трек',
      artist: item.artist || known?.artist || 'Локальный файл',
      album: item.album || known?.album || (item.discovered ? 'Папка загрузок' : 'Загруженные треки'),
      cover: item.cover || known?.cover || '',
      videoId: item.discovered ? '' : known?.videoId || '',
      duration: item.duration || known?.duration || 0,
      audioUrl: item.url,
      isPreview: Boolean(item.isPreview),
      localItemId: item.discovered ? item.id : undefined,
    };
  };

  const playDownload = (item: DownloadItem) => {
    const queueTracks = completed.filter(entry => Boolean(entry.url)).map(downloadToTrack);
    player.playTrack(downloadToTrack(item), queueTracks.length ? queueTracks : undefined);
  };
  const openFile = (item: DownloadItem) => {
    if (window.smoothDesktop && item.filePath) void window.smoothDesktop.revealFile(item.filePath);
    else if (item.url) void openExternal(item.url);
    else notify('Файл сохранён в папке загрузок на вашем устройстве.', 'info');
  };
  const openFolder = async () => {
    if (window.smoothDesktop) {
      try { await openDownloadFolderInShell(); }
      catch { notify('Не удалось открыть папку загрузок.', 'error'); }
      return;
    }
    if (settings.downloadDirectory) {
      try { await navigator.clipboard?.writeText(settings.downloadDirectory); notify(`Путь к папке скопирован: ${settings.downloadDirectory}`, 'info'); }
      catch { notify(`Папка загрузок: ${settings.downloadDirectory}`, 'info'); }
    }
  };
  const refreshFolder = async () => {
    if (scanningFolder) return;
    setScanningFolder(true);
    try {
      const result = await scanDownloadsFolder();
      if (result.directory) updateSettings({ downloadDirectory: result.directory });
      const foundCount = result.downloads.filter(item => item.status === 'completed').length;
      notify(foundCount ? `Папка синхронизирована: ${pluralTracks(foundCount)} доступно офлайн` : 'Папка проверена — новых аудиофайлов пока нет', 'info');
    } catch (error) {
      notify(error instanceof Error ? error.message : 'Не удалось проверить папку загрузок.', 'error');
    } finally { setScanningFolder(false); }
  };
  const retry = (item: DownloadItem) => {
    const track = findKnownTrack(item.trackId);
    if (track) void downloadTrack(track);
    else notify('Найдите этот трек в поиске и попробуйте скачать ещё раз.', 'info');
  };

  return <div className="downloads-page page-enter">
    <PageHeading eyebrow="МУЗЫКА БЕЗ ГРАНИЦ" title="Загрузки" description="Музыка, сохранённая на вашем устройстве.">
      <div className="downloads-heading-actions">
        <Button variant="secondary" onClick={() => void openFolder()}><FolderOpen size={15} />Открыть папку</Button>
        <Button variant="secondary" disabled={scanningFolder} onClick={() => void refreshFolder()}><RefreshCw size={15} className={scanningFolder ? 'spinner' : ''} />Проверить папку</Button>
        <Button onClick={() => navigate('settings')}><SlidersHorizontal size={15} />Настройки</Button>
      </div>
    </PageHeading>
    {!window.smoothDesktop && <p className="downloads-demo-note">В веб-превью сохраняются 30-секундные предпросмотры. Полные загрузки доступны в настольном приложении после входа в YouTube Music.</p>}
    {active.length > 0 && <section className="active-downloads"><SectionHeader title="Собираем вашу музыку" subtitle="Файлы сохраняются на этом устройстве" />{active.map(item => <div className={`download-item is-${item.status}`} key={item.id}><CoverImage src={item.cover} alt={item.title} /><div className="download-item-info"><strong>{item.title}</strong><span>{item.artist}{item.isPreview && ' · Предпросмотр, 30 сек.'}</span>{item.status === 'error' ? <small className="download-error-message">{item.error || 'Не удалось сохранить файл. Проверьте подключение и повторите попытку.'}</small> : <div className="download-progress-line"><span style={{ width: `${item.progress || 2}%` }} /></div>}</div><div className="download-status">{item.status === 'error' ? <button type="button" onClick={() => retry(item)}>Повторить</button> : <><Spinner size={14} /><span>{item.status === 'queued' ? 'В очереди' : `${Math.round(item.progress)}%`}</span></>}</div><IconButton label="Отменить загрузку" onClick={() => void cancelTrackDownload(item.id)}><X size={17} /></IconButton></div>)}</section>}
    {downloads.length === 0 ? <>
      <section className="downloads-empty-hero"><div className="downloads-illustration" aria-hidden="true"><div className="download-record record-back" /><div className="download-record record-front"><Music2 size={29} strokeWidth={1.3} /></div><span className="download-file-icon"><Download size={22} /></span><span className="download-check-badge"><Check size={15} /></span><span className="download-orbit" /></div><div className="downloads-empty-copy"><span className="eyebrow">ВАШ ЛИЧНЫЙ АРХИВ</span><h2>Музыка<br />офлайн<span>.</span></h2><p>Сохраните треки или просто скиньте<br />любые аудиофайлы в папку загрузок плеера.</p><Button variant="primary" onClick={() => navigate('search')}><Search size={16} />Найти любимую музыку</Button></div></section>
      <div className="download-benefits"><div><span className="benefit-icon"><FolderOpen size={22} /></span><h3>Скидывай откуда угодно</h3><p>Файлы из браузера, Telegram или проводника<br />появятся здесь автоматически.</p></div><div><span className="benefit-icon"><Headphones size={22} /></span><h3>В вашем ритме</h3><p>Слушайте локальную музыку офлайн<br />и в любой момент.</p></div><div><span className="benefit-icon"><ShieldCheck size={22} /></span><h3>Все форматы</h3><p>MP3, FLAC, OGG, Opus, WAV, M4A, WMA —<br />формат определяется сам.</p></div></div>
    </> : <section className="completed-downloads"><SectionHeader title="Всегда под рукой" subtitle={completed.length ? `${pluralTracks(completed.length)} в вашей локальной библиотеке · папка отслеживается автоматически` : 'Готовые треки и файлы из папки появятся здесь'} />{completed.length ? <div className="completed-download-list">{completed.map(item => <div className="download-item completed-download" key={item.id}><button type="button" className="download-play-cover" onClick={() => playDownload(item)} aria-label={`Слушать ${item.title}`}><CoverImage src={item.cover} alt={item.title} /><span><Play size={16} fill="currentColor" /></span></button><div className="download-item-info"><strong>{item.title}</strong><span>{item.artist}{item.isPreview && ' · Предпросмотр, 30 сек.'}{item.discovered && item.album ? ` · ${item.album}` : ''}</span></div><span className="download-complete-status" data-discovered={item.discovered ? 'true' : 'false'}><Check size={14} />{item.discovered ? 'В папке' : 'Сохранён'}<i>·</i>{item.format.toUpperCase()}</span><IconButton label="Показать файл в папке" onClick={() => openFile(item)}><FolderOpen size={18} /></IconButton></div>)}</div> : <div className="download-pending-note"><Spinner size={20} /><p>Совсем скоро ваша музыка будет здесь.</p></div>}</section>}
    <div className="downloads-local-note" title={settings.downloadDirectory || ''}><FolderOpen size={17} /><span>{settings.downloadDirectory || 'Ваши файлы сохраняются локально в папку загрузок.'}</span><button type="button" onClick={() => navigate('settings')}><SlidersHorizontal size={14} />Изменить папку</button></div>
    <p className="downloads-legal-note">Плеер автоматически видит все аудиофайлы в этой папке — откуда бы они ни были скачаны. Сохраняйте музыку, на использование которой у вас есть права.</p>
  </div>;
}
