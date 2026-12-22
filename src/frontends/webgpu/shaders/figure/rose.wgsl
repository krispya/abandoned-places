// The rose in heights of the figure. The open flower and its hinge match scripts/bake/rose.mjs.
const ROSE_NECK = vec3f(0.0, 0.62, 0.005);
const BUD_HIP = vec3f(0.07, 0.83, 0.03);
const BUD_FACE = vec3f(0.98786, -0.13917, -0.06908);
const BUD_HINGE = vec3f(-0.06976, 0.0, -0.99756);
const BLOOM_HEART = vec3f(0.17, 0.83, 0.03);
const PETAL_REACH = 0.275;
const ROSE_JOIN = 0.018;
const BUD_CLOSE = 2.65;
const BUD_TIP = 3.6;
const BUD_BACK = 0.8;
const BUD_SIZE = 0.64;
const BUD_PUFF = 0.0025;
const ROSE_SETTLED = 0.9;

// One clock for the whole plant, taken from the shadow over the flower.
// The rose grows from 0 to 1 and gives way to the woman from 1 to 2.
fn roseStage() -> f32 {
  if (ROSE >= FORMS) {
    return 1.0;
  }
  return clamp(takenAt(BUD_HIP) - (f32(ROSE) - 1.0), 0.0, 2.0);
}

struct Growth {
  stage: f32,
  rise: f32,
  bend: f32,
  hip: vec3f,
  lift: f32,
  open: f32,
}

/** A tip springs free, rocks back and settles. Both ends come to rest. */
fn recoil(phase: f32) -> f32 {
  let u = clamp(phase, 0.0, 1.0);
  return smoothstep(0.0, 0.12, u) * sin(4.0 * PI * u) * (1.0 - u) * (1.0 - u);
}

/** A first gap between the tips as they push out of the wax, then the full bloom. */
fn petalOpening(stage: f32) -> f32 {
  return 0.17 * smoothstep(0.115, 0.53, stage) + 0.83 * smoothstep(0.245, 0.86, stage);
}

fn roseGrowth(stage: f32) -> Growth {
  var g: Growth;
  g.stage = stage;
  // The back of the head opens first. The shoot straightens as it clears the rim, then the
  // stem bends under the weight of the flower. Its tip follows a little later.
  // Peak a third of the way through the rise. Let the shoot coast up as
  // the petals spread, reaching zero speed and acceleration together.
  let u = clamp((stage - 0.01) / 0.47, 0.0, 1.0);
  let left = 1.0 - u;
  g.rise = mix(0.24, 1.0, 1.0 - left * left * left * (1.0 + 3.0 * u));
  g.bend = smoothstep(0.22, 0.76, stage);
  g.hip = mix(vec3f(0.012, 0.89, 0.02), BUD_HIP, g.bend);
  let nod = smoothstep(0.235, 0.8, stage);
  let settle = smoothstep(0.72, ROSE_SETTLED, stage);
  g.lift = 1.39 * (1.0 - nod) - 0.07 * (nod - settle);
  g.open = petalOpening(stage);
  return g;
}

// ---------------------------------------------------------------- the bud

/** Where in the open rose a point of the bud is to be found, and how much steeper the field is for being read there. */
struct Bud {
  at: vec3f,
  steep: f32,
  /** How many times thinner a petal is in the bud than in the rose. */
  thin: f32,
}

/**
 * The rose's petals folded shut. A petal of the open rose leaves the hip at some angle from
 * the way the bloom faces, and to shut the bloom is to make every such angle smaller, until
 * all the petals stand inside a narrow cone. They are drawn in more towards their tips than
 * at the hip, so the bud swells and then closes. It is also smaller than the bloom, and
 * stands up by `lift` from the way the bloom will nod. This goes the other way: from a point
 * of the bud to the place the same stone has in the open rose.
 */
