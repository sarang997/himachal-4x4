/** One-off requests from a driver. Everything continuous travels as input instead. */
export type ActionBody =
  | { readonly kind: 'ready'; readonly ready: boolean }
  | { readonly kind: 'withdraw' }
  | { readonly kind: 'tow'; readonly puller: number }
  | { readonly kind: 'accept'; readonly towed: number }
  | { readonly kind: 'release' };

/** Ids go up by at least one each time, so a repeated or late action is never carried out. */
export type Action = ActionBody & { readonly id: number };

const isSlot = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= 0 && (v as number) < 16;

/** Checks an untrusted message and keeps only the fields that belong to it. */
export function parseAction(value: unknown): Action | null {
  if (typeof value !== 'object' || value === null) return null;
  const { id, kind, ready, puller, towed } = value as Record<string, unknown>;
  if (!Number.isSafeInteger(id) || (id as number) < 1) return null;
  const key = { id: id as number };
  if (kind === 'ready') return typeof ready === 'boolean' ? { ...key, kind, ready } : null;
  if (kind === 'withdraw' || kind === 'release') return { ...key, kind };
  if (kind === 'tow') return isSlot(puller) ? { ...key, kind, puller } : null;
  if (kind === 'accept') return isSlot(towed) ? { ...key, kind, towed } : null;
  return null;
}
