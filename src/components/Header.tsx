import { useEffect, useRef, useState } from 'react';
import { ArrowRight, ChevronDown, Menu, Moon, Music2, PanelLeftClose, PanelLeftOpen, PanelRightClose, PanelRightOpen, Search, Sun, X } from 'lucide-react';
import type { Page } from '../types';
import { useApp } from '../context/AppContext';
import { DiscordIcon, GoogleIcon, IconButton, Spinner } from './common';
import { CoverImage } from './common';
import { WordText } from './AnimatedText';

const PAGE_LABELS: Record<Page, string> = { home: 'Главная', search: 'Открытия', library: 'Коллекция', liked: 'Любимые треки', history: 'Недавние', downloads: 'Загрузки', playlist: 'Плейлист', settings: 'Настройки' };

export function Header() {
  const { page, navigate, searchQuery, setSearchQuery, submitSearch, searchResults, searchLoading, knownTracks, player, rpcStatus, settings, updateSettings, openModal, user, setSidebarOpen, showNowPlaying, setShowNowPlaying } = useApp();
  const isLight = settings.theme === 'system' ? window.matchMedia('(prefers-color-scheme: light)').matches : settings.theme === 'light';
  const [focused, setFocused] = useState(false);
  const searchBox = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const query = searchQuery.trim().toLocaleLowerCase();
  const localResults = query.length >= 2 ? knownTracks.filter(track => `${track.title} ${track.artist} ${track.album}`.toLocaleLowerCase().includes(query)).slice(0, 4) : [];
  const results = [...localResults, ...searchResults.filter(track => !localResults.some(local => local.id === track.id))].slice(0, 5);
  const showSuggestions = focused && page !== 'search';

  useEffect(() => {
    const listener = (event: MouseEvent) => { if (!searchBox.current?.contains(event.target as Node)) setFocused(false); };
    document.addEventListener('mousedown', listener);
    return () => document.removeEventListener('mousedown', listener);
  }, []);

  return <header className="topbar">
    <div className="topbar-breadcrumb"><IconButton label="Открыть меню" className="mobile-menu" onClick={() => setSidebarOpen(true)}><Menu size={21} /></IconButton><IconButton label={settings.sidebarCollapsed ? 'Развернуть боковую панель' : 'Свернуть боковую панель'} className="sidebar-collapse-toggle topbar-sidebar-toggle" onClick={() => updateSettings({ sidebarCollapsed: !settings.sidebarCollapsed })}>{settings.sidebarCollapsed ? <PanelLeftOpen size={17} /> : <PanelLeftClose size={17} />}</IconButton><Music2 size={16} /><span>Музыка</span><i>/</i><strong><WordText text={PAGE_LABELS[page]} step={30} /></strong></div>
    <div className={`global-search ${focused ? 'is-focused' : ''}`} ref={searchBox}>
      <form onSubmit={event => { event.preventDefault(); submitSearch(); setFocused(false); input.current?.blur(); }}>
        <button type="submit" aria-label="Найти музыку" className="search-submit"><Search size={18} /></button>
        <input ref={input} id="global-search" value={searchQuery} onChange={event => { setSearchQuery(event.target.value); setFocused(true); }} onFocus={() => setFocused(true)} placeholder="Треки, исполнители, плейлисты" autoComplete="off" aria-label="Поиск музыки" aria-expanded={showSuggestions} />
        {searchQuery ? <IconButton label="Очистить поиск" className="clear-search" onClick={() => { setSearchQuery(''); input.current?.focus(); }}><X size={15} /></IconButton> : <kbd>Ctrl K</kbd>}
      </form>
      {showSuggestions && <div className="search-suggestions">
        {query.length < 2 ? <><span className="suggestion-label">С ЧЕГО НАЧНЁМ?</span><p className="suggestion-hint">Ваш следующий любимый трек уже где-то рядом.</p><div className="search-query-chips">{['Tame Impala', 'Arctic Monkeys', 'Midnight City'].map(text => <button type="button" key={text} onMouseDown={event => event.preventDefault()} onClick={() => { submitSearch(text); setFocused(false); }}>{text}</button>)}</div></>
          : <><span className="suggestion-label">{localResults.length ? 'МУЗЫКА ДЛЯ ВАС' : 'РЕЗУЛЬТАТЫ YOUTUBE MUSIC'}{searchLoading && <Spinner size={13} />}</span>{results.map(track => <button type="button" key={track.id} className="search-suggestion-track" onMouseDown={event => event.preventDefault()} onClick={() => { player.playTrack(track, results); setFocused(false); input.current?.blur(); }}><CoverImage src={track.cover} alt="" /><span><strong>{track.title}</strong><small>{track.artist}</small></span><ArrowRight size={15} /></button>)}{!results.length && !searchLoading && <p className="suggestion-hint">Нажмите Enter, чтобы поискать в каталоге YouTube Music.</p>}<button type="button" className="all-search-results" onMouseDown={event => event.preventDefault()} onClick={() => { submitSearch(); setFocused(false); }}>Все результаты <ArrowRight size={15} /></button></>}
      </div>}
    </div>
    <div className="topbar-actions">
      <IconButton label={isLight ? 'Включить тёмную тему' : 'Включить светлую тему'} className="theme-quick-toggle" onClick={() => updateSettings({ theme: isLight ? 'dark' : 'light' })}><span key={isLight ? 'moon' : 'sun'} className="theme-icon-swap">{isLight ? <Moon size={17} /> : <Sun size={17} />}</span></IconButton>
      <button type="button" className={`presence-pill ${rpcStatus.connected ? 'is-connected' : ''}`} onClick={() => openModal('rpc')} title={rpcStatus.connected ? 'Discord подключён' : 'Настроить Discord Rich Presence'}><DiscordIcon size={16} /><span>Discord Presence</span><i className={settings.rpcEnabled ? 'enabled-dot' : ''} /></button>
      <IconButton label={showNowPlaying ? 'Скрыть панель плеера' : 'Показать панель плеера'} className="panel-toggle" onClick={() => setShowNowPlaying(!showNowPlaying)}>{showNowPlaying ? <PanelRightClose size={18} /> : <PanelRightOpen size={18} />}</IconButton>
      <span className="topbar-divider" />
      <button type="button" className="header-login" onClick={() => user.loggedIn ? navigate('settings') : openModal('login')}><span className={`header-account-icon ${user.loggedIn ? 'is-logged-in' : ''}`}>{user.loggedIn ? (user.user?.avatar ? <img src={user.user.avatar} alt="" /> : user.user?.name.charAt(0)) : <GoogleIcon size={17} />}</span><span>{user.loggedIn ? user.user?.name.split(' ')[0] : 'Войти'}</span><ChevronDown size={13} /></button>
    </div>
  </header>;
}
