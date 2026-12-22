// The woman rises through the heart of the plant. Use the same clock for her
// and the bloom, with just enough local variation to let one fold lead another.
fn veilPhase(stage: f32, w: f32) -> f32 {
  return mix(max(stage - 1.0, 0.0), w, 0.13);
}

fn turnFold(v: vec2f, angle: f32) -> vec2f {
  return v * cos(angle) + vec2f(-v.y, v.x) * sin(angle);
}

// The stem fills out from the hem upwards. Turn the folds into place, with
// the shoulders arriving last. The foot never lifts off the plinth.
fn drapery(form: u32, f: vec3f, t: f32, wide: bool) -> f32 {
  let rise = smoothstep(0.265, 0.795, t);
  let height = mix(0.752, 1.0, rise);
  let y = f.y / height;
  let high = smoothstep(0.1, 0.94, y);
  let spread = smoothstep(0.025, 0.56, t - 0.075 * high);
  let width = mix(0.11, 1.0, spread);
  let turn = -(0.255 + 0.385 * high) * (1.0 - smoothstep(0.3, 0.81, t - 0.12 * high));
  let at = turnFold(f.xz, turn) / width;
  var p = vec3f(at.x, y, at.y);

  // She lifts her head as the petals pass, settling against her hand.
  let chin = smoothstep(0.695, 0.9, y);
  let bow = 0.17 * (1.0 - smoothstep(0.37, 0.76, t));
  let face = vec2f(-0.682, 0.732);
  let forward = dot(at + 0.035, face);
  let lifted = turnFold(vec2f(forward, y - 0.8), chin * bow);
  p += vec3f(face.x, 0.0, face.y) * (lifted.x - forward);
  p.y = 0.8 + lifted.y;
  let d = shapeAt(form, p, wide);
  let resolve = smoothstep(0.47, 0.88, t + 0.25 * high);
  let soft = smoothstep(0.06, 0.27, t) * (1.0 - resolve);
  return (d - 0.012 * soft) * min(width, height);
}

// The lower blades fall first. Each tip traces an arc as its stalk draws
// against the growing robe, carrying its serrated edge down the pleats.
fn trailingLeaves(f: vec3f, t: f32, wide: bool) -> f32 {
  let late = 0.12 * smoothstep(0.11, 0.5, f.y) + 0.035 * smoothstep(-0.18, 0.18, -f.x);
  let age = t - late;
  let fold = smoothstep(0.025, 0.54, age);
  let width = 1.0 - 0.81 * fold;
  let tip = smoothstep(0.055, 0.47, length(f.xz) / width);
  // The stalk turns first. Its loose end hangs back until the robe gathers it.
  let lag = 0.23 * tip * sin(PI * fold);
  let at = turnFold(f.xz, lag - 0.58 * fold) / width;
  let release = smoothstep(0.0, 0.105, age) * (1.0 - smoothstep(0.105, 0.235, age));
  let sag = tip * (0.206 * fold - 0.038 * release - 0.016 * sin(PI * fold));
  let p = vec3f(at.x, f.y + sag, at.y);
  // The top leaf and the lowest petal are only a few voxels apart.
  // Thin the wax at that edge so the leaf field cannot pick up a petal.
  let film = 0.007 * sin(PI * fold) * (1.0 - smoothstep(0.505, 0.565, p.y));
  let blade = shapeAt(ROSE, p, wide) - film;
  return smoothMax(blade * width, p.y - 0.565, 0.012 * smoothstep(0.09, 0.23, t));
}

