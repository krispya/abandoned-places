import { f32, trait } from 'koota';

/**
 * Somewhere the figure can stand: the middle of its base, the way it faces there and how tall it
 * is. Only under a dome does it ever become the last thing it becomes.
 */
export const Stand = trait({ position: f32([0, 0, 0]), facing: 0, height: 1.6, dome: false });

/** What the figure is, in the order it becomes them. */
export const FORMS = ['dogu', 'rose', 'pudicitia'] as const;

/** Slices the figure is cut into across its width. Keep in step with figure/field.wgsl. */
export const SLICES = 32;

/**
 * There is one figure. It is found on whichever stand is nearest, and goes on from what it was
 * on the last. `turned` is how far it has been walked round since it was an idol, in radians,
 * and `rate` how fast it is being walked round now. `want` is the form that belongs to that,
 * counted from 0. `shown` is the form it has come to on the whole and `watched` how squarely it is
 * being looked at. `cast` is its shadow, always a form ahead. `light` is the panel the shadow falls
 * from, with nothing in the last place for none.
 */
export const Figure = trait({
  present: false,
  dome: false,
  position: f32([0, 0, 0]),
  height: 1.6,
  facing: 0,
  angle: 0,
  turned: 0,
  rate: 0,
  want: 0,
  cast: 1,
  watched: 0,
  shown: 0,
  light: f32([0, 0, 0, 0]),
});

/** The form each slice is softening towards, then the form it shows, which follows after. */
export const Wake = trait(() => new Float32Array(SLICES * 2));
