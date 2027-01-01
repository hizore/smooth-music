import { createRoot } from 'react-dom/client';
import App from './App';
import { setDesktopStorage } from './lib/utils';
import './styles.css';

async function start() {
  if (window.smoothDesktop?.getUiState) {
    try {
      const state = await Promise.race([
        window.smoothDesktop.getUiState(),
        new Promise<undefined>(resolve => window.setTimeout(() => resolve(undefined), 2500)),
      ]);
      if (state && typeof state === 'object' && !Array.isArray(state)) setDesktopStorage(state);
    } catch { /* Keep a usable local collection if saved state cannot be read. */ }
  }
  createRoot(document.getElementById('root')!).render(<App />);
}

void start();
