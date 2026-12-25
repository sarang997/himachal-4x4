import type * as THREE from 'three/webgpu';
import { renderGroup, uniform as anyUniform } from 'three/tsl';

/**
 * A number, vector or colour that is the same for everything on screen. By default three.js sends every one of them again
 * for every single object. Made here, they are sent once for each view. Pictures cannot be shared like this.
 */
export const uniform = ((...args: never[]) => (anyUniform as (...args: never[]) => THREE.UniformNode<string, unknown>)(...args).setGroup(renderGroup)) as unknown as typeof anyUniform;
export { texture, textureLoad } from 'three/tsl';
