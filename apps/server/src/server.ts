import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { Server } from '@colyseus/core';
import { WebSocketTransport } from '@colyseus/ws-transport';
import { PROTOCOL_VERSION, ROOM_NAME, TICK_RATE, type HealthReport } from '@switchback/protocol';
import { initPhysics } from '@switchback/sim';
import { DEFAULT_MAP, getMap } from '@switchback/world';
import { DriveRoom, roomLoad } from './drive-room.ts';
import { serveStatic } from './static-files.ts';

export interface ServerOptions {
  /** 0 picks a free port. */
  port: number;
  host: string;
  /** When set, the server also serves the built client from this directory. */
  clientDir?: string | undefined;
  /** Id of the map to drive on. */
  mapId?: string | undefined;
}

export interface RunningServer {
  readonly port: number;
  stop(): Promise<void>;
}

/** Starts rooms, health and optional static files on one port. */
export async function startServer({ port, host, clientDir, mapId = DEFAULT_MAP }: ServerOptions): Promise<RunningServer> {
  await initPhysics();
  const map = getMap(mapId);
  if (!map) throw new Error(`There is no map called "${mapId}"`);
  DriveRoom.map = map;
  const startedAt = Date.now();

  const health = (): HealthReport => {
    const { stats, ...load } = roomLoad();
    return {
      status: stats.backlogTicks > TICK_RATE / 4 ? 'degraded' : 'ok',
      protocol: PROTOCOL_VERSION,
      mapId: map.id,
      mapVersion: map.version,
      uptimeSeconds: (Date.now() - startedAt) / 1000,
      ...load,
      ...stats,
    };
  };

  /** Request URLs are never logged, because they can carry room ids and session tokens. */
  const respond = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    if (req.url === '/health') {
      const body = health();
      res.writeHead(body.status === 'ok' ? 200 : 503, { 'content-type': 'application/json', 'cache-control': 'no-store' });
      res.end(JSON.stringify(body));
      return;
    }
    if (clientDir && (await serveStatic(clientDir, req, res))) return;
    res.writeHead(404, { 'content-type': 'text/plain' }).end('Not found');
  };
  const handle = (req: IncomingMessage, res: ServerResponse): void => {
    respond(req, res).catch((error: unknown) => {
      console.error('[server] request failed', error);
      if (!res.headersSent) res.writeHead(500);
      res.end();
    });
  };

  const http = createServer();
  const game = new Server({
    greet: false,
    gracefullyShutdown: false,
    transport: new WebSocketTransport({ server: http, maxPayload: 4096, pingInterval: 3000, pingMaxRetries: 2 }),
    express: (app) => {
      app.disable('x-powered-by');
      // Colyseus claims "/" for a banner unless a route already exists.
      app.get('/', handle);
      app.use(handle);
    },
  });
  game.define(ROOM_NAME, DriveRoom);
  const failed = new Promise<never>((_, reject) => http.once('error', reject));
  await Promise.race([game.listen(port, host), failed]);
  return { port: (http.address() as AddressInfo).port, stop: () => game.gracefullyShutdown(false) };
}
