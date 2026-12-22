import './style.css';
import { GameEngine } from './game/GameEngine';

const canvas = document.getElementById('game-canvas') as HTMLCanvasElement | null;
if (canvas) {
  const engine = new GameEngine(canvas);

  const cleanup = (): void => {
    engine.dispose();
  };

  window.addEventListener('beforeunload', cleanup);
  const hot = (import.meta as unknown as { hot?: { dispose: (cb: () => void) => void } }).hot;
  if (hot) {
    hot.dispose(() => {
      window.removeEventListener('beforeunload', cleanup);
      cleanup();
    });
  }
}
