import { initPhysics } from '@switchback/sim';
import { getMap } from '@switchback/world';
import type {} from './bench.ts';
import { Game } from './game.ts';
import { Multiplayer } from './multiplayer.ts';
import { loadTruckAsset } from './render/detailed-truck.ts';
import { createReflections } from './render/environment.ts';
import { ProvingScenery } from './render/proving-scenery.ts';
import { createRenderer } from './render/renderer.ts';
import { showRecoveryScreen } from './ui/recovery-screen.ts';
import { loadValley } from './valley/builder.ts';
import { ValleyScenery } from './valley/scenery.ts';

const message = (error: unknown): string => (error instanceof Error ? error.message : String(error));

async function boot(): Promise<void> {
  const canvas = document.querySelector<HTMLCanvasElement>('#view')!;
  const ui = document.querySelector<HTMLElement>('#ui')!;
  let game: Game | null = null;

  const physics = initPhysics();
  // The proving ground is a test track. Public builds only offer the valley.
  const testTrack = import.meta.env.MODE !== 'production' && new URLSearchParams(location.search).get('map') === 'proving-ground';
  const loading = testTrack ? null : loadValley();
  let gfx;
  try {
    gfx = await createRenderer(canvas, (reason) => {
      game?.stop();
      showRecoveryScreen('Graphics stopped responding', reason);
    });
  } catch (error) {
    showRecoveryScreen('3D graphics could not start', message(error));
    return;
  }
  const reflections = createReflections(gfx.renderer);
  const [asset, valley] = await Promise.all([
    loadTruckAsset(reflections).catch((error: unknown) => {
      console.warn('The detailed truck could not load, so a simpler one stands in.', message(error));
      return null;
    }),
    loading,
    physics,
  ]);

  const map = valley?.map ?? getMap('proving-ground')!;
  game = new Game(gfx, map, valley ? new ValleyScenery(valley, reflections) : new ProvingScenery(map), ui, asset);
  const multiplayer = new Multiplayer(game, ui);
  await game.warmUp();
  await multiplayer.resume();
  if (import.meta.env.DEV || import.meta.env.MODE === 'bench') {
    window.__game = game;
    window.__tools = (await import('./bench.ts')).tools;
    const query = new URLSearchParams(location.search);
    if (query.has('bench')) (await import('./bench.ts')).startBench(game, gfx);
    if (query.has('tour')) (await import('./bench.ts')).startTour(game, gfx);
  }
  game.start();
  document.getElementById('loading')?.remove();
  document.documentElement.dataset.ready = 'true';
}

boot().catch((error: unknown) => {
  console.error(error);
  showRecoveryScreen('Switchback could not start', message(error));
});
