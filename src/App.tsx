import { useEffect, useRef, useState } from 'react';
import { Minus, Square, X } from 'lucide-react';
import { AppProvider, useApp } from './context/AppContext';
import { AppBoundary } from './components/AppBoundary';
import { Sidebar } from './components/Sidebar';
import { Header } from './components/Header';
import { Home } from './components/Home';
import { NowPlaying } from './components/NowPlaying';
import { PlayerBar } from './components/PlayerBar';
import { HistoryPage, LibraryPage, LikedPage, PlaylistPage } from './components/Library';
import { SearchPage } from './components/SearchPage';
import { DownloadsPage } from './components/DownloadsPage';
import { SettingsPage } from './components/SettingsPage';
import { ModalManager, ToastContainer } from './components/Modals';
import { isDesktop, desktop } from './lib/api';
import { SmoothMark } from './components/common';

function DesktopTitlebar() {
  const [maximized, setMaximized] = useState(false);
  useEffect(() => {
    void desktop()?.getWindowState?.().then(state => setMaximized(state.maximized));
    return desktop()?.onWindowStateChanged?.(state => setMaximized(state.maximized));
  }, []);
  return <div className="desktop-titlebar"><div className="desktop-app-name"><SmoothMark size={16} /><span>Smooth Music</span></div><div className="desktop-window-controls"><button type="button" aria-label="Свернуть окно" onClick={() => void desktop()?.minimizeWindow?.()}><Minus size={15} /></button><button type="button" aria-label={maximized ? 'Восстановить окно' : 'Развернуть окно'} onClick={() => void desktop()?.toggleMaximizeWindow?.()}>{maximized ? <span className="restore-window-icon" /> : <Square size={11} />}</button><button type="button" className="desktop-close-window" aria-label="Закрыть приложение" onClick={() => void desktop()?.closeWindow?.()}><X size={16} /></button></div></div>;
}

function AppShell() {
  const { page, showNowPlaying, settings } = useApp();
  const mainScroll = useRef<HTMLDivElement>(null);
  const customTitlebar = isDesktop() && (window.smoothDesktop?.platform || 'win32') === 'win32';
  useEffect(() => { mainScroll.current?.scrollTo({ top: 0, behavior: 'instant' }); }, [page]);
  return <div className={`app-shell ${customTitlebar ? 'is-desktop' : ''} ${showNowPlaying ? '' : 'without-now-playing'} ${settings.sidebarCollapsed ? 'sidebar-collapsed' : ''}`}>
    {customTitlebar && <DesktopTitlebar />}
    <div className="app-ambient" aria-hidden="true"><div className="ambient-glow ambient-violet" /><div className="ambient-glow ambient-rose" /><div className="ambient-glow ambient-blue" /></div>
    <Sidebar />
    <div className="workspace">
      <Header />
      <div className="workspace-content">
        <div className="main-scroll" ref={mainScroll}><main className={`main-content content-${page}`}>{page === 'home' && <Home />}{page === 'search' && <SearchPage />}{page === 'library' && <LibraryPage />}{page === 'liked' && <LikedPage />}{page === 'history' && <HistoryPage />}{page === 'downloads' && <DownloadsPage />}{page === 'playlist' && <PlaylistPage />}{page === 'settings' && <SettingsPage />}</main></div>
        {showNowPlaying && <NowPlaying />}
      </div>
    </div>
    <PlayerBar />
    <ModalManager />
    <ToastContainer />
  </div>;
}

export default function App() {
  return <AppBoundary><AppProvider><AppShell /></AppProvider></AppBoundary>;
}
