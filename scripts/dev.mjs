import { runTogether, viteBin } from './processes.mjs';

// A generic PORT in the shell must not make the game server collide with Vite.
const port = process.env.SERVER_PORT ?? '2567';

runTogether([
  {
    args: ['--watch-path=apps/server/src', '--watch-path=packages', '--watch-preserve-output', 'apps/server/src/main.ts'],
    env: { PORT: port },
  },
  { args: [viteBin, 'apps/client'], env: { SERVER_ORIGIN: `http://127.0.0.1:${port}` } },
]);
