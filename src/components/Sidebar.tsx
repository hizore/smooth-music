import { ArrowUpRight, Car, Download, Heart, History, House, Keyboard, LibraryBig, Moon, Plus, Settings2, Sparkles, Waves, X } from 'lucide-react';
import type { Page, Playlist } from '../types';
import { useApp } from '../context/AppContext';
import { Brand, GoogleIcon, IconButton } from './common';

export function PlaylistIcon({ playlist, size = 16 }: { playlist: Playlist; size?: number }) {
  const Icon = playlist.icon === 'moon' ? Moon : playlist.icon === 'car' ? Car : playlist.icon === 'sparkles' ? Sparkles : Waves;
  return <Icon size={size} strokeWidth={1.8} />;
}

export function Sidebar() {
  const { page, navigate, playlists, selectedCollectionId, openCollection, openModal, user, likedIds, downloads, sidebarOpen, setSidebarOpen, hasPlayed, settings } = useApp();
  const collapsed = Boolean(settings.sidebarCollapsed);
  const completedDownloads = downloads.filter(item => item.status === 'completed').length;
  const libraryItems: { page: Page; label: string; icon: typeof Heart; count?: number }[] = [
    { page: 'liked', label: 'Любимые треки', icon: Heart, count: likedIds.length },
    { page: 'history', label: 'Недавние', icon: History },
    { page: 'downloads', label: 'Загрузки', icon: Download, count: completedDownloads || undefined },
  ];
  return <>
    {sidebarOpen && <button type="button" className="sidebar-backdrop" aria-label="Закрыть меню" onClick={() => setSidebarOpen(false)} />}
    <aside className={`sidebar ${sidebarOpen ? 'is-open' : ''}`}>
      <div className="sidebar-brand"><button type="button" onClick={() => navigate('home')} aria-label="Smooth Music — главная"><Brand /></button><IconButton label="Закрыть меню" className="mobile-close" onClick={() => setSidebarOpen(false)}><X size={20} /></IconButton></div>
      <nav className="main-nav" aria-label="Основная навигация">
        <p className="nav-section-label">МУЗЫКА</p>
        <button type="button" title={collapsed ? 'Главная' : undefined} className={`nav-item ${page === 'home' ? 'is-selected' : ''}`} onClick={() => navigate('home')}><House size={19} /><span>Главная</span>{page === 'home' && <i className="nav-active-dot" />}</button>
        <button type="button" title={collapsed ? 'Открытия' : undefined} className={`nav-item ${page === 'search' ? 'is-selected' : ''}`} onClick={() => { navigate('search'); window.setTimeout(() => document.querySelector<HTMLInputElement>('#global-search')?.focus(), 50); }}><Sparkles size={19} /><span>Открытия</span></button>
        <button type="button" title={collapsed ? 'Моя коллекция' : undefined} className={`nav-item ${page === 'library' ? 'is-selected' : ''}`} onClick={() => navigate('library')}><LibraryBig size={19} /><span>Моя коллекция</span></button>
      </nav>
      <nav className="library-nav" aria-label="Моя библиотека">
        <p className="nav-section-label">ВАША БИБЛИОТЕКА</p>
        {libraryItems.map(({ page: itemPage, label, icon: Icon, count }) => <button type="button" key={itemPage} title={collapsed ? label : undefined} className={`nav-item ${page === itemPage ? 'is-selected' : ''}`} onClick={() => navigate(itemPage)}><Icon size={18} /><span>{label}</span>{typeof count === 'number' && count > 0 && <span className="nav-count">{count}</span>}</button>)}
      </nav>
      <div className="playlists-nav">
        <div className="playlists-nav-heading"><p className="nav-section-label">ПЛЕЙЛИСТЫ</p><IconButton label="Создать плейлист" onClick={() => openModal('createPlaylist')}><Plus size={17} /></IconButton></div>
        <div className="sidebar-playlists">
          {playlists.map(playlist => <button type="button" key={playlist.id} title={collapsed ? playlist.title : undefined} className={`playlist-nav-item ${page === 'playlist' && selectedCollectionId === playlist.id ? 'is-selected' : ''}`} onClick={() => openCollection(playlist.id)}><span className="playlist-icon" style={{ color: playlist.color, background: `${playlist.color}18` }}><PlaylistIcon playlist={playlist} /></span><span>{playlist.title}</span></button>)}
        </div>
      </div>
      <div className="sidebar-bottom">
        {!user.loggedIn ? <div className="google-login-card"><div className="google-card-heading"><span className="google-icon-box"><GoogleIcon size={18} /></span><strong>YouTube Music</strong></div><p>Любимые треки и плейлисты<br />из вашего аккаунта.</p><button type="button" className="google-card-button" onClick={() => openModal('login')}>Войти через Google<ArrowUpRight size={15} /></button></div>
          : <button type="button" className="sidebar-user" onClick={() => navigate('settings')}><span className="user-avatar">{user.user?.avatar ? <img src={user.user.avatar} alt="" /> : user.user?.name.charAt(0) || 'G'}</span><span><strong>{user.user?.name || 'Ваш аккаунт'}</strong><small>Аккаунт подключён</small></span><ArrowUpRight size={15} /></button>}
        <div className="sidebar-footer"><button type="button" title={collapsed ? 'Настройки' : undefined} className={`nav-item settings-nav ${page === 'settings' ? 'is-selected' : ''}`} onClick={() => navigate('settings')}><Settings2 size={18} /><span>Настройки</span></button><IconButton label="Горячие клавиши" onClick={() => openModal('shortcuts')}><Keyboard size={16} /></IconButton></div>
        <div className="app-version"><span className="version-dot" />{!user.loggedIn && !hasPlayed ? 'Демо-коллекция' : 'Локальная коллекция'}<span>v1.0</span></div>
      </div>
    </aside>
  </>;
}
