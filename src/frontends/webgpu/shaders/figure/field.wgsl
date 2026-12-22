// The figure's field: how far any point is from the surface of a thing that is an idol, then a
// rose, then a veiled woman, and everything in between. Brought over from falling-in, where the
// forms were baked. See scripts/figure-forms.mjs.

struct Figure {
  /** The middle of its base, and its height. */
  place: vec4f,
  /** Cosine and sine of the way it faces, how far any of it is from a whole form, and the form its shadow has. */
  turn: vec4f,
  /** The box the fields fill, in heights of the figure. */
  boxMin: vec4f,
  boxMax: vec4f,
  /** How far from the surface the fine field reaches, the size of one fine voxel, and the angle a pixel covers. */
  field: vec4f,
  /** The panel it casts its shadow from, and the radius that stands for the panel's size. Zero for none. */
  light: vec4f,
  /** How far each slice of it has changed, from its -x side to its +x side, counted in forms. */
  wake: array<vec4f, SLICES / 4>,
}

const SLICES = 32u;
/** How far it may reach to either side of its middle, in its own heights. Keep in step with figure/systems.ts. */
const FIGURE_REACH = 0.56;
/** How far melted stone may run out over the drum it stands on, in its own heights. */
const POOL_REACH = 0.24;

const FORMS = 3u;
const ROSE = 1u;
const WOMAN = 2u;
/** The petals of the rose, baked a second time on their own to be folded shut into a bud. */
const PETALS = 3u;

// How a new form is born out of an old one, in heights of the figure. It starts this small and
// this far down inside it, and shows this far out from the old surface when it has half risen.
// The old one may stand this far from it when half given way, and at its foot it spreads by
// this share, slumps by this share of its height and runs down this far. The two are joined to
// this width where they meet.
const BORN_SMALL = 0.72;
const BORN_LOW = 0.26;
const GROW = 0.1;
const HOLD = 0.16;
const SPREAD = 0.55;
const SLUMP = 0.22;
const SAG = 0.07;
const JOIN = 0.05;

@group(1) @binding(0) var<uniform> figure: Figure;
@group(1) @binding(1) var fieldSampler: sampler;
@group(1) @binding(2) var fineIdol: texture_3d<f32>;
@group(1) @binding(3) var wideIdol: texture_3d<f32>;
@group(1) @binding(4) var fineRose: texture_3d<f32>;
@group(1) @binding(5) var wideRose: texture_3d<f32>;
@group(1) @binding(6) var fineWoman: texture_3d<f32>;
@group(1) @binding(7) var wideWoman: texture_3d<f32>;
@group(1) @binding(8) var finePetals: texture_3d<f32>;
@group(1) @binding(9) var widePetals: texture_3d<f32>;

fn hash3(p: vec3f) -> f32 {
  var q = fract(p * 0.1031);
  q += dot(q, q.zyx + 31.32);
  return fract((q.x + q.y) * q.z);
}

fn noise(p: vec3f) -> f32 {
  let i = floor(p);
  let f = fract(p);
  let u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(mix(hash3(i), hash3(i + vec3f(1, 0, 0)), u.x),
        mix(hash3(i + vec3f(0, 1, 0)), hash3(i + vec3f(1, 1, 0)), u.x), u.y),
    mix(mix(hash3(i + vec3f(0, 0, 1)), hash3(i + vec3f(1, 0, 1)), u.x),
        mix(hash3(i + vec3f(0, 1, 1)), hash3(i + vec3f(1, 1, 1)), u.x), u.y),
    u.z);
}

fn fbm(p: vec3f) -> f32 {
  var q = p;
  var sum = 0.0;
  var weight = 0.5;
  for (var i = 0; i < 4; i++) {
    sum += weight * noise(q);
    q = q * 2.03 + vec3f(17.1, 3.7, 9.2);
    weight *= 0.5;
  }
  return sum / 0.9375;
}