fn inRose(f: vec3f, g: Growth) -> Bud {
  let lift = g.lift;
  let v = f - g.hip;
  let c = cos(lift);
  let turned = v * c + cross(BUD_HINGE, v) * sin(lift) + BUD_HINGE * dot(BUD_HINGE, v) * (1.0 - c);
  let along = dot(turned, BUD_FACE);
  let aside = turned - BUD_FACE * along;
  let off = length(aside);

  // Work around the flower in its own frame. Three lobes follow the outer turn
  // of the spiral, with one side leading. Fade them together at the axis.
  let around = vec2f(dot(aside, BUD_HINGE), dot(aside, cross(BUD_FACE, BUD_HINGE))) /
    sqrt(off * off + 0.0004);
  let lobes = around.x * (3.0 * around.y * around.y - around.x * around.x);
  let lead = 0.65 * lobes + 0.35 * around.y;
  let size = mix(BUD_SIZE, 1.0, g.open);
  let reach = length(v) / size;
  let tip = smoothstep(0.055, 0.22, reach);
  let age = g.stage + 0.04 * tip * lead;
  // A petal reaches up when it breaks through, then flexes outward as it unrolls.
  // Only the free edges move. The stone at the hip stays on the stem.
  let burst = recoil((age - 0.23) / 0.36);
  let flick = recoil((age - 0.49) / 0.32);
  let open = petalOpening(age) + tip * (0.017 * burst + 0.038 * flick);
  let shut = 1.0 - open;
  let lengthen = 1.0 + tip * (0.11 * lead * (1.0 - g.open) + 0.029 * burst + 0.025 * flick);
  let far = reach / lengthen;
  // The angle from the way the bloom faces, as a share of half a turn. In front, angles in
  // the bud are `a` times smaller than in the rose. Behind, they are larger by what is left,
  // so that the back of the bloom is still its back. Between the two there is a knee and no corner.
  let t = atan2(max(off, 1e-7), along) / PI;
  let out = clamp(far / PETAL_REACH, 0.0, 1.0);
  // Ease the angle itself so the tips unfurl throughout the bloom.
  let curl = BUD_TIP * out * out * out * out;
  let closed = BUD_CLOSE + curl;
  // Outer petals loosen before the inner spiral follows.
  let inner = 1.0 - smoothstep(0.04, 0.35, t);
  let unfurl = open - 0.63 * inner * open * shut;
  let a = 1.0 / mix(1.0 / closed, 1.0, unfurl);
  let cone = BUD_BACK / a;
  let b = (1.0 - BUD_BACK) / (1.0 - cone);
  let knee = 0.25 * cone;
  let k = clamp((t - cone + knee) / (2.0 * knee), 0.0, 1.0);
  let bent = a * t + (b - a) * (2.0 * knee * (k * k * k - 0.5 * k * k * k * k) + max(t - cone - knee, 0.0));
  let direction = BUD_FACE * cos(bent * PI) + aside / max(off, 1e-5) * sin(bent * PI);
  var bud: Bud;
  bud.at = BUD_HIP + direction * far;
  // How much faster the place in the rose moves than the point of the bud: round the
  // cone, across it, and for the tips being drawn in more than the hip.
  let slope = mix(a, b, k * k * (3.0 - 2.0 * k));
  let about = min(sin(bent * PI) / max(sin(t * PI), 1e-4), a);
  let drawn = PI * min(t, cone) * (1.0 - unfurl) * 4.0 * curl * a * a / (closed * closed);
  let most = max(max(slope, about), 1.0);
  bud.steep = sqrt(most * most + drawn * drawn) / (size * min(1.0, lengthen));
  bud.thin = slope / size;
  return bud;
}

/** A stem segment with round ends. */
fn stemSegment(p: vec3f, a: vec3f, b: vec3f, radius: f32) -> f32 {
  let edge = b - a;
  let t = clamp(dot(p - a, edge) / dot(edge, edge), 0.0, 1.0);
  return length(p - a - edge * t) - radius;
}

/**
 * The last bend grows with the bud. Its knuckles follow the last turn of the baked
 * stem as it bows. The lower stem, thorns and leaves come from the field throughout.
 */
fn growingStem(f: vec3f, g: Growth) -> f32 {
  var stem = stemSegment(f, vec3f(0.004, 0.505, 0.002), ROSE_NECK, 0.027);
  if (f.y < 0.48) {
    return stem;
  }
  let elbow = mix(vec3f(-0.025, 0.77, 0.013), vec3f(-0.098, 0.885, 0.042), g.bend);
  let tip = mix(vec3f(-0.009, 0.837, 0.018), vec3f(-0.071, 0.896, 0.042), g.bend);
  stem = smoothMin(stem, stemSegment(f, ROSE_NECK, elbow, 0.026), 0.009).x;
  stem = smoothMin(stem, stemSegment(f, elbow, tip, 0.025), 0.009).x;
  stem = smoothMin(stem, stemSegment(f, tip, g.hip, 0.024), 0.009).x;
  let hip = length(f - g.hip) - mix(0.036, 0.05, g.open);
  return smoothMin(stem, hip, 0.03).x;
}

