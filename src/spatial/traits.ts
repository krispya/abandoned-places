import { f32, trait } from 'koota';

/** Where an entity is. Typed columns, so systems and renderers can work on them in place. */
export const Transform = trait({
  position: f32([0, 0, 0]),
  rotation: f32([0, 0, 0, 1]),
  scale: f32([1, 1, 1]),
});

/** The transform as a column-major matrix, refreshed every frame from Transform. */
export const WorldMatrix = trait({
  value: f32([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]),
});