fn formDistance(form: u32, uvw: vec3f) -> f32 {
  switch form {
    case 0u { return fineDistance(fineIdol, wideIdol, uvw, figure.field.x); }
    case 1u { return fineDistance(fineRose, wideRose, uvw, figure.field.x); }
    case 2u { return fineDistance(fineWoman, wideWoman, uvw, figure.field.x); }
    default { return fineDistance(finePetals, widePetals, uvw, figure.field.x); }
  }
}

fn formDistanceWide(form: u32, uvw: vec3f) -> f32 {
  switch form {
    case 0u { return textureSampleLevel(wideIdol, fieldSampler, uvw, 0.0).r; }
    case 1u { return textureSampleLevel(wideRose, fieldSampler, uvw, 0.0).r; }
    case 2u { return textureSampleLevel(wideWoman, fieldSampler, uvw, 0.0).r; }
    default { return textureSampleLevel(widePetals, fieldSampler, uvw, 0.0).r; }
  }
}

// ---------------------------------------------------------------- the figure's space

/** A point in the hall, in heights of the figure from the middle of its base. */
fn toFigure(p: vec3f) -> vec3f {
  let q = p - figure.place.xyz;
  let c = figure.turn.x;
  let s = figure.turn.y;
  return vec3f(c * q.x - s * q.z, q.y, s * q.x + c * q.z) / figure.place.w;
}

fn turnToFigure(d: vec3f) -> vec3f {
  let c = figure.turn.x;
  let s = figure.turn.y;
  return vec3f(c * d.x - s * d.z, d.y, s * d.x + c * d.z);
}

fn turnFromFigure(d: vec3f) -> vec3f {
  let c = figure.turn.x;
  let s = figure.turn.y;
  return vec3f(c * d.x + s * d.z, d.y, -s * d.x + c * d.z);
}

fn fieldCoords(f: vec3f) -> vec3f {
  return (f - figure.boxMin.xyz) / (figure.boxMax.xyz - figure.boxMin.xyz);
}

/** One form's distance, read from the fine grid where the surface is close and the coarse one beyond. */
fn fineDistance(fine: texture_3d<f32>, wide: texture_3d<f32>, uvw: vec3f, band: f32) -> f32 {
  let far = textureSampleLevel(wide, fieldSampler, uvw, 0.0).r;
  let t = clamp((abs(far) - 0.55 * band) / (0.35 * band), 0.0, 1.0);
  if (t >= 1.0) {
    return far;
  }
  let near = (textureSampleLevel(fine, fieldSampler, uvw, 0.0).r - 0.5) * 2.0 * band;
  return mix(near, far, t);
}

fn sliceAt(i: i32) -> f32 {
  let k = u32(clamp(i, 0, i32(SLICES) - 1));
  return figure.wake[k / 4u][k % 4u];
}

/**
 * How far the stone at a point has changed, counted in forms. The figure is not all at one
 * stage: it changes slice by slice as the shadows of the lamp's bars cross it. The slices are
 * joined by a curve with no corners in it, since a corner here would be a crease in the stone.
 */
fn takenAt(f: vec3f) -> f32 {
  if (figure.turn.z <= 0.0) {
    return figure.wake[0].x;
  }
  let u = clamp(f.x / FIGURE_REACH * 0.5 + 0.5, 0.0, 1.0) * f32(SLICES - 1u);
  let i = i32(floor(u));
  let t = u - f32(i);
  let t2 = t * t;
  let t3 = t2 * t;
  return ((1.0 - 3.0 * t + 3.0 * t2 - t3) * sliceAt(i - 1) +
          (4.0 - 6.0 * t2 + 3.0 * t3) * sliceAt(i) +
          (1.0 + 3.0 * t + 3.0 * t2 - 3.0 * t3) * sliceAt(i + 1) +
          t3 * sliceAt(i + 2)) / 6.0;
}

/**
 * How far the change has gone at a point of the figure whose slice has gone `amount` of the
 * way. It is nearly the same all through a slice. The grain of the stone puts some of it a
 * little ahead of the rest, and none of it at either end.
 */
fn changeAt(f: vec3f, amount: f32) -> f32 {
  let grain = noise(f * 2.6 + vec3f(3.1, 0.0, 7.7)) - 0.5;
  return clamp(amount + grain * 1.2 * amount * (1.0 - amount), 0.0, 1.0);
}

