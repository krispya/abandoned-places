// The valley past the way out, for the scene shader: its water, the fall, its ground, leaves,
// and the light under its trees. A material asks for one of them by its pattern, which is
// material.detail.x: 4 is standing water, 5 is falling water, 6 is ground, 7 is a leaf and
// 8 is rock.

// Keep in step with WATER_LEVEL in level/terrain.ts.
const JUNGLE_WATER = -4.5;

// How much of the water at this pixel is foam. jungleBase leaves it for jungleFinish.
var<private> jungleFoam: f32;

fn jungleKind() -> i32 {
  return i32(material.detail.x + 0.5);
}

// Metres past the wall the way out is in. Negative inside the maze.
fn pastDoor(p: vec3f) -> f32 {
  if (all(frame.valley.xy == vec2f(0))) { return -1000.0; }
  return frame.valley.z + dot(p.xz - frame.cameraPos.xz, frame.valley.xy);
}

fn ripple(p: vec2f, time: f32) -> f32 {
  return mottling(p * 1.3 + vec2f(time * 0.21, time * 0.13))
    + 0.5 * mottling(p * 3.1 - vec2f(time * 0.33, -time * 0.19))
    + 0.25 * mottling(p * 7.3 + vec2f(-time * 0.4, time * 0.52));
}

// How much of the sun gets down through the leaves to a point: patches of it that move a
// little, and none of it taken away inside the maze.
fn canopy(p: vec3f, sun: vec3f) -> f32 {
  let out = smoothstep(1.5, 6.0, pastDoor(p));
  if (out <= 0.0) { return 1.0; }
  let time = frame.cameraPos.w;
  // Where the way to the sun goes through the leaves, some metres up
  let q = p.xz + sun.xz * ((9.0 - p.y) / max(sun.y, 0.2));
  let sway = vec2f(sin(time * 0.6 + q.y * 0.3), cos(time * 0.47 + q.x * 0.3)) * 0.12;
  let clearing = mottling(q * 0.085 + 11.0);
  let boughs = mottling(q * 0.33 + sway * 0.3);
  let leaves = mottling((q + sway) * 1.9);
  let cover = 0.5 * boughs + 0.5 * leaves + 0.55 * (0.5 - clearing);
  return mix(1.0, mix(0.08, 1.0, smoothstep(0.5, 0.7, 1.0 - cover)), out);
}

