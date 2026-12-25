import { Game } from './core/Game';

const canvas = document.getElementById('render-canvas') as HTMLCanvasElement;
const game = new Game(canvas);
game.init().catch((err) => {
  console.error('Failed to start Transport Life 3D', err);
  const root = document.getElementById('ui-root')!;
  root.innerHTML = `<div style="color:#fff;padding:2rem;font-family:sans-serif">Failed to start: ${(err as Error).message}</div>`;
});

// Let the browser's own page-visibility handling keep the rAF loop paused while backgrounded;
// Clock.tick's frameTime clamp prevents a huge physics jump when the tab resumes.