/** One form's surface from any point, in or out of the box. `wide` asks for it without its detail. */
fn shapeAt(form: u32, f: vec3f, wide: bool) -> f32 {
  let inside = clamp(f, figure.boxMin.xyz + figure.field.y, figure.boxMax.xyz - figure.field.y);
  let uvw = fieldCoords(inside);
  var d = 0.0;
  if (wide) {
    d = formDistanceWide(form, uvw);
  } else {
    d = formDistance(form, uvw);
  }
  return d + length(f - inside);
}

/**
 * The nearer of two surfaces, with the crease where they meet filled in to a width of `k`,
 * and how much of the result is the second of them.
 */
fn smoothMin(a: f32, b: f32, k: f32) -> vec2f {
  let h = max(k - abs(a - b), 0.0) / max(k, 1e-5);
  let share = 0.5 * h * h;
  return vec2f(min(a, b) - h * h * k * 0.25, select(share, 1.0 - share, b < a));
}

fn smoothMax(a: f32, b: f32, k: f32) -> f32 {
  return -smoothMin(-a, -b, k).x;
}

/** One form's surface from any point. If it is the rose, it is the rose at `stage`. */
fn formAt(form: u32, f: vec3f, stage: f32, wide: bool) -> f32 {
  if (form == ROSE && stage < 1.0) {
    return roseAt(f, stage, wide);
  }
  return shapeAt(form, f, wide);
}

// ---------------------------------------------------------------- the change

/** Broad runs of wax. The ridges hang vertically and travel down with the stone. */
fn waxRun(f: vec3f, given: f32) -> f32 {
  let down = f.y + 0.32 * given;
  let a = sin(f.x * 29.0 + f.z * 12.0 + 0.85 * sin(16.0 * f.z + down * 5.0));
  let b = sin(f.z * 38.0 - f.x * 11.0 + 0.65 * sin(17.0 * f.x - down * 7.0));
  let run = 0.5 + 0.3 * a + 0.2 * b;
  return run * run;
}

/** Where a point on the melting form used to be and how much it has compressed. */
struct Melt {
  at: vec3f,
  given: f32,
  scale: f32,
}

fn melting(f: vec3f, w: f32) -> Melt {
  let given = smoothstep(0.09, 0.93, w);
  // The foot spreads, the upper stone draws in and the edges hang lower than the core.
  let foot = 1.0 - smoothstep(0.0, 0.19, f.y);
  let width = mix(1.0, mix(0.46, 1.0 + SPREAD, foot), given);
  let rim = smoothstep(0.04, 0.33, length(f.xz));
  let drop = (0.4 + 2.3 * rim + 2.2 * waxRun(f, given)) * smoothstep(0.0, 0.26, f.y);
  let height = 1.0 - SLUMP * given;
  let at = vec3f(f.x / width, f.y / height + SAG * given * drop, f.z / width);
  return Melt(at, given, min(height, width));
}

/** Stone gathers in a low, lobed pool. It spreads out, then draws back under the new form. */
fn poolWax(old: f32, f: vec3f, w: f32) -> f32 {
  let fill = smoothstep(0.07, 0.61, w) * (1.0 - smoothstep(0.64, 0.98, w));
  let rim = 0.88 + 0.04 * sin(33.0 * f.x + 7.0 * f.z) * sin(31.0 * f.z - 9.0 * f.x);
  let reach = rim * POOL_REACH;
  let pool = (length(vec3f(f.x, 3.8 * f.y + 0.035, f.z)) - reach * fill) / 3.8;
  return smoothMin(old, pool, 0.038 * fill).x;
}

/**
 * The surface between two forms, where the change has gone `w` of the way, and how much of
 * it there is the new form. The two are not mixed, and one is not wiped away to show the
 * other. The new form is born out of the old. It starts small and low inside it and pushes
 * up, and shows only as far out from the old surface as it has pushed, so its head comes
 * out through the top of the old one with the old stone drawn over it. The old form gives
 * way to it: it draws in onto the new one until it is the new one, and below, where there is
 * nothing to draw in onto, it slumps on its base and runs down.
 *
 * The rose has its own motion in both directions. The plant follows the slice under
 * the bloom through its growth and through the turn into drapery.
 */
