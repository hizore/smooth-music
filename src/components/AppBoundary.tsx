import { Component } from 'react';
import type { ErrorInfo, ReactNode } from 'react';
import { RefreshCw, Waves } from 'lucide-react';

interface Props { children: ReactNode }
interface State { failed: boolean }

export class AppBoundary extends Component<Props, State> {
  state: State = { failed: false };
  static getDerivedStateFromError(): State { return { failed: true }; }
  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('Smooth Music could not render:', error, info.componentStack);
  }
  render() {
    if (!this.state.failed) return this.props.children;
    return <main className="recovery-screen"><span className="recovery-mark"><Waves size={32} /></span><h1>Вернёмся в ваш ритм.</h1><p>Не получилось открыть плеер.<br />Ваши любимые треки и плейлисты сохранены.</p><button type="button" className="button button-primary" onClick={() => window.location.reload()}><RefreshCw size={16} />Открыть Smooth Music</button></main>;
  }
}