/** The folded petals are expensive to sample. Stay outside their envelope until close. */
fn petalsAt(f: vec3f, g: Growth, wide: bool) -> f32 {
  let axis = BUD_FACE * cos(g.lift) - cross(BUD_HINGE, BUD_FACE) * sin(g.lift);
  let along = clamp(dot(f - g.hip, axis), 0.0, 0.13 * (1.0 - g.open));
  let bound = length(f - g.hip - axis * along) - mix(0.105, PETAL_REACH + 0.035, g.open);
  if (bound > 0.02) {
    return bound;
  }
  let bud = inRose(f, g);
  let wax = 1.0 - 0.85 * smoothstep(0.075, 0.23, length(bud.at - BUD_HIP));
  let swell = min(BUD_PUFF * wax * (1.0 - g.open) * bud.thin, 0.03);
  return max(bound, (shapeAt(PETALS, bud.at, wide) - swell) / bud.steep);
}

// The upper stem and bud grow together out of the neck. Keep the lower stem
// anchored to the plinth while the leaves spread in succession.
fn shootPoint(f: vec3f, g: Growth) -> vec3f {
  let rise = max(f.y - ROSE_NECK.y, 0.0);
  let size = mix(1.0, g.rise, smoothstep(0.0, 0.08, rise));
  return ROSE_NECK + (f - ROSE_NECK) / size;
}

fn roseAt(f: vec3f, stage: f32, wide: bool) -> f32 {
  if (stage >= ROSE_SETTLED) {
    return shapeAt(ROSE, f, wide);
  }
  let g = roseGrowth(stage);
  let p = shootPoint(f, g);
  let stem = growingStem(p, g);
  let petals = petalsAt(p, g, wide);
  let shoot = smoothMin(stem, petals, ROSE_JOIN).x * g.rise;
  // The leaves stay below the neck. Skip the baked stem if the shoot is closer.
  if (stage < 0.8 && shoot < f.y - ROSE_NECK.y) {
    return shoot;
  }

  // The upper leaf clears the wax first. The blade comes out curled,
  // sweeps away from the stalk, then gives under its own weight.
  let delay = 0.14 * smoothstep(0.045, 0.46, ROSE_NECK.y - f.y);
  let age = stage - delay;
  let spread = smoothstep(0.18, 0.65, age);
  let size = mix(0.065, 1.0, spread);
  let radius = length(f.xz);
  let blade = smoothstep(0.039, 0.105, radius);
  let scale = mix(1.0, 1.0 / size, blade);
  let tip = smoothstep(0.075, 0.44, radius * scale) * blade;
  let arc = 4.0 * spread * (1.0 - spread);
  let settle = recoil((age - 0.495) / 0.29);
  let up = tip * (0.089 * arc - 0.019 * settle);
  let turn = tip * (0.35 * arc + 0.04 * settle);
  let at = turnFold(f.xz, turn) * scale;
  let root = vec3f(at.x, f.y - up, at.y);
  let whole = shapeAt(ROSE, root, wide);
  let base = max(whole / scale, root.y - 0.56);
  let stalk = mix(whole / scale, shoot, smoothstep(0.51, 0.565, f.y));
  let growing = mix(stalk, min(shoot, base), blade);
  // As the tip settles, ease the bend into the exact contour of the carved stem.
  return mix(growing, whole, smoothstep(0.8, ROSE_SETTLED, stage));
}

/** Follow the same opening petals when placing the colour in the heart of the flower. */
fn bloomPoint(f: vec3f, stage: f32) -> vec3f {
  if (stage >= ROSE_SETTLED) {
    return f;
  }
  let g = roseGrowth(stage);
  let p = shootPoint(f, g);
  if (length(p - g.hip) > PETAL_REACH) {
    // Keep points outside the bud outside the petal field as the shoot rises.
    return BUD_HIP + (p - g.hip);
  }
  return inRose(p, g).at;
}

/** How fast `smoothstep` is rising at `x`. */
fn smoothRise(low: f32, high: f32, x: f32) -> f32 {
  let u = clamp((x - low) / (high - low), 0.0, 1.0);
  return 6.0 * u * (1.0 - u) / (high - low);
}

const SPROUT_JOIN = 0.014;
// Height range over which the chest gives way to the neck in the original carving.
const FOLD_START = 0.405;
const FOLD_END = 0.625;

/**
 * Let the back of the head open first. The brow tips forwards after it, then the
 * rim folds under its weight. Undo the drop before the outward lean so the face
 * curls over the neck in one piece. The fourth component shortens the ray step
 * where the stone bends most sharply.
 */
