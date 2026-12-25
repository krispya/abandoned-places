import { SHAFT } from '../../../arrival/config.ts';
import { BAND } from '../shaft.ts';
import bedroom from './bedroom.wgsl?raw';
import common from './common.wgsl?raw';
import domeCommon from './dome/common.wgsl?raw';
import domeFigure from './dome/figure.wgsl?raw';
import domeHall from './dome/hall.wgsl?raw';
import domeLaid from './dome/laid.wgsl?raw';
import domeLantern from './dome/lantern.wgsl?raw';
import domeMotes from './dome/motes.wgsl?raw';
import domeRose from './dome/rose.wgsl?raw';
import domeSky from './dome/sky.wgsl?raw';
import domeUnveil from './dome/unveil.wgsl?raw';
import field from './figure/field.wgsl?raw';
import rose from './figure/rose.wgsl?raw';
import figureSurface from './figure/surface.wgsl?raw';
import unveil from './figure/unveil.wgsl?raw';
import forgetting from './forgetting.wgsl?raw';
import irradiance from './irradiance.wgsl?raw';
import lampShadows from './lamp-shadows.wgsl?raw';
import props from './prop-shadows.wgsl?raw';
import forward from './scene.wgsl?raw';
import shaft from './shaft.wgsl?raw';
import shadows from './shadows.wgsl?raw';
import sky from './sky.wgsl?raw';
import surfaceCache from './surface-cache.wgsl?raw';
import surfaces from './surfaces.wgsl?raw';
import television from './television.wgsl?raw';
import volume from './volume.wgsl?raw';
import wire from './wire.wgsl?raw';

// Render and compute entry points share the floor plan, light sources and occlusion tests.
export const scene = [
  common,
  surfaces,
  `const SHAFT_CENTER: f32 = ${SHAFT.center};`,
  `const SHAFT_CEILING: f32 = ${SHAFT.ceiling};`,
  `const SHAFT_BAND: f32 = ${BAND};`,
  shaft,
  bedroom,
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
  wire,
].join('\n');
/** The figure is lit as the scene is, and is a program of its own so that nobody waits for it. */
export const figure = [scene, field, rose, unveil, figureSurface].join('\n');
/** The dome, its night and the figure under it. The plan goes in ahead of them. */
export const dome = [
  domeCommon,
  domeRose,
  domeUnveil,
  domeSky,
  domeLantern,
  domeHall,
  domeFigure,
  domeLaid,
  domeMotes,
].join('\n');
export { default as post } from './post.wgsl?raw';
export { default as cover } from './cover.wgsl?raw';
