import './style.css';
import { GameEngine } from './game/GameEngine';

const canvas = document.getElementById('game-canvas') as HTMLCanvasElement | null;
if (canvas) {
  const params = new URLSearchParams(window.location.search);
  const demoMode = params.get('demo') === '1';
  const recordMode = params.get('record') === '1';

  const engine = new GameEngine(
    canvas,
    demoMode ? { demo: { width: 1920, height: 1080 } } : {}
  );

  let disposeDemo: (() => void) | null = null;
  if (demoMode && engine.isDemoReady()) {
    void import('./game/DemoDirector').then(({ DemoDirector }) => {
      const director = new DemoDirector(engine, { record: recordMode });
      disposeDemo = () => director.dispose();
      void director.start();
    });
  }

  const cleanup = (): void => {
    disposeDemo?.();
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
