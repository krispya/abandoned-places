// What every pass of the scene shares: the frame, the stones, the figure's fields, light and
// shadow. The measurements of the hall are written in ahead of this file, from the plan, and
// so are the figure's forms: a fine and a wide texture for each, and `formDistance` and
// `formDistanceWide` to read one by its number.

struct Frame {
  viewProjection: mat4x4f,
  /** The eye, and the time in seconds. */
  eye: vec4f,
  /** The size of the scene in pixels, and the angle one pixel covers. */
  viewport: vec4f,
  /** Where the lamp is, and the radius of its glass. */
  lamp: vec4f,
  /** The lamp's colour times its power. */
  lampColor: vec4f,
  /** Where the lamp hangs from, and how far its cage has turned. */
  lampAnchor: vec4f,
  /** The middle of the figure's base, and its height. */
  figure: vec4f,
  /** Cosine and sine of the way it faces, how far any of it is from a whole form, and how far its shadow has changed. */
  figureTurn: vec4f,
  /** The visitor's feet, and whether they cast a shadow. */
  visitor: vec4f,
  /** The box the fields fill, in heights of the figure. */
  boxMin: vec4f,
  boxMax: vec4f,
  /** How far from the surface the fine field reaches, and the size of one fine voxel. */
  field: vec4f,
  /** How far each slice of the figure has changed, from its -x side to its +x side, counted in forms. */
  wake: array<vec4f, WAKE_VECTORS>,
  /** The least and the most that any part of the nave is gone. */
  nave: vec2f,
  /** How far the stars have melted, well ahead of the sunrise. */
  starMelt: f32,
  /** How far the morning has gone on from sunrise into day. */
  day: f32,
  /** How far gone the nave is in each direction from the lamp, from +z round towards +x. */
  fall: array<vec4f, FALL_VECTORS>,
  /** Direction towards the sun and how far the night has given way to morning. */
  sun: vec4f,
  /** Where everything was on the screen a frame ago, and the frame's jitter and size in pixels. */
  previousViewProjection: mat4x4f,
  screen: vec4f,
  /** What the picture is brightened by, how much of the apse is itself, and whether anything is drawn. */
  look: vec4f,
  /** How far each direction from the lamp has come from bare plaster to its own stone. */
  dress: array<vec4f, FALL_VECTORS>,
  /** How far the lamp has swung since the last frame. */
  lampStep: vec4f,
  /** How the lamp and then the sun look on the figure, for the picture each keeps of its shadow. */
  shade: array<Shade, 2>,
  /**
   * The columns that can stand between a light and a point, a bit to a column. The lamp's are
   * kept by the direction the point lies in from it over the floor, and the sun's by the strip
   * of floor the point is over, the strips lying along its rays.
   */
  lampColumns: array<vec4u, COLUMN_VECTORS>,
  sunColumns: array<vec4u, COLUMN_VECTORS>,
  /** The way across the sun's rays over the floor, and how many strips there are to a metre. */
  sunAcross: vec4f,
}

/**
 * A light's view of the figure. A point's place in the picture is how far across and up it is
 * from `eye`, and for the lamp that is divided by how far ahead it is. Across and up are
 * scaled so that the figure's box reaches from -1 to 1.
 */
struct Shade {
  across: vec4f,
  up: vec4f,
  ahead: vec4f,
  /** Where it looks from: the lamp, or the middle of the box for the sun. The last is 1 for the lamp. */
  eye: vec4f,
}

@group(0) @binding(0) var<uniform> frame: Frame;
@group(0) @binding(1) var fieldSampler: sampler;
// Photographs of the stones, one to a layer, in the order the plan names them. The first holds
// their colours. The second holds which way each leans, in red and green, and how rough it is, in blue.
@group(0) @binding(2) var stoneSampler: sampler;
@group(0) @binding(3) var stoneColor: texture_2d_array<f32>;
@group(0) @binding(4) var stoneRelief: texture_2d_array<f32>;
@group(0) @binding(5) var noiseVolume: texture_3d<f32>;
/** How far the rays of each tile of the screen can go without meeting the figure, in its own heights. */
@group(0) @binding(6) var aheadTexture: texture_2d<f32>;
/**
 * What each light sees of the figure, the lamp in the first layer and the sun in the second.
 * For each direction: the nearest the light comes to the figure or its plinth, in metres, and
 * how far along that is, then the same for the figure alone above its plinth.
 */
@group(0) @binding(7) var shadeMap: texture_2d_array<f32>;

const PI = 3.14159265;

// ---------------------------------------------------------------- noise

fn hash3(p: vec3f) -> f32 {
  var q = fract(p * 0.1031);
  q += dot(q, q.zyx + 31.32);
  return fract((q.x + q.y) * q.z);
}

