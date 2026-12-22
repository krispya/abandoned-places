// What stands between a floor lamp and a surface. A lamp on its side lights the room all
// round, so its depth is kept on the six sides of a cube, in metres from the bulb.
@group(0) @binding(17) var lampDepth: texture_depth_cube_array;
@group(0) @binding(18) var lampSampler: sampler;

const SHADOWED_LAMPS = 2;
const LAMP_SPAN = 8.5;
// Half the width of the light as things near it see it. The shadow of something close to a
// surface is sharp, and one thrown across a room is soft.
const LAMP_RADIUS = 0.035;

struct LampCaster {
  @builtin(position) clip: vec4f,
  @location(0) uv: vec2f,
  @location(1) away: vec3f,
};

@vertex
fn vsLampCaster(in: VertexIn, @location(3) a: vec4f, @location(4) b: vec4f,
                @location(5) c: vec4f, @location(6) d: vec4f, @location(7) slot: f32) -> LampCaster {
  let layer = u32(slot);
  let v = (mat4x4f(a,b,c,d) * vec4f(in.position,1.0)).xyz - frame.lamps[layer / 6u].xyz;
  // Across, down and ahead on each side of a cube map.
  var q = vec3f(-v.z, -v.y, v.x);
  switch (layer % 6u) {
    case 1u: { q = vec3f(v.z, -v.y, -v.x); }
    case 2u: { q = vec3f(v.x, v.z, v.y); }
    case 3u: { q = vec3f(v.x, -v.z, -v.y); }
    case 4u: { q = vec3f(v.x, -v.y, v.z); }
    case 5u: { q = vec3f(-v.x, -v.y, -v.z); }
    default: {}
  }
  return LampCaster(vec4f(q.x, -q.y, 0.5*q.z, q.z), in.uv, v);
}

@fragment
fn fsLampCaster(in: LampCaster) -> @builtin(frag_depth) f32 {
  if (material.detail.w > 0.5 && textureSampleLevel(colorTexture,surfaceSampler,in.uv,0.0).a < 0.4) {
    discard;
  }
  return length(in.away) / LAMP_SPAN;
}

// The share of lamp i's light that no object takes, on its way to p.
fn lampVisibility(i: i32, p: vec3f, n: vec3f, q: vec3f, facing: f32) -> f32 {
  let away = p + n * 0.012 - q;
  let d = length(away);
  let dir = away / d;
  // A texel of the map covers more of a surface the more it leans away from the lamp.
  let bias = 0.01 + 0.0055 * d / max(facing, 0.12);
  let flat = d - bias;
  let across = normalize(cross(dir, select(vec3f(0.0,1.0,0.0), vec3f(1.0,0.0,0.0), abs(dir.y) > 0.9)));
  let down = cross(dir, across);
  var total = 0.0;
  var count = 0.0;
  let search = 0.075 * inverseSqrt(f32(BLOCKER_TAPS));
  for (var k = 0; k < BLOCKER_TAPS; k++) {
    let at = turned(SPIRAL[k]) * search;
    let z = textureSampleLevel(lampDepth, lampSampler, dir + across*at.x + down*at.y, i, 0) * LAMP_SPAN;
    if (z < flat) {
      total += z;
      count += 1.0;
    }
  }
  if (count == 0.0) { return 1.0; }
  let blocker = max(total / count, 0.05);
  // How wide the edge is where it falls, as the bulb sees it.
  let width = clamp(LAMP_RADIUS * (d - blocker) / (blocker * d), 0.004, 0.1);
  let taps = FILTER_TAPS / 2;
  let step = width * inverseSqrt(f32(taps));
  var lit = 0.0;
  for (var k = 0; k < taps; k++) {
    let at = turned(SPIRAL[k]) * step;
    lit += textureSampleCompareLevel(lampDepth, shadowSampler, dir + across*at.x + down*at.y, i, flat / LAMP_SPAN);
  }
  return lit / f32(taps);
}
