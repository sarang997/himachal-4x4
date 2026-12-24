import { TICK_RATE } from '@switchback/protocol';
import { roomLoad } from './drive-room.ts';
import { startServer, type RunningServer } from './server.ts';

const port = Number(process.env.PORT ?? 2567);
const host = process.env.HOST ?? '127.0.0.1';
if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error(`Invalid PORT: ${process.env.PORT}`);

let server: RunningServer;
try {
  server = await startServer({ port, host, clientDir: process.env.CLIENT_DIR, mapId: process.env.MAP });
} catch (error) {
  const taken = (error as NodeJS.ErrnoException).code === 'EADDRINUSE';
  console.error(taken ? `[server] Port ${port} is in use. Set PORT to another value.` : error);
  process.exit(1);
}
console.log(`[server] http://${host}:${server.port} ready, rooms tick at ${TICK_RATE} Hz (health at /health)`);

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    // Tells every driver that the drive is over instead of leaving them to time out.
    void server.stop().finally(() => process.exit(0));
    setTimeout(() => process.exit(0), 3000).unref();
  });
}

let reportedDrops = 0;
setInterval(() => {
  const { droppedTicks, backlogTicks } = roomLoad().stats;
  if (droppedTicks > reportedDrops) console.warn(`[server] fell behind: dropped ${droppedTicks - reportedDrops} ticks, backlog ${backlogTicks}`);
  reportedDrops = droppedTicks;
}, 5000).unref();