fn foldHead(p: vec3f, stage: f32, run: f32) -> vec4f {
  let back = smoothstep(0.0, 0.27, stage);
  let bow = smoothstep(0.065, 0.37, stage);
  let curl = smoothstep(0.15, 0.48, stage);
  let rear = 1.0 - smoothstep(-0.19, 0.085, p.z);
  let forward = smoothstep(0.09, 0.31, p.z);
  let hollow = 1.0 - smoothstep(0.0, 0.195, length(p.xz - vec2f(0.012, -0.035)));
  let side = smoothstep(0.045, 0.245, abs(p.x - 0.045));
  let fall = back * (0.23 * rear + 0.095 * hollow) +
      bow * (0.065 + 0.14 * forward) + curl * (0.115 * forward + 0.13 * side + 0.085 * run);
  let neck = smoothstep(FOLD_START, FOLD_END, p.y);
  var q = p;
  q.y += fall * neck;
  let crown = smoothstep(0.62, 0.98, q.y);
  q.z -= crown * (0.085 * bow - 0.12 * back * rear);
  let stretch = 1.0 + fall * smoothRise(FOLD_START, FOLD_END, p.y);
  let slope = neck * (back + 1.35 * curl);
  return vec4f(q, 1.0 / length(vec2f(stretch, slope)));
}

/**
 * Follow a column of wax all the way to the plinth. The shoulders and face
 * descend together. The bloom sets the pace while the shadow over each
 * shoulder can pull it a little ahead of the other.
 */
fn givingWay(form: u32, f: vec3f, stage: f32, w: f32, wide: bool) -> f32 {
  let phase = mix(w, stage, 0.6);
  let given = smoothstep(0.09, 0.82, phase);
  let soft = 4.0 * given * (1.0 - given);
  // Gather the shoulders over the plinth and lower the last folds into the pool.
  let sink = 0.12 * smoothstep(0.49, 0.795, phase);
  let top = 1.0 - 0.94 * given;
  if (f.y + sink > top + 0.2) {
    return f.y + sink - top;
  }
  let run = waxRun(f, given);
  let height = top - 0.1 * soft * run;
  let across = 1.0 - 0.34 * given - 0.24 * smoothstep(0.43, 0.69, phase);
  var q = vec3f(f.x / across, (f.y + sink) / height, f.z / across);
  // Once the face tips past the chest the unsupported edges pour down the
  // front and back, reaching the pool ahead of the middle.
  let spill = smoothstep(0.215, 0.585, stage);
  let edge = abs(q.z);
  let drop = spill * (0.27 + 0.15 * run);
  q.y += drop * smoothstep(0.08, 0.285, edge);
  let shear = drop * smoothRise(0.08, 0.285, edge) * height / across;
  var kept = height / sqrt(1.0 + shear * shear);
  if (q.y > FOLD_START) {
    let head = foldHead(q, stage, run);
    q = head.xyz;
    kept *= head.w;
  }

  // Let the wax hang in drops beneath each shoulder.
  let arm = smoothstep(0.2, 0.46, abs(q.x));
  q.y += 0.11 * soft * arm * smoothstep(0.05, 0.34, q.y);
  let shoulder = vec2f(select(-0.347, 0.32, q.x > 0.0), 0.018);
  let radius = length(q.xz - shoulder);
  let depth = select(0.18, 0.135, q.x > 0.0);
  let pull = depth * smoothstep(0.075, 0.43, w) * (1.0 - smoothstep(0.51, 0.81, w));
  let sag = pull * (1.0 - smoothstep(0.16, 0.5, q.y));
  q.y += sag * (1.0 - smoothstep(0.008, 0.069, radius));
  let slope = sag * smoothRise(0.008, 0.069, radius);
  kept /= sqrt(1.0 + slope * slope);

  let coat = soft * (0.009 + 0.021 * run);
  let worn = 0.1 * smoothstep(0.72, 0.96, phase);
  return (shapeAt(form, q, wide) - coat) * kept + worn;
}

/** The shoot emerges behind the bowing face. */
fn sprout(first: u32, f: vec3f, stage: f32, w: f32, wide: bool) -> vec2f {
  let old = poolWax(givingWay(first, f, stage, w, wide), f, w);
  let rose = roseAt(f, stage, wide);
  let far = min(w, stage);
  let near = max(w, stage);
  // The weld between the two is kept narrow. Both are read through folds that make their
  // distances come out short, and a wide weld would find stone in the air between them.
  return smoothMin(old, rose, SPROUT_JOIN * smoothstep(0.0, 0.15, near) * (1.0 - smoothstep(0.85, 1.0, far)));
}
