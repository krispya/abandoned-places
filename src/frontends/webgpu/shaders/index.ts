import common from './common.wgsl?raw';
import forgetting from './forgetting.wgsl?raw';
import irradiance from './irradiance.wgsl?raw';
import lampShadows from './lamp-shadows.wgsl?raw';
import props from './prop-shadows.wgsl?raw';
import forward from './scene.wgsl?raw';
import shadows from './shadows.wgsl?raw';
import sky from './sky.wgsl?raw';
import surfaceCache from './surface-cache.wgsl?raw';
import surfaces from './surfaces.wgsl?raw';
import television from './television.wgsl?raw';
import volume from './volume.wgsl?raw';

// Render and compute entry points share the floor plan, light sources and occlusion tests.
export const scene = [
  common,
  surfaces,
  forgetting,
  forward,
  shadows,
  props,
  lampShadows,
  sky,
  irradiance,
  surfaceCache,
  television,
  volume,
].join('\n');
export { default as post } from './post.wgsl?raw';
export { default as cover } from './cover.wgsl?raw';