// A breath upwards, then the hip rolls over. As the heart bows the outer
// petals hang around the shoulders. Trace them back to the open bloom for
// both the distance and the colour. The last component scales the distance.
fn fallingBloom(f: vec3f, t: f32) -> vec4f {
  let lift = smoothstep(0.0, 0.16, t) * (1.0 - smoothstep(0.16, 0.36, t));
  let bow = smoothstep(0.13, 0.635, t);
  let fall = smoothstep(0.285, 0.845, t);
  let gather = smoothstep(0.245, 0.835, t);
  let hip = BUD_HIP + vec3f(-0.095 * bow, 0.018 * lift - 0.24 * fall, -0.044 * bow);
  let width = 1.0 + 0.02 * lift - 0.64 * gather;
  let twist = bow * (smoothstep(0.245, 0.89, f.y) - 0.24);
  let at = turnFold(f.xz - hip.xz, -twist) / width;
  // Let the tips fall in a spiral. The heart stays cupped a little longer.
  let around = at / sqrt(dot(at, at) + 0.003);
  let spiral = turnFold(around, 0.24 * sin(13.0 * f.y + bow));
  let wave = spiral.x * (3.0 * spiral.y * spiral.y - spiral.x * spiral.x);
  let rim = smoothstep(0.04, 0.285, length(at));
  let tilt = 1.18 * bow - 0.115 * lift;
  let heart = smoothstep(0.015, 0.24, at.x * cos(tilt) - (f.y - hip.y) * sin(tilt));
  let trail = smoothstep(0.14, 0.655, t + 0.032 * wave - 0.058 * around.y - 0.08 * heart);
  let y = f.y - hip.y + rim * (0.32 + 0.04 * wave - 0.105 * around.y) * trail;
  let upright = turnFold(vec2f(at.x, y), tilt);
  let v = vec3f(upright, at.y);
  // Fold the pointed sepals flat against the back as the veil clears them.
  let tuck = smoothMin(dot(v, BUD_FACE), 0.0, 0.045).x * smoothstep(0.19, 0.43, t);
  let p = BUD_HIP + v + BUD_FACE * (1.7 * tuck);
  return vec4f(p, width / (1.0 + 1.45 * trail));
}

// Above the last leaf the stem follows the tilting flower. Once the robe
// covers the stem, read only the petals so they can spill down past the leaves.
fn mantle(f: vec3f, t: f32, wide: bool) -> f32 {
  let bud = fallingBloom(f, t);
  let free = smoothstep(0.235, 0.4, t);
  var d = 0.0;
  if (free < 1.0) {
    let follow = max(smoothstep(0.56, 0.8, f.y), smoothstep(0.175, 0.34, t));
    let p = mix(f, bud.xyz, follow);
    // Overlap the two samples only along the central stalk.
    let cut = mix(0.514, 0.566, smoothstep(0.045, 0.155, length(p.xz)));
    d = max(shapeAt(ROSE, p, wide), cut - p.y);
  }
  if (free > 0.0) {
    d = mix(d, shapeAt(PETALS, bud.xyz, wide), free);
  }
  let coat = 0.004 * smoothstep(0.22, 0.52, t);
  return (d - coat) * bud.w;
}

fn unveil(form: u32, f: vec3f, stage: f32, w: f32, wide: bool) -> vec2f {
  let t = veilPhase(stage, w);
  if (t >= 0.93) {
    return vec2f(shapeAt(form, f, wide), 1.0);
  }
  let robe = drapery(form, f, t, wide);
  if (t >= 0.825) {
    return vec2f(robe, 1.0);
  }
  var rose = mantle(f, t, wide);
  if (f.y < 0.78) {
    let join = 0.012 * smoothstep(0.0, 0.15, t);
    rose = smoothMin(rose, trailingLeaves(f, t, wide), join).x;
  }

  // The first hint of fabric can only break through close to the stem.
  var born = robe;
  if (t < 0.29) {
    let inside = smoothMax(robe, rose + 0.008 - 2.1 * t * t, 0.012);
    born = mix(inside, robe, smoothstep(0.11, 0.29, t));
  }
  let gone = smoothstep(0.635, 0.825, t);
  let join = 0.026 * smoothstep(0.0, 0.3, t) * (1.0 - gone);
  let wax = poolWax(rose, f, t) + 0.045 * gone;
  let blend = smoothMin(wax, born, join);
  return mix(blend, vec2f(robe, 1.0), smoothstep(0.76, 0.825, t));
}
