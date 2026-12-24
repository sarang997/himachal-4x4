import type { Browser, BrowserContext, Page } from '@playwright/test';
import { Client, type Room } from '@colyseus/sdk';
import { createFingerprint, parseInvite } from '@switchback/protocol';
import { tuningHash } from '@switchback/sim';
import { DEFAULT_MAP, getMap, terrainChecksum } from '@switchback/world';
import { open } from './helpers.ts';

const contexts: BrowserContext[] = [];
const seats: Room[] = [];
// Playwright leaves these open until the worker ends, and every one is a game that keeps drawing.
export async function closePlayers(): Promise<void> {
  await Promise.all([...contexts.splice(0).map((c) => c.close()), ...seats.splice(0).map((r) => r.leave())]);
}

/** Takes a seat without drawing a game. Every page in one browser shares a graphics process, and four games fill it. */
export async function takeSeat(origin: string, invite: string, callsign: string): Promise<void> {
  const map = getMap(DEFAULT_MAP)!;
  const { roomId, key } = parseInvite(invite)!;
  const room = await new Client(origin).joinById(roomId, { ...createFingerprint(map, tuningHash(), terrainChecksum(map)), key, callsign });
  room.onMessage('*', () => undefined);
  seats.push(room);
}

/** Each player is a separate browser context, with its own storage and connection. */
export async function player(browser: Browser, hash = '', query = ''): Promise<{ page: Page; errors: string[] }> {
  const context = await browser.newContext({ viewport: { width: 960, height: 540 } });
  contexts.push(context);
  await context.addInitScript(() => {
    // Lets a test cut the connection the way a dead network does.
    const sockets: WebSocket[] = [];
    window.WebSocket = class extends WebSocket {
      constructor(url: string | URL, protocols?: string | string[]) {
        super(url, protocols);
        sockets.push(this);
      }
    };
    (window as unknown as { cutConnection: () => void }).cutConnection = () => sockets.forEach((s) => s.close());
  });
  const page = await context.newPage();
  const errors = await open(page, query + hash);
  return { page, errors };
}

export const names = (page: Page) => page.locator('.roster li');
