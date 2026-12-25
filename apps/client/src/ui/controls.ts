export type Control = readonly [keys: string, does: string];

/** Keys that work on every map. */
export const DRIVING: readonly Control[] = [
  ['W S', 'Throttle, brake and reverse'], ['A D', 'Steer'], ['Space', 'Handbrake'], ['L', 'Low range'],
  ['Mouse', 'Click, then look around'], ['Wheel', 'Zoom'], ['C', 'Camera distance'], ['R', 'Hold to recover'],
  ['H M', 'Horn, sound on or off'],
];

/** Keys that only journeys have. */
export const TRAVELLING: readonly Control[] = [['N V', 'Route map, small map']];

/** The list of keys on a start card. */
export const listOf = (controls: readonly Control[]): string =>
  `<dl>${controls.map(([k, v]) => `<div><dt>${k.split(' ').map((c) => `<kbd>${c}</kbd>`).join('')}</dt><dd>${v}</dd></div>`).join('')}</dl>`;