fn turning(first: u32, second: u32, f: vec3f, w: f32, stage: f32, wide: bool) -> vec2f {
  if (second == ROSE) {
    return sprout(first, f, stage, w, wide);
  }
  if (first == ROSE) {
    return unveil(second, f, stage, w, wide);
  }
  let risen = smoothstep(0.0, 0.8, w);
  let size = mix(BORN_SMALL, 1.0, risen);
  let born = shapeAt(second, vec3f(f.x / size, (f.y + BORN_LOW * (1.0 - risen)) / size, f.z / size), wide) * size;
  let reach = GROW * risen / (1.04 - risen);
  let pushed = smoothMax(born, formAt(first, f, stage, true) - reach + 0.008, JOIN);

  // The old stone softens and runs down the sides of the new form.
  let melt = melting(f, w);
  let given = melt.given;
  let coat = 0.014 * 4.0 * given * (1.0 - given);
  let melted = formAt(first, melt.at, stage, wide) - coat;
  let hold = HOLD * (1.0 - given) / (given + 0.04);
  let left = smoothMax(melted * melt.scale, shapeAt(second, f, true) - hold + 0.008, JOIN);
  let pooled = poolWax(left, f, w);

  // The two are one stone where they meet, except at the very start and end, where there is only one of them.
  return smoothMin(pooled, pushed, JOIN * smoothstep(0.0, 0.15, w) * (1.0 - smoothstep(0.85, 1.0, w)));
}

/**
 * The figure's surface in its own space, with all its detail, and how much of the stone
 * there belongs to each form of the change it is in: none of the second, then all of it.
 * Only good inside the box.
 */
fn figureSurface(f: vec3f) -> vec2f {
  let taken = max(takenAt(f), 0.0);
  let leg = min(u32(taken), FORMS - 2u);
  let w = changeAt(f, taken - f32(leg));
  let stage = roseStage();
  // The rose and the form before it are still changing for as long as the rose is, wherever this slice has got to.
  let toRose = leg + 1u == ROSE;
  if (w <= 0.0 && !(toRose && stage > 0.0)) {
    return vec2f(formAt(leg, f, stage, false), 0.0);
  }
  if (w >= 1.0 && !(toRose && stage < 1.0)) {
    return vec2f(formAt(leg + 1u, f, stage, false), 1.0);
  }
  return turning(leg, leg + 1u, f, w, stage, false);
}

fn figureDistance(f: vec3f) -> f32 {
  return figureSurface(f).x;
}

/**
 * The surface of the figure's shadow, without detail and good from anywhere. A shadow needs
 * no more. It is all at one stage, and past the last form it goes round to the first.
 */
fn figureDistanceWide(f: vec3f, amount: f32) -> f32 {
  let count = f32(FORMS);
  let turned = amount - floor(amount / count) * count;
  let leg = min(u32(turned), FORMS - 1u);
  let next = (leg + 1u) % FORMS;
  let w = changeAt(clamp(f, figure.boxMin.xyz, figure.boxMax.xyz), turned - f32(leg));
  var stage = 1.0;
  if (next == ROSE) {
    stage = clamp(turned - f32(leg), 0.0, 1.0);
  } else if (leg == ROSE) {
    stage = 1.0 + turned - f32(leg);
  }
  if (w <= 0.0 && !(next == ROSE && stage > 0.0)) {
    return shapeAt(leg, f, true);
  }
  if (w >= 1.0) {
    return formAt(next, f, stage, true);
  }
  return turning(leg, next, f, w, stage, true).x;
}

/** Where a ray is inside a box, as the distances in and out. Out is before in when it misses. */
fn crossBox(origin: vec3f, direction: vec3f, low: vec3f, high: vec3f) -> vec2f {
  let inverse = 1.0 / direction;
  let a = (low - origin) * inverse;
  let b = (high - origin) * inverse;
  let near = min(a, b);
  let far = max(a, b);
  return vec2f(max(max(near.x, near.y), near.z), min(min(far.x, far.y), far.z));
}
