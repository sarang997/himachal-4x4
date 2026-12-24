import { defineConfig } from '@playwright/test';

const port = Number(process.env.E2E_PORT ?? 4174);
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
    launchOptions: { args: ['--enable-unsafe-webgpu', '--ignore-gpu-blocklist'] },
  },
  webServer: {
    // Always exercise a fresh production build, kept apart from one that people may be playing.
    command: 'vite build apps/client --logLevel warn && vite build apps/server --logLevel warn && node scripts/preview.mjs',
    env: { PORT: String(port), BUILD_DIR: 'dist-test' },
    url: `http://127.0.0.1:${port}/health`,
    timeout: 60_000,
  },
});
