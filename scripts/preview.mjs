import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { root, runTogether } from './processes.mjs';

// Serves the production client and server from one origin, as a deployment would.
const build = process.env.BUILD_DIR ?? 'dist';
const client = join(root, 'apps/client', build);
const server = join(root, 'apps/server', build, 'main.js');
if (!existsSync(join(client, 'index.html')) || !existsSync(server)) {
  console.error('Nothing to preview. Run "pnpm build" first.');
  process.exit(1);
}
runTogether([{ args: [server], env: { CLIENT_DIR: client, PORT: process.env.PORT ?? '4173' } }]);