/** Smooth noise out of a volume of random numbers, which repeats every so many units. */
fn noise(p: vec3f) -> f32 {
  let i = floor(p);
  let f = p - i;
  return textureSampleLevel(noiseVolume, stoneSampler, (i + f * f * (3.0 - 2.0 * f) + 0.5) / NOISE_SIZE, 0.0).r;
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

// ---------------------------------------------------------------- stones

/** What a photograph of a stone says about a point. */
struct Stone {
  /** Its colour there, and the colour of the whole of it. */
  color: vec3f,
  mean: vec3f,
  /** Which way the surface leans, to be added to its normal, and how rough it is. */
  lean: vec3f,
  roughness: f32,
}

/** The colour of the whole of a stone. The smallest copy of its picture is one pixel of exactly that. */
fn stoneMean(layer: u32) -> vec3f {
  return textureSampleLevel(stoneColor, stoneSampler, vec2f(0.5), layer, 16.0).rgb;
}

/**
 * A stone laid flat, at a place in its picture. `dx` and `dy` are how far that place moves
 * from one pixel of the screen to the next, which says how small a copy of the picture to read.
 * The lean comes back along the picture's own two directions.
 */
fn stoneFlat(layer: u32, uv: vec2f, dx: vec2f, dy: vec2f) -> Stone {
  var s: Stone;
  s.color = textureSampleGrad(stoneColor, stoneSampler, uv, layer, dx, dy).rgb;
  let relief = textureSampleGrad(stoneRelief, stoneSampler, uv, layer, dx, dy).rgb;
  s.lean = vec3f(relief.xy * 2.0 - 1.0, 0.0);
  s.roughness = relief.z;
  s.mean = stoneMean(layer);
  return s;
}

/**
 * A stone at a point of something with no map of its own. The picture is laid along each of
 * the three axes, and each laying counts by how squarely the surface faces it.
 */
fn stoneAt(layer: u32, p: vec3f, n: vec3f, dx: vec3f, dy: vec3f) -> Stone {
  var weight = pow(abs(n), vec3f(6.0));
  weight = max(weight / (weight.x + weight.y + weight.z) - 0.02, vec3f(0));
  weight /= weight.x + weight.y + weight.z;
  var s: Stone;
  s.color = vec3f(0);
  s.lean = vec3f(0);
  s.roughness = 0.0;
  if (weight.x > 0.0) {
    let flat = stoneFlat(layer, p.zy, dx.zy, dy.zy);
    s.color += flat.color * weight.x;
    s.lean += vec3f(0.0, flat.lean.y, flat.lean.x) * weight.x;
    s.roughness += flat.roughness * weight.x;
  }
  if (weight.y > 0.0) {
    let flat = stoneFlat(layer, p.xz, dx.xz, dy.xz);
    s.color += flat.color * weight.y;
    s.lean += vec3f(flat.lean.x, 0.0, flat.lean.y) * weight.y;
    s.roughness += flat.roughness * weight.y;
  }
  if (weight.z > 0.0) {
    let flat = stoneFlat(layer, p.xy, dx.xy, dy.xy);
    s.color += flat.color * weight.z;
    s.lean += vec3f(flat.lean.xy, 0.0) * weight.z;
    s.roughness += flat.roughness * weight.z;
  }
  s.mean = stoneMean(layer);
  return s;
}

fn luma(color: vec3f) -> f32 {
  return dot(color, vec3f(0.2126, 0.7152, 0.0722));
}

/** How a photographed stone differs at a point from the whole of it, colour by colour, to multiply a colour by. */
fn grainOf(s: Stone) -> vec3f {
  return clamp(s.color / max(s.mean, vec3f(1e-3)), vec3f(0.3), vec3f(2.5));
}

/** How bright a photographed stone is at a point beside the whole of it: one where they are the same. */
fn toneOf(s: Stone) -> f32 {
  return luma(s.color) / max(luma(s.mean), 1e-3);
}

// ---------------------------------------------------------------- the figure's space

/** A point in the hall, in heights of the figure from the middle of its base. */
fn toFigure(p: vec3f) -> vec3f {
  let q = p - frame.figure.xyz;
  let c = frame.figureTurn.x;
  let s = frame.figureTurn.y;
  return vec3f(c * q.x - s * q.z, q.y, s * q.x + c * q.z) / frame.figure.w;
}

fn turnToFigure(d: vec3f) -> vec3f {
  let c = frame.figureTurn.x;
  let s = frame.figureTurn.y;
  return vec3f(c * d.x - s * d.z, d.y, s * d.x + c * d.z);
}

fn turnFromFigure(d: vec3f) -> vec3f {
  let c = frame.figureTurn.x;
  let s = frame.figureTurn.y;
  return vec3f(c * d.x + s * d.z, d.y, -s * d.x + c * d.z);
}

fn fieldCoords(f: vec3f) -> vec3f {
  return (f - frame.boxMin.xyz) / (frame.boxMax.xyz - frame.boxMin.xyz);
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
  return frame.wake[k / 4u][k % 4u];
}

/**
 * How far the stone at a point has changed, counted in forms. The figure is not all at one
 * stage: it changes slice by slice as the shadows of the lamp's bars cross it. The slices are
 * joined by a curve with no corners in it, since a corner here would be a crease in the stone.
 */
fn takenAt(f: vec3f) -> f32 {
  if (frame.figureTurn.z <= 0.0) {
    return frame.wake[0].x;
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

// A finer reading of the same scan for the last few feet of the walk.
// Feather the two grids together inside the box, including across the veil.
fn portraitWeight(f: vec3f) -> f32 {
  let edge = min(f - PORTRAIT_MIN, PORTRAIT_MAX - f);
  let reach = length(frame.eye.xz - frame.figure.xz);
  return (1.0 - smoothstep(1.35, 3.25, reach)) * smoothstep(0.006, 0.026, min(edge.x, min(edge.y, edge.z)));
}

/** One form's surface from any point, in or out of the box. `wide` asks for it without its detail. */
fn shapeAt(form: u32, f: vec3f, wide: bool) -> f32 {
  let inside = clamp(f, frame.boxMin.xyz + frame.field.y, frame.boxMax.xyz - frame.field.y);
  let uvw = fieldCoords(inside);
  var d = 0.0;
  if (wide) {
    d = formDistanceWide(form, uvw);
  } else if (form == WOMAN) {
    let weight = portraitWeight(inside);
    if (weight < 1.0) {
      d = formDistance(form, uvw);
    }
    if (weight > 0.0) {
      let local = (inside - PORTRAIT_MIN) / (PORTRAIT_MAX - PORTRAIT_MIN);
      d = mix(d, formDistance(PORTRAIT, local), weight);
    }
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
  let reach = rim * PLINTH_RADIUS / frame.figure.w;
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
  let w = changeAt(clamp(f, frame.boxMin.xyz, frame.boxMax.xyz), turned - f32(leg));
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

// ---------------------------------------------------------------- the nave

fn sectorAt(i: i32, dressing: bool) -> f32 {
  let k = u32((i % SECTORS + SECTORS) % SECTORS);
  return select(frame.fall[k / 4u][k % 4u], frame.dress[k / 4u][k % 4u], dressing);
}

/** What has been counted in a direction from the lamp, smoothed from one direction to the next. */
fn swept(p: vec3f, dressing: bool) -> f32 {
  let away = p - frame.lamp.xyz;
  let u = fract(atan2(away.x, away.z) / (2.0 * PI)) * f32(SECTORS);
  let i = i32(floor(u));
  let t = u - f32(i);
  let t2 = t * t;
  let t3 = t2 * t;
  return ((1.0 - 3.0 * t + 3.0 * t2 - t3) * sectorAt(i - 1, dressing) +
          (4.0 - 6.0 * t2 + 3.0 * t3) * sectorAt(i, dressing) +
          (1.0 + 3.0 * t + 3.0 * t2 - 3.0 * t3) * sectorAt(i + 1, dressing) +
          t3 * sectorAt(i + 2, dressing)) / 6.0;
}

/**
 * How much of the apse is what it is, at a point of it, from 0 for bare plaster. It comes up
 * from the floor behind each shadow that passes, and its edge is ragged.
 */
fn dressed(p: vec3f) -> f32 {
  if (frame.look.y >= 1.0) {
    return 1.0;
  }
  let ragged = noise(p * 0.8 + vec3f(3.1, 9.4, 2.2)) * 0.6 + noise(p * 3.7) * 0.4;
  let order = clamp(0.62 * p.y / CEILING + 0.38 * ragged, 0.0, 1.0);
  let spread = 0.22;
  return smoothstep(0.0, 1.0, (swept(p, true) * 1.05 * (1.0 + spread) - order) / spread);
}

/**
 * How far gone the nave is at a point of it, from 0, all there, to 1. Each direction from
 * the lamp has gone as far as the shadows that have crossed it have taken it. Within one
 * direction the far end goes before the near and the ceiling before the floor, as a shadow
 * comes down a wall, and the edge of what is left is ragged.
 */
fn naveGone(p: vec3f) -> f32 {
  if (frame.nave.x >= 1.0) {
    return 1.0;
  }
  if (frame.nave.y <= 0.0) {
    return 0.0;
  }
  let amount = swept(p, false);
  let ragged = noise(p * 0.45 + vec3f(7.3, 1.1, 4.7)) * 0.6 + noise(p * 2.1) * 0.4;
  let order = clamp(0.5 * (1.0 - p.z / NAVE_LENGTH) + 0.3 * (1.0 - p.y / CEILING) + 0.2 * ragged, 0.0, 1.0);
  let spread = 0.4;
  return smoothstep(0.0, 1.0, (amount * 1.05 * (1.0 + spread) - order) / spread);
}

/**
 * How far gone the nave is where a ray from inside it would meet its walls or its ceiling,
 * which is how much of what is outside the ray can see.
 */
fn naveOver(p: vec3f, direction: vec3f) -> f32 {
  if (frame.nave.x >= 1.0 || abs(p.x) > NAVE_HALF_WIDTH || p.z < 0.0 || p.z > NAVE_LENGTH) {
    return 1.0;
  }
  let side = (NAVE_HALF_WIDTH - sign(direction.x) * p.x) / max(abs(direction.x), 1e-5);
  let top = (CEILING - p.y) / max(direction.y, 1e-5);
  let end = (NAVE_LENGTH - p.z) / max(direction.z, 1e-5);
  return naveGone(p + direction * min(side, min(top, end)));
}

// ---------------------------------------------------------------- shadows

/** The direction, distance, colour and apparent radius of a light seen from the stone. */
struct Beam {
  direction: vec3f,
  reach: f32,
  light: vec3f,
  radius: f32,
}

/**
 * How much of the lamp a point sees past a capsule. The point looks along a cone that opens
 * from nothing to the size of the lamp's glass, and the capsule covers the lamp by as much
 * of the cone as it fills where the two pass closest.
 */
fn passCapsule(origin: vec3f, beam: Beam, a: vec3f, b: vec3f, radius: f32) -> f32 {
  let direction = beam.direction;
  let reach = beam.reach;
  let ba = b - a;
  let oa = origin - a;
  let baba = dot(ba, ba);
  let dba = dot(direction, ba);
  let oad = dot(oa, direction);
  let oaba = dot(oa, ba);
  var along = clamp((dba * oaba - oad * baba) / max(baba - dba * dba, 1e-5), 0.0, reach);
  let up = clamp((oaba + along * dba) / baba, 0.0, 1.0);
  let nearest = a + ba * up;
  along = clamp(dot(nearest - origin, direction), 0.0, reach);
  let gap = length(origin + direction * along - nearest) - radius;
  let cone = beam.radius * along + 0.004;
  return smoothstep(-1.0, 1.0, gap / cone);
}

/**
 * The columns that can stand between a point and a light, a bit to a column. Most points
 * have none, and few have more than one. See `writeColumns` in dome.ts.
 */
fn columnsToward(p: vec3f, lamp: bool) -> u32 {
  let last = f32(COLUMN_BINS - 1u);
  if (lamp) {
    // Which way the point lies from the lamp, counted round a square from 0 to 4.
    let d = p.xz - frame.lamp.xz;
    let t = d.x / max(abs(d.x) + abs(d.y), 1e-6);
    let bin = u32(clamp(select(3.0 + t, 1.0 - t, d.y >= 0.0) * f32(COLUMN_BINS / 4u), 0.0, last));
    return frame.lampColumns[bin >> 2u][bin & 3u];
  }
  let over = dot(p.xz, frame.sunAcross.xy) * frame.sunAcross.z + f32(COLUMN_BINS / 2u);
  let bin = u32(clamp(over, 0.0, last));
  return frame.sunColumns[bin >> 2u][bin & 3u];
}

/** How much light gets past the columns of the hall and whoever is walking it. */
fn passHall(p: vec3f, beam: Beam, lamp: bool) -> f32 {
  var seen = 1.0;
  var left = columnsToward(p, lamp);
  while (left != 0u) {
    let i = countTrailingZeros(left);
    left &= left - 1u;
    let column = COLUMNS[i];
    // A column cannot shade its own lit side, and its dark side is dark already.
    if (length(p.xz - column.xz) < column.w + 0.08 && p.y > column.y) {
      continue;
    }
    var past = passCapsule(p, beam,
      vec3f(column.x, column.y, column.z), vec3f(column.x, ENTABLATURE, column.z), column.w * 0.94);
    // A column of the nave throws less of a shadow the less of it is left.
    if (i >= FADING_COLUMNS && past < 1.0) {
      past = mix(past, 1.0, naveGone(vec3f(column.x, 2.2, column.z)));
    }
    seen = min(seen, past);
  }
  if (frame.visitor.w > 0.0) {
    let feet = frame.visitor.xyz;
    seen = min(seen, passCapsule(p, beam, feet + vec3f(0, 0.2, 0), feet + vec3f(0, 1.32, 0), 0.2));
    seen = min(seen, passCapsule(p, beam, feet + vec3f(0, 1.6, 0), feet + vec3f(0, 1.64, 0), 0.115));
  }
  return seen;
}

fn plinthDistance(p: vec3f) -> f32 {
  let q = p - vec3f(frame.figure.x, DAIS_HEIGHT + PLINTH_HEIGHT * 0.5, frame.figure.z);
  let d = vec2f(length(q.xz) - PLINTH_RADIUS - 0.04, abs(q.y) - PLINTH_HEIGHT * 0.5);
  return min(max(d.x, d.y), 0.0) + length(max(d, vec2f(0)));
}

/** The figure's box, grown down to take in the plinth. */
fn shadeLow() -> vec3f {
  return vec3f(frame.boxMin.x, -(PLINTH_HEIGHT + 0.02) / frame.figure.w, frame.boxMin.z);
}

/** How wide the cone to a light is at the least, where it leaves the stone. */
const SHADE_TIP = 0.012;

/**
 * How much light passes the figure and its plinth, for the stone of the hall. The figure is
 * asked for the shape of its shadow, which is not the shape it shows. Each light has taken
 * that down already, so nothing is walked here. See `shadeFragment`.
 */
fn passFigure(p: vec3f, beam: Beam, lamp: bool) -> f32 {
  let layer = select(1, 0, lamp);
  let shade = frame.shade[layer];
  let q = p - shade.eye.xyz;
  let ahead = dot(q, shade.ahead.xyz);
  let over = select(1.0, ahead, lamp);
  if (over <= 0.0) {
    return 1.0;
  }
  let at = vec2f(dot(q, shade.across.xyz), dot(q, shade.up.xyz)) / over;
  if (max(abs(at.x), abs(at.y)) >= 1.0) {
    return 1.0;
  }
  let kept = textureSampleLevel(shadeMap, fieldSampler, at * vec2f(0.5, -0.5) + 0.5, layer, 0.0);
  // The plinth does not shade itself: its lit side is clear and its dark side is dark already.
  let near = select(kept.xy, kept.zw, plinthDistance(p) < 0.2);
  // Only what stands between the two counts.
  let back = select(ahead, beam.reach, lamp) - near.y;
  if (back <= 0.0) {
    return 1.0;
  }
  let seen = clamp(near.x / (beam.radius * back + SHADE_TIP), -1.0, 1.0);
  return 0.25 * (1.0 + seen) * (1.0 + seen) * (2.0 - seen);
}

struct ShadeVertex {
  @builtin(position) clip: vec4f,
  @location(0) at: vec2f,
  @location(1) @interpolate(flat) light: u32,
}

/** One triangle over the whole picture. The instance says which light it is for. */
@vertex
fn shadeVertex(@builtin(vertex_index) index: u32, @builtin(instance_index) light: u32) -> ShadeVertex {
  let at = vec2f(f32((index << 1u) & 2u), f32(index & 2u)) * 2.0 - 1.0;
  return ShadeVertex(vec4f(at, 0.0, 1.0), at, light);
}

/** Steps a light takes through the figure's box. There are few rays, so it can afford many. */
const SHADE_STEPS = 96;
/** Past this deep in the stone, no light sees any of a lamp this size. */
const SHADE_DEEP = 0.16;

/**
 * One ray of a light through the figure's box. The stone asks how much of the light it sees
 * along a cone that opens from nothing at the stone to the size of the light, and what covers
 * most of that cone is where the ray comes nearest the figure. That place is kept, and the
 * stone works the rest out for itself from how far beyond it lies.
 */
@fragment
fn shadeFragment(in: ShadeVertex) -> @location(0) vec4f {
  let shade = frame.shade[in.light];
  let lamp = shade.eye.w > 0.5;
  let across = shade.across.xyz / dot(shade.across.xyz, shade.across.xyz) * in.at.x;
  let up = shade.up.xyz / dot(shade.up.xyz, shade.up.xyz) * in.at.y;
  var origin = shade.eye.xyz;
  var direction = shade.ahead.xyz;
  if (lamp) {
    direction = normalize(direction + across + up);
  } else {
    origin += across + up;
  }
  let height = frame.figure.w;
  let span = crossBox(toFigure(origin), turnToFigure(direction), shadeLow(), frame.boxMax.xyz) * height;
  let clear = vec4f(4.0, 0.0, 4.0, 0.0);
  let enter = select(span.x, max(span.x, 0.0), lamp);
  if (enter >= span.y) {
    return clear;
  }
  // The edge of a shadow is taken as it falls on a wall a little way behind the figure.
  let wall = span.y + 1.5;
  let spread = select(SUN_RADIUS, frame.lamp.w / wall, lamp);
  var kept = clear;
  var least = vec2f(1e3);
  var t = enter + 0.01;
  for (var i = 0; i < SHADE_STEPS; i++) {
    let at = origin + direction * t;
    let stone = figureDistanceWide(toFigure(at), frame.figureTurn.w) * height;
    let both = min(stone, plinthDistance(at));
    let cone = spread * (wall - t) + SHADE_TIP;
    if (both / cone < least.x) {
      least.x = both / cone;
      kept = vec4f(both, t, kept.zw);
    }
    let above = at.y > frame.figure.y + SHADE_TIP;
    if (above && stone / cone < least.y) {
      least.y = stone / cone;
      kept = vec4f(kept.xy, stone, t);
    }
    // Deep in the plinth there is only more plinth, and deep in the figure nothing gets by.
    if (kept.x < -SHADE_DEEP && (kept.z < -SHADE_DEEP || !above)) {
      break;
    }
    t += clamp(select(both, stone, kept.x < -SHADE_DEEP) * 0.9, 0.015, 0.3);
    if (t > span.y) {
      break;
    }
  }
  return kept;
}

/**
 * The same asked of the figure itself, a step at a time. The dust asks this way: there is
 * little of it, and some of it drifts between the figure and the light, where the pictures
 * the lights keep say nothing.
 */
fn passFigureWalked(p: vec3f, beam: Beam) -> f32 {
  let height = frame.figure.w;
  let origin = toFigure(p);
  let direction = turnToFigure(beam.direction);
  let span = crossBox(origin, direction, shadeLow(), frame.boxMax.xyz);
  let enter = max(span.x, 0.0) * height;
  let leave = min(span.y * height, beam.reach);
  if (enter >= leave) {
    return 1.0;
  }
  // The plinth does not shade itself: its lit side is clear and its dark side is dark already.
  let onPlinth = plinthDistance(p) < 0.2;
  var seen = 1.0;
  var t = enter + 0.03;
  for (var i = 0; i < 28; i++) {
    let at = p + beam.direction * t;
    var d = figureDistanceWide(toFigure(at), frame.figureTurn.w) * height;
    if (!onPlinth) {
      d = min(d, plinthDistance(at));
    }
    let cone = beam.radius * t + 0.012;
    seen = min(seen, d / cone);
    if (seen < -1.0) {
      break;
    }
    // The softer the edge gets with distance, the longer the steps can be.
    t += clamp(d * 0.9, 0.03 + 0.5 * cone, 0.6);
    if (t > leave) {
      break;
    }
  }
  seen = clamp(seen, -1.0, 1.0);
  return 0.25 * (1.0 + seen) * (1.0 + seen) * (2.0 - seen);
}

fn boxDistance(p: vec3f, half: vec3f) -> f32 {
  let d = abs(p) - half;
  return min(max(d.x, max(d.y, d.z)), 0.0) + length(max(d, vec3f(0)));
}

/**
 * The entablature leans out over the walls, and the lamp hangs below it. Only what is above
 * it can be shaded by it. Round the apse it is a ring. In front it is a block over each free
 * column and a band along the wall behind.
 */
fn ledgeDistance(p: vec3f) -> f32 {
  let y = p.y - (ENTABLATURE + 0.45);
  let section = vec2f(abs(APSE_RADIUS - length(p.xz) - 0.3) - 0.3, abs(y) - 0.45);
  let ring = length(vec3f(max(section, vec2f(0)), max(p.z, 0.0))) + min(max(section.x, section.y), 0.0);
  let q = vec3f(abs(p.x), y, p.z);
  let block = boxDistance(q - vec3f(APSE_RADIUS, 0.0, 0.55), vec3f(0.6, 0.45, 0.6));
  let run = (FRONT_HALF_WIDTH - APSE_RADIUS) * 0.5;
  let band = boxDistance(q - vec3f(APSE_RADIUS + run, 0.0, 0.3), vec3f(run, 0.45, 0.3));
  var d = min(ring, min(block, band));
  // While the nave lasts a beam runs down either side of it, and stands off as it goes.
  if (frame.nave.x < 1.0 && p.z > 0.0) {
    let half = NAVE_LENGTH * 0.5;
    let beam = boxDistance(q - vec3f(APSE_RADIUS - 0.3, 0.0, half), vec3f(0.3, 0.45, half));
    d = min(d, beam + naveGone(p) * 3.0);
  }
  return d;
}

/** The blocks of stone that end the steps. */
fn cheekDistance(p: vec3f) -> f32 {
  let half = vec3f((FRONT_HALF_WIDTH - STEP_HALF_WIDTH) * 0.5, CHEEK_TOP * 0.5, CHEEK_REACH * 0.5);
  return boxDistance(vec3f(abs(p.x) - STEP_HALF_WIDTH - half.x, p.y - half.y, p.z - half.z), half);
}

fn passLedge(p: vec3f, toLamp: vec3f, reach: f32) -> f32 {
  if (p.y < ENTABLATURE + 0.85) {
    return 1.0;
  }
  var seen = 1.0;
  var t = 0.05;
  for (var i = 0; i < 20; i++) {
    let at = p + toLamp * t;
    if (at.y < ENTABLATURE - 0.1) {
      break;
    }
    let d = ledgeDistance(at);
    let cone = frame.lamp.w * t / reach + 0.02;
    seen = min(seen, d / cone);
    if (seen < -1.0) {
      break;
    }
    t += clamp(d, 0.04, 1.0);
    if (t > reach) {
      break;
    }
  }
  seen = clamp(seen, -1.0, 1.0);
  return 0.25 * (1.0 + seen) * (1.0 + seen) * (2.0 - seen);
}

/**
 * How much of the lamp the terrace sees past what stands on it: the front wall, with the apse
 * behind it, and the blocks at the ends of the steps. The lamp hangs in front of the wall and
 * far below its top, so whatever lies behind the wall and within its width is in its shadow.
 */
fn passFront(p: vec3f, toLamp: vec3f, reach: f32) -> f32 {
  var seen = 1.0;
  if (p.z < 0.0 && toLamp.z > 0.0) {
    let t = -p.z / toLamp.z;
    let cone = frame.lamp.w * t / reach + 0.01;
    seen = smoothstep(-1.0, 1.0, (abs(p.x + toLamp.x * t) - FRONT_HALF_WIDTH) / cone);
  }
  if (abs(p.x) < STEP_HALF_WIDTH || seen < 0.002) {
    return seen;
  }
  var near = 1.0;
  var t = 0.05;
  for (var i = 0; i < 16; i++) {
    let at = p + toLamp * t;
    if (at.y > CHEEK_TOP + 0.1) {
      break;
    }
    let d = cheekDistance(at);
    let cone = frame.lamp.w * t / reach + 0.02;
    near = min(near, d / cone);
    if (near < -1.0) {
      break;
    }
    t += clamp(d, 0.04, 1.0);
  }
  near = clamp(near, -1.0, 1.0);
  return seen * 0.25 * (1.0 + near) * (1.0 + near) * (2.0 - near);
}

// ---------------------------------------------------------------- light

struct Surface {
  albedo: vec3f,
  roughness: f32,
  metal: f32,
  emission: vec3f,
  normal: vec3f,
  /** How open the point is to the room, from 0 to 1. */
  open: f32,
}

fn distribution(nh: f32, roughness: f32) -> f32 {
  let a = roughness * roughness;
  let a2 = a * a;
  let d = nh * nh * (a2 - 1.0) + 1.0;
  return a2 / (PI * d * d);
}

fn visibility(nv: f32, nl: f32, roughness: f32) -> f32 {
  let k = (roughness + 1.0) * (roughness + 1.0) / 8.0;
  return 0.25 / ((nv * (1.0 - k) + k) * (nl * (1.0 - k) + k));
}

const SUN_RADIUS = 0.018;

/** The first low rays are amber. The light grows pale as the sun climbs, and stays a little golden. */
fn sunlight() -> Beam {
  let rise = smoothstep(-SUN_RADIUS, 0.13, frame.sun.y);
  let strength = (2.8 + 0.7 * frame.day) * rise;
  let color = mix(
    mix(vec3f(1.0, 0.34, 0.095), vec3f(1.0, 0.62, 0.34), rise), vec3f(1.0, 0.77, 0.53), frame.day);
  return Beam(frame.sun.xyz, SKY_REACH, color * strength, SUN_RADIUS);
}

// A blurred reflection of the lit onyx bays, the pale columns and the sky
// outside. The lantern and the gilded capitals share these reflections.
fn interiorReflection(r: vec3f, rough: f32) -> vec3f {
  let up = smoothstep(-0.72, 0.6, r.y);
  let sky = mix(vec3f(0.24, 0.28, 0.42), vec3f(0.52, 0.65, 0.95), frame.sun.w);
  var light = mix(vec3f(0.29, 0.17, 0.095), sky, up);
  let bays = cos(16.0 * atan2(r.x, -r.z));
  let arch = smoothstep(-0.78, 0.52, -r.z);
  let walls = 1.0 - smoothstep(0.08, 0.69, abs(r.y + 0.14));
  light += vec3f(1.64, 0.85, 0.38) * walls * arch * (0.65 - 0.19 * bays);
  let trim = 1.0 - smoothstep(0.0, 0.04 + 0.42 * rough, abs(r.y - 0.23));
  let column = smoothstep(0.82 - 1.2 * rough, 1.0, bays);
  let window = pow(max(0.0, dot(r, vec3f(0.88, 0.36, 0.31))), 14.0);
  light += vec3f(1.36, 1.04, 0.76) * (trim + column * walls * arch) * (1.0 - rough);
  light += vec3f(2.1, 2.36, 3.0) * window;
  let sun = sunlight();
  light += sun.light * 3.0 * pow(max(dot(r, sun.direction), 0.0), 80.0 / (0.1 + rough));
  return light;
}

fn beamAt(p: vec3f, lamp: bool) -> Beam {
  if (!lamp) {
    return sunlight();
  }
  let toLamp = frame.lamp.xyz - p;
  let reach = max(length(toLamp), 0.001);
  return Beam(toLamp / reach, reach, lampLight(p), frame.lamp.w / reach);
}

/** The arch frames the morning light that reaches the inside of the apse. */
fn throughArch(p: vec3f) -> f32 {
  if (p.z >= 0.0) {
    return 1.0;
  }
  let reach = -p.z / frame.sun.z;
  let hit = p.xy + frame.sun.xy * reach;
  let arch = APSE_RADIUS - length(vec2f(hit.x, max(hit.y - SPRING, 0.0)));
  let gap = max(arch, abs(hit.x) - FRONT_HALF_WIDTH);
  let edge = reach * SUN_RADIUS + 0.025;
  return smoothstep(-edge, edge, gap);
}

/** Polished stone shows the part of the source nearest the reflected eye ray. */
fn reflectLight(s: Surface, v: vec3f, beam: Beam, seen: f32, caged: bool) -> vec3f {
  let l = beam.direction;
  let size = beam.radius;
  let n = s.normal;
  let nl = max(dot(n, l), 0.0);
  if (nl <= 0.0) {
    return vec3f(0);
  }
  let mirrored = reflect(-v, n);
  let toRay = dot(l, mirrored) * mirrored - l;
  let off = toRay * clamp(size / max(length(toRay), 1e-5), 0.0, 1.0);
  let h = normalize(v + normalize(l + off));
  let nv = max(dot(n, v), 1e-3);
  let nh = max(dot(n, h), 0.0);
  let rough = max(s.roughness, 0.06);
  let a = rough * rough;
  // The same light spread over the whole of the glass is less bright at any one place.
  let spread = a / clamp(a + size * 0.5, 0.0, 1.0);
  // Only the lamp has bars across its reflection.
  var barred = 1.0;
  if (caged) {
    let across = off / max(size, 1e-5);
    let glass = across - l * sqrt(max(1.0 - dot(across, across), 0.0));
    let angle = atan2(glass.x, glass.z) - frame.lampAnchor.w;
    var bar = 0.0;
    for (var i = 0u; i < BAR_COUNT; i++) {
      let turn = angle - BARS[i].x;
      let wrapped = abs(turn - 2.0 * PI * round(turn / (2.0 * PI)));
      bar = max(bar, 1.0 - smoothstep(BARS[i].y * 0.35, BARS[i].y * 0.35 + 0.08, wrapped));
    }
    // A rough stone shows no such thing.
    barred = 1.0 - 0.8 * bar * (1.0 - smoothstep(0.02, 0.12, a));
  }
  let f0 = mix(vec3f(0.04), s.albedo, s.metal);
  let fresnel = f0 + (1.0 - f0) * pow(1.0 - max(dot(v, h), 0.0), 5.0);
  var specular = fresnel * distribution(nh, rough) * spread * spread * barred * visibility(nv, nl, s.roughness);
  // A veil of morning haze softens the very brightest glints on the onyx.
  if (!caged) {
    specular /= 1.0 + 1.25 * specular;
  }
  let diffuse = s.albedo * (1.0 - s.metal) / PI;
  return (diffuse + specular) * beam.light * seen * nl;
}

/**
 * The lamp's light come back up off the floor, which is what fills a wall from below and
 * finds the underside of things. The floor is taken as lit all over the way it is lit a
 * little way out from the foot of whatever asks, and it gives back the colour of its stone:
 * pale on the dais, red beyond it.
 */
fn floorLight(s: Surface, p: vec3f) -> vec3f {
  let sees = 0.5 - 0.5 * s.normal.y;
  if (sees < 0.02) {
    return vec3f(0);
  }
  let outward = normalize(s.normal.xz + vec2f(1e-4, 0.0)) * (1.0 - abs(s.normal.y));
  let foot = p.xz + outward * (0.5 + 0.35 * max(p.y, 0.0));
  let dais = smoothstep(DAIS_EDGE + 0.6, DAIS_EDGE - 0.2, foot.y);
  let ground = vec3f(foot.x, DAIS_HEIGHT * dais, foot.y);
  let toLamp = frame.lamp.xyz - ground;
  let arriving = lampLight(ground) * max(toLamp.y, 0.0) / length(toLamp);
  let stone = mix(vec3f(0.26, 0.09, 0.055), vec3f(0.74, 0.68, 0.6), dais);
  let height = max(p.y - ground.y, 0.0);
  return s.albedo * (1.0 - s.metal) / PI * stone * arriving * sees * s.open * BOUNCE / (1.0 + 0.12 * height * height);
}

/**
 * How far into the shadow of one of the bars of the lamp's cage a point is. The bars stand
 * round the glass and turn with it, so their shadows are upright bands that turn round the
 * hall. See src/lamp/cage.ts, which the figure asks the same thing.
 */
fn cageShade(p: vec3f) -> f32 {
  let away = p - frame.lamp.xyz;
  let angle = atan2(away.x, away.z) - frame.lampAnchor.w;
  var shade = 0.0;
  for (var i = 0u; i < BAR_COUNT; i++) {
    let off = angle - BARS[i].x;
    let wrapped = abs(off - 2.0 * PI * round(off / (2.0 * PI)));
    shade = max(shade, 1.0 - smoothstep(BARS[i].y, BARS[i].y + BAR_EDGE, wrapped));
  }
  return shade;
}

/** The lamp's light arriving at a point past its own cage, before anything else stands in its way. */
fn lampLight(p: vec3f) -> vec3f {
  let away = frame.lamp.xyz - p;
  let square = dot(away, away);
  // The lamp's foot is bronze, so less of its light goes straight down.
  let down = max(away.y, 0.0) / sqrt(square + 1e-4);
  return frame.lampColor.rgb * (1.0 - 0.72 * down * down) * (1.0 - BAR_DEPTH * cageShade(p)) / (square + 0.4);
}

/** The onyx of the apse glows, and that glow reaches whatever faces it. Three lights stand in for the wall. */
fn glowLight(s: Surface, p: vec3f) -> vec3f {
  var sum = vec3f(0);
  for (var i = 0; i < 3; i++) {
    let angle = PI * (1.25 + 0.25 * f32(i));
    let source = vec3f((APSE_RADIUS - 0.5) * cos(angle), 2.9, (APSE_RADIUS - 0.5) * sin(angle));
    let away = source - p;
    let l = normalize(away);
    // Wrapped, since the wall is wide and its light comes round corners.
    let nl = max((dot(s.normal, l) + 0.35) / 1.35, 0.0);
    sum += GLOW * nl / (dot(away, away) + 2.5);
  }
  // The wall does not light itself: its glow is already in its stone.
  let clear = smoothstep(0.3, 1.3, APSE_RADIUS - length(p.xz));
  return sum * frame.look.y * s.albedo * (1.0 - s.metal) * s.open * select(1.0, clear, p.z < 0.3);
}

/** Cool sky above and warm light returned by the terrace below. */
fn ambientLight(s: Surface) -> vec3f {
  let up = s.normal.y * 0.5 + 0.5;
  let dawn = frame.sun.w;
  let sky = mix(
    mix(vec3f(0.17, 0.095, 0.2), vec3f(0.098, 0.147, 0.265), dawn), vec3f(0.17, 0.215, 0.33), frame.day);
  let ground = mix(vec3f(0.087, 0.041, 0.034), vec3f(0.2, 0.135, 0.095), frame.day);
  let air = NIGHT * mix(0.55, 1.0, up) + mix(ground, sky, up) * dawn * dawn;
  return air * s.albedo * s.open * frame.lampColor.w;
}

/**
 * The lamp's light scattered towards the eye by the air along a ray. It is what makes the
 * lamp glow and the hall hazy beyond it.
 */
fn airLight(origin: vec3f, direction: vec3f, reach: f32) -> vec3f {
  let q = origin - frame.lamp.xyz;
  let b = dot(direction, q);
  // The glass has a width. Soften the point-source falloff across it, and
  // keep the glow nearest the flame warmer than the haze across the room.
  let h = sqrt(max(dot(q, q) - b * b, 0.0) + 4.0 * frame.lamp.w * frame.lamp.w);
  let tint = mix(vec3f(0.52, 0.33, 0.17), vec3f(1), smoothstep(0.25, 1.1, h));
  return frame.lampColor.rgb * tint * HAZE * (atan((reach + b) / h) - atan(b / h)) / h;
}

// ---------------------------------------------------------------- what is handed on

/** The colour, with how far off it is in the last place, and how far it has moved since the last frame. */
struct Drawn {
  @location(0) colorDepth: vec4f,
  @location(1) velocity: vec2f,
}

/** `old` is where the point was on the screen a frame ago. */
fn moved(pixel: vec2f, old: vec4f) -> vec2f {
  let before = old.xy / max(old.w, 0.001) * vec2f(0.5, -0.5) + 0.5;
  let now = (pixel + frame.screen.xy) / frame.screen.zw;
  return select(vec2f(0.0), now - before, old.w > 0.0);
}
