import { defineConfig } from '@playwright/test';

const port = Number(process.env.E2E_PORT ?? 4174);
/** The journey has a build and a server of its own. The port in between belongs to `pnpm himachal`. */
const journeyPort = port + 2;
/** Set when only one part is asked for, so that the other one is not built for nothing. */
const only = process.argv.join(' ').match(/--project[= ](\w+)/)?.[1];
/** Always exercises a fresh production build, kept apart from one that people may be playing. */
const serve = (mode: string, build: string, on: number) => ({
  command: `vite build apps/client --mode ${mode} --logLevel warn && vite build apps/server --logLevel warn && node scripts/preview.mjs`,
  env: { PORT: String(on), BUILD_DIR: build },
  url: `http://127.0.0.1:${on}/health`,
  timeout: 180_000,
});
/** Installed browser to drive. Set to "bundled" after running `pnpm exec playwright install chromium`. */
const channel = process.env.E2E_CHANNEL ?? 'chrome';

export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 60_000,
  // One worker per file. Multiplayer tests open up to five games each, and running them side by side starves the server.
  fullyParallel: false,
  workers: 2,
  reporter: [['list'], ['html', { open: 'never' }]],
  use: {
    baseURL: `http://127.0.0.1:${port}`,
    viewport: { width: 1280, height: 720 },
    screenshot: 'only-on-failure',
    ...(channel === 'bundled' ? {} : { channel }),
    // Sound is mixed as usual but sent nowhere, so tests are quiet and need no speakers. It waits for a key or a click, as it does for players.
    launchOptions: { args: ['--enable-unsafe-webgpu', '--ignore-gpu-blocklist', '--disable-audio-output', '--autoplay-policy=document-user-activation-required'] },
  },
  projects: [
    { name: 'valley', testIgnore: '**/himachal.spec.ts' },
    { name: 'himachal', testMatch: '**/himachal.spec.ts', use: { baseURL: `http://127.0.0.1:${journeyPort}` } },
  ],
  webServer: [
    ...(only === 'himachal' ? [] : [serve('production', 'dist-test', port)]),
    ...(only === 'valley' ? [] : [serve('himachal', 'dist-himachal-test', journeyPort)]),
  ],
});
