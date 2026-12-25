import { JourneyDrive, SoloDrive } from '@switchback/netcode';
import { initPhysics, seedOf } from '@switchback/sim';
import { getMap } from '@switchback/world';
import { GameAudio, openAudio } from './audio/game-audio.ts';
import { loadLibrary } from './audio/library.ts';
import type {} from './bench.ts';
import { Game } from './game.ts';
import { JourneyScenery } from './journey/journey-scenery.ts';
import { loadJourney } from './journey/loader.ts';
import { startingPlace } from './journey/start.ts';
import { Multiplayer } from './multiplayer.ts';
import { JourneyCard } from './ui/journey-card.ts';
import { loadTruckAsset } from './render/detailed-truck.ts';
import { createReflections } from './render/environment.ts';
import { createFallbackProps } from './render/props-fallback.ts';
import { loadPropAsset } from './render/props.ts';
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
  // Public builds only offer the valley. The proving ground is a test track, and the journey is still being built.
  const query = new URLSearchParams(location.search);
  const { MODE } = import.meta.env;
  const asked = MODE === 'production' ? null : query.get('map') ?? (MODE === 'himachal' ? 'himachal' : null);
  const loading = asked ? null : loadValley();
  const setting = asked === 'himachal' ? loadJourney(144) : null;
  setting?.catch(() => undefined);
  const library = loadLibrary(asked === 'himachal');
  // It can fail before the game is there to say so.
  library.catch(() => undefined);
  const speakers = openAudio();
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
  const [asset, props, valley, journey] = await Promise.all([
    loadTruckAsset(reflections).catch((error: unknown) => {
      console.warn('The detailed truck could not load, so a simpler one stands in.', message(error));
      return null;
    }),
    loadPropAsset().catch((error: unknown) => {
      console.warn('The roadside models could not load, so plain ones stand in.', message(error));
      return createFallbackProps();
    }),
    loading,
    setting,
    physics,
  ]);

  let drive;
  let scenery;
  if (journey) {
    // Every journey has weather of its own, unless the address asks for one that is known.
    const seed = query.has('sky') ? Number(query.get('sky')) : seedOf(Math.floor(Date.now() / 1000) % 100_000);
    drive = new JourneyDrive(journey.land, startingPlace(journey.land, query.get('from')), { hour: Number(query.get('hour') ?? 8), seed });
    scenery = new JourneyScenery({ ...journey, props });
    scenery.watch(drive);
  } else {
    const map = valley?.map ?? getMap('proving-ground')!;
    drive = new SoloDrive(map, map.spawns[1]);
    scenery = valley ? new ValleyScenery(valley, reflections, props) : new ProvingScenery(map);
  }
  game = new Game(gfx, drive, scenery, ui, asset, { ...props, reflections }, new GameAudio(drive.sim.map, library, speakers));
  const multiplayer = journey ? null : new Multiplayer(game, ui);
  if (journey) new JourneyCard(game, ui);
  await game.warmUp();
  await multiplayer?.resume();
  if (import.meta.env.DEV || import.meta.env.MODE === 'bench') {
    window.__game = game;
    window.__tools = (await import('./bench.ts')).tools;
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
