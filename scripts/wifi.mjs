import { networkInterfaces } from 'node:os';

// The production preview, opened to other devices on the same network.
const port = (process.env.PORT ??= '4173');
process.env.HOST = '0.0.0.0';
const addresses = Object.values(networkInterfaces()).flat().filter((a) => a && a.family === 'IPv4' && !a.internal);
if (addresses.length === 0) console.warn('No network connection found, so only this computer can play.');
for (const { address } of addresses) console.log(`Everyone on this network, you included, opens http://${address}:${port}`);
await import('./preview.mjs');
