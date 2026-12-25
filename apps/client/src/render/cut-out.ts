import * as THREE from 'three/webgpu';

/**
 * Soft edges for leaves, grass, railings and signs that are cut out of a picture. How solid a spot is decides how many
 * samples of a pixel it covers, and nothing else. It is kept out of the frame, because the last pass would take it for
 * glass and draw dark rims around every leaf in haze.
 */
export const CUT_OUT = {
  alphaToCoverage: true,
  blending: THREE.CustomBlending,
  blendSrc: THREE.OneFactor,
  blendDst: THREE.ZeroFactor,
  blendSrcAlpha: THREE.ZeroFactor,
  blendDstAlpha: THREE.OneFactor,
} as const;