// The colour of a surface before it is lit, and how solid it is.
fn jungleBase(base: vec4f, p: vec3f, uv: vec2f) -> vec4f {
  jungleFoam = 0.0;
  let kind = jungleKind();
  let time = frame.cameraPos.w;
  if (kind == 4) {
    // uv is how deep the water is here and how far off the foot of the fall is, in metres
    let depth = uv.x;
    let churn = mottling(p.xz * 2.6 + vec2f(time * 0.5, -time * 0.37));
    let shore = 1.0 - smoothstep(0.0, 0.03 + 0.05 * churn, depth);
    let landing = 1.0 - smoothstep(0.0, 1.6, uv.y);
    let fall = (1.0 - smoothstep(0.6, 3.6, uv.y)) * smoothstep(0.3, 0.72, churn + 0.4 * landing);
    jungleFoam = clamp(max(shore * 0.45, fall), 0.0, 1.0);
    let bed = vec3f(0.07, 0.085, 0.035);
    let deep = vec3f(0.004, 0.026, 0.02);
    let body = mix(bed, deep, smoothstep(0.0, 0.9, depth));
    return vec4f(mix(body, vec3f(0.74, 0.83, 0.8), jungleFoam), 1.0);
  }
  if (kind == 5) {
    // uv is how far across the fall this is, from 0 to 1, and metres down its course
    // Its edges wander as it comes down, and it is thin enough there to see through
    let wander = mottling(vec2f(uv.y * 0.7 - time * 2.2, 3.0)) - 0.5;
    let across = uv.x + 0.16 * wander;
    let strands = mottling(vec2f(across * 9.0, uv.y * 0.45 - time * 2.6));
    let fine = mottling(vec2f(across * 27.0, uv.y * 1.3 - time * 4.1));
    let body = 0.55 * strands + 0.45 * fine;
    let edge = smoothstep(0.08, 0.42, across) * smoothstep(0.92, 0.58, across);
    let white = mix(vec3f(0.5, 0.64, 0.66), vec3f(0.95, 0.97, 0.96), smoothstep(0.25, 0.65, body));
    return vec4f(white, edge * (0.42 + 1.1 * body));
  }
  if (kind == 6) {
    // No two stretches of ground the same: greener in places, worn to bare earth in others
    // and down by the water, and dark where it is wet
    let broad = 0.65 * mottling(p.xz * 0.13) + 0.35 * mottling(p.xz * 0.47 + 31.0);
    var colour = base.rgb * mix(0.6, 1.1, broad);
    let lush = smoothstep(0.42, 0.8, mottling(p.xz * 0.21 + 77.0));
    colour = mix(colour, colour * vec3f(0.78, 1.0, 0.62), lush);
    let grain = mottling(p.xz * 2.3 + 9.0);
    let worn = smoothstep(0.56, 0.72, 0.75 * mottling(p.xz * 0.36 + 5.0) + 0.25 * grain);
    let bank = 1.0 - smoothstep(JUNGLE_WATER + 0.15, JUNGLE_WATER + 0.75 + 0.5 * grain, p.y);
    let earth = vec3f(0.3, 0.19, 0.11) * (0.35 + 2.2 * luminance(base.rgb));
    colour = mix(colour, earth, max(0.8 * worn, bank) * step(0.0, pastDoor(p)));
    let wet = 1.0 - smoothstep(JUNGLE_WATER + 0.02, JUNGLE_WATER + 0.45, p.y);
    return vec4f(colour * mix(1.0, 0.5, wet), base.a);
  }
  if (kind == 8) {
    // Rock, darker in its hollows and where the water wets it
    let broad = 0.6 * mottling(p.xz * 0.19 + p.y * 0.11) + 0.4 * mottling(p.xz * 0.7 + p.y * 0.5 + 13.0);
    let wet = 1.0 - smoothstep(JUNGLE_WATER + 0.02, JUNGLE_WATER + 0.6, p.y);
    return vec4f(base.rgb * mix(0.55, 1.1, broad) * mix(1.0, 0.45, wet), base.a);
  }
  if (kind == 7) {
    // uv runs across the leaf, and from its stalk to its tip
    let along = clamp(uv.y, 0.0, 1.0);
    let off = abs(uv.x - 0.5) * 2.0;
    let width = pow(sin(PI * pow(along, 0.62)), 0.8) * (1.0 - 0.2 * along);
    let rib = 1.0 - smoothstep(0.0, 0.07, off);
    let veins = 1.0 - smoothstep(0.0, 0.16, abs(fract(along * 6.0 - off * 1.6) - 0.5));
    var colour = base.rgb * (0.72 + 0.5 * mottling(p.xz * 9.0 + p.y * 7.0));
    colour = mix(colour, colour * 1.7 + vec3f(0.008, 0.016, 0.0), 0.5 * max(rib, 0.45 * veins));
    colour *= mix(1.0, 0.72, smoothstep(0.5, 1.0, off / max(width, 0.05)));
    return vec4f(colour, 1.0 - smoothstep(width - 0.05, width, off));
  }
  return base;
}

// Which way a surface faces, once what moves on it has moved.
fn jungleNormal(n: vec3f, p: vec3f, uv: vec2f) -> vec3f {
  if (jungleKind() != 4) { return n; }
  let time = frame.cameraPos.w;
  let e = 0.07;
  let h = ripple(p.xz, time);
  let slope = vec2f(ripple(p.xz + vec2f(e, 0), time) - h, ripple(p.xz + vec2f(0, e), time) - h) / e;
  // Rougher where the fall lands, and too fine to make out from far off
  let far = 1.0 / (1.0 + 0.04 * length(frame.cameraPos.xyz - p));
  let rough = (0.05 + 0.3 * exp(-uv.y * 0.35)) * far;
  return normalize(vec3f(-slope.x * rough, 1.0, -slope.y * rough));
}

// What the water shows of the sky and of the trees that stand round it.
fn jungleFinish(color: vec3f, p: vec3f, n: vec3f, v: vec3f, sky: Atmosphere) -> vec3f {
  if (jungleKind() != 4) { return color; }
  let r = reflect(-v, n);
  let up = max(r.y, 0.0);
  var mirrored = mix(sky.zenith, sky.horizon, exp(-up * 4.1));
  let line = 0.62 + 0.3 * mottling(r.xz * 5.0 / (up + 0.25));
  let trees = 1.0 - smoothstep(0.25, line, up);
  mirrored = mix(mirrored, vec3f(0.025, 0.06, 0.02) * (sky.fill + 0.3 * sky.key), 0.92 * trees);
  let glint = pow(max(dot(r, sky.sun), 0.0), 600.0) * 12.0;
  mirrored += sky.key * glint * canopy(p, sky.sun);
  let fresnel = 0.02 + 0.98 * pow(1.0 - clamp(dot(n, v), 0.0, 1.0), 5.0);
  return mix(color, mirrored, fresnel * (1.0 - jungleFoam));
}

// How much of a surface is left by the haze. The open air is clearer than the halls are.
fn jungleHaze(haze: f32, distance: f32, p: vec3f) -> f32 {
  let out = smoothstep(0.0, 4.0, pastDoor(p));
  return mix(haze, 1.0 - smoothstep(31.0, 40.0, distance), out);
}
