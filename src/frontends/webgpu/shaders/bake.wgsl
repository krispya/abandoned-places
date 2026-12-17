// Path traces the level's boxes to bake what the forward pass cannot compute per pixel:
// bounce light and how much of each light is hidden. One pass fills the lightmap of the
// static surfaces, the other a grid of probes for everything else.

const MAX_BOXES = 96;
const BOUNCES = 3;

struct TraceBox {
  // World space to the unit cube
  inverse: mat4x4f,
  // rgb, and 1 for a box that stands in for a model
  albedo: vec4f,
};

struct Scene {
  count: vec4u,
  boxes: array<TraceBox, MAX_BOXES>,
};

struct Bake {
  // seed, samples per pixel, unused, unused
  counts: vec4u,
  // blend weight of this pass, atlas size, unused, unused
  params: vec4f,
  probeOrigin: vec4f,
  probeSize: vec4f,
  probeDims: vec4f,
};

@group(0) @binding(0) var<uniform> bake: Bake;
@group(0) @binding(1) var<uniform> scene: Scene;
@group(0) @binding(2) var<uniform> lights: Lights;

var<private> rngState: u32;

fn pcg(v: u32) -> u32 {
  let state = v * 747796405u + 2891336453u;
  let word = ((state >> ((state >> 28u) + 4u)) ^ state) * 277803737u;
  return (word >> 22u) ^ word;
}

fn seedRng(pixel: vec2u, salt: u32) {
  rngState = pcg(pixel.x + pcg(pixel.y + pcg(bake.counts.x + salt * 7919u)));
}

fn rand() -> f32 {
  rngState = pcg(rngState);
  return f32(rngState) / 4294967296.0;
}

fn slab(index: u32, origin: vec3f, direction: vec3f) -> vec2f {
  let inverse = scene.boxes[index].inverse;
  let o = (inverse * vec4f(origin, 1.0)).xyz;
  var d = (inverse * vec4f(direction, 0.0)).xyz;
  d = select(d, vec3f(1e-8), abs(d) < vec3f(1e-8));
  let inv = 1.0 / d;
  let t0 = (-1.0 - o) * inv;
  let t1 = (1.0 - o) * inv;
  let near = min(t0, t1);
  let far = max(t0, t1);
  return vec2f(max(max(near.x, near.y), near.z), min(min(far.x, far.y), far.z));
}

// skipInside ignores a stand-in box the origin is inside of, so a probe within a prop still sees out
fn occluded(origin: vec3f, direction: vec3f, maxT: f32, skipInside: bool) -> bool {
  let count = scene.count.x;
  for (var i = 0u; i < count; i++) {
    let t = slab(i, origin, direction);
    if (t.x < t.y && t.y > 0.0 && t.x < maxT) {
      if (skipInside && t.x < 0.0 && scene.boxes[i].albedo.a > 0.5) {
        continue;
      }
      return true;
    }
  }
  return false;
}

struct Hit {
  t: f32,
  index: i32,
  normal: vec3f,
};

fn closest(origin: vec3f, direction: vec3f, skipInside: bool) -> Hit {
  var hit: Hit;
  hit.t = 1e9;
  hit.index = -1;
  let count = scene.count.x;
  for (var i = 0u; i < count; i++) {
    let t = slab(i, origin, direction);
    if (t.x < t.y && t.y > 0.0) {
      if (t.x < 0.0) {
        if (skipInside && scene.boxes[i].albedo.a > 0.5) {
          continue;
        }
        // The origin is buried, so nothing reaches it
        hit.index = -2;
        hit.t = 0.0;
        return hit;
      }
      if (t.x < hit.t) {
        hit.t = t.x;
        hit.index = i32(i);
      }
    }
  }
  if (hit.index >= 0) {
    let inverse = scene.boxes[hit.index].inverse;
    let local = (inverse * vec4f(origin + direction * hit.t, 1.0)).xyz;
    let a = abs(local);
    var face = vec3f(sign(local.x), 0.0, 0.0);
    if (a.y > a.x && a.y > a.z) {
      face = vec3f(0.0, sign(local.y), 0.0);
    } else if (a.z > a.x) {
      face = vec3f(0.0, 0.0, sign(local.z));
    }
    let linear = mat3x3f(inverse[0].xyz, inverse[1].xyz, inverse[2].xyz);
    hit.normal = normalize(transpose(linear) * face);
  }
  return hit;
}

fn basis(n: vec3f) -> mat3x3f {
  let s = select(-1.0, 1.0, n.z >= 0.0);
  let a = -1.0 / (s + n.z);
  let b = n.x * n.y * a;
  return mat3x3f(vec3f(1.0 + s * n.x * n.x * a, s * b, -s * n.x), vec3f(b, s + n.y * n.y * a, -n.y), n);
}

fn cosineDirection(n: vec3f) -> vec3f {
  let u = rand();
  let phi = 2.0 * PI * rand();
  let r = sqrt(u);
  return normalize(basis(n) * vec3f(r * cos(phi), r * sin(phi), sqrt(1.0 - u)));
}

fn sphereDirection() -> vec3f {
  let z = rand() * 2.0 - 1.0;
  let phi = 2.0 * PI * rand();
  let r = sqrt(max(1.0 - z * z, 0.0));
  return vec3f(r * cos(phi), r * sin(phi), z);
}

struct LightSample {
  occluded: vec3f,
  open: vec3f,
};

// Irradiance at p from one point on one light, with and without the boxes in the way.
// omni measures the light arriving from any side, for a probe that has no surface.
fn sampleLight(index: u32, p: vec3f, n: vec3f, omni: bool, skipInside: bool) -> LightSample {
  var result: LightSample;
  result.occluded = vec3f(0.0);
  result.open = vec3f(0.0);
  let light = lights.items[index];
  let u = light.axisU.xyz;
  let v = light.axisV.xyz;
  let q = light.center.xyz + u * (rand() * 2.0 - 1.0) + v * (rand() * 2.0 - 1.0);
  let w = q - p;
  let d2 = max(dot(w, w), 1e-4);
  let dist = sqrt(d2);
  let wn = w / dist;
  let cosLight = dot(-wn, light.normal.xyz);
  var cosSurface = 1.0;
  if (!omni) {
    cosSurface = dot(n, wn);
  }
  if (cosLight <= 0.0 || cosSurface <= 0.0) {
    return result;
  }
  let area = 4.0 * length(u) * length(v);
  let geometry = min(cosSurface * cosLight * area / d2, 8.0);
  result.open = light.radiance.rgb * geometry;
  if (!occluded(p, wn, dist - 2e-3, skipInside)) {
    result.occluded = result.open;
  }
  return result;
}

// Radiance arriving at p along direction, not counting the lights themselves
fn pathRadiance(p: vec3f, firstDirection: vec3f, skipInsideFirst: bool) -> vec3f {
  var throughput = vec3f(1.0);
  var radiance = vec3f(0.0);
  var origin = p;
  var direction = firstDirection;
  var skip = skipInsideFirst;
  let lightCount = lights.count.x;
  for (var bounce = 0; bounce < BOUNCES; bounce++) {
    let hit = closest(origin, direction, skip);
    skip = false;
    if (hit.index < 0) {
      break;
    }
    let albedo = scene.boxes[hit.index].albedo.rgb;
    let x = origin + direction * hit.t + hit.normal * 2e-3;
    // One light picked at random stands for all of them
    let pick = min(u32(rand() * f32(lightCount)), lightCount - 1u);
    let direct = sampleLight(pick, x, hit.normal, false, false);
    radiance += throughput * albedo * direct.occluded * (f32(lightCount) / PI);
    throughput *= albedo;
    origin = x;
    direction = cosineDirection(hit.normal);
  }
  return radiance;
}

// Lightmap

struct TexelIn {
  @location(0) texel: vec2f,
  @location(1) local: vec2f,
  @location(2) center: vec3f,
  @location(3) axisU: vec3f,
  @location(4) axisV: vec3f,
  @location(5) halfSize: vec2f,
};

struct TexelOut {
  @builtin(position) clip: vec4f,
  @location(0) local: vec2f,
  @location(1) @interpolate(flat) center: vec3f,
  @location(2) @interpolate(flat) axisU: vec3f,
  @location(3) @interpolate(flat) axisV: vec3f,
  @location(4) @interpolate(flat) halfSize: vec2f,
};

@vertex
fn vsLightmap(in: TexelIn) -> TexelOut {
  let size = bake.params.y;
  var out: TexelOut;
  out.clip = vec4f(in.texel.x / size * 2.0 - 1.0, 1.0 - in.texel.y / size * 2.0, 0.0, 1.0);
  out.local = in.local;
  out.center = in.center;
  out.axisU = in.axisU;
  out.axisV = in.axisV;
  out.halfSize = in.halfSize;
  return out;
}

struct LightmapOut {
  @location(0) indirect: vec4f,
  @location(1) direct: vec4f,
};

@fragment
fn fsLightmap(in: TexelOut) -> LightmapOut {
  let pixel = vec2u(in.clip.xy);
  // Keep the sample off the seams where faces meet
  let inset = min(vec2f(0.004), in.halfSize * 0.5);
  let local = clamp(in.local, -in.halfSize + inset, in.halfSize - inset);
  let n = normalize(cross(in.axisU, in.axisV));
  let p = in.center + in.axisU * local.x + in.axisV * local.y + n * 2e-3;

  let samples = bake.counts.y;
  let lightCount = lights.count.x;
  var indirect = vec3f(0.0);
  var occludedSum = 0.0;
  var openSum = 0.0;
  for (var s = 0u; s < samples; s++) {
    seedRng(pixel, s);
    for (var i = 0u; i < lightCount; i++) {
      let direct = sampleLight(i, p, n, false, false);
      occludedSum += luminance(direct.occluded);
      openSum += luminance(direct.open);
    }
    indirect += pathRadiance(p, cosineDirection(n), false);
  }
  let scale = 1.0 / f32(samples);
  var out: LightmapOut;
  out.indirect = vec4f(indirect * scale, bake.params.x);
  out.direct = vec4f(occludedSum * scale, openSum * scale, 0.0, bake.params.x);
  return out;
}

// Probes, one slice of the grid per instance

struct SliceOut {
  @builtin(position) clip: vec4f,
  @location(0) @interpolate(flat) slice: u32,
};

@vertex
fn vsProbes(@builtin(vertex_index) vertex: u32, @builtin(instance_index) instance: u32) -> SliceOut {
  var out: SliceOut;
  let corner = vec2f(f32((vertex << 1u) & 2u), f32(vertex & 2u));
  out.clip = vec4f(corner * 2.0 - 1.0, 0.0, 1.0);
  out.slice = instance;
  return out;
}

struct ProbeOut {
  @location(0) ambient: vec4f,
  @location(1) direction: vec4f,
  @location(2) visibility: vec4f,
};

@fragment
fn fsProbes(in: SliceOut) -> ProbeOut {
  let pixel = vec2u(in.clip.xy);
  let cell = (vec3f(f32(pixel.x), f32(pixel.y), f32(in.slice)) + 0.5) / bake.probeDims.xyz;
  let p = bake.probeOrigin.xyz + cell * bake.probeSize.xyz;

  let samples = bake.counts.y * 4u;
  let lightCount = lights.count.x;
  var ambient = vec3f(0.0);
  var direction = vec3f(0.0);
  var occludedSum = 0.0;
  var openSum = 0.0;
  for (var s = 0u; s < samples; s++) {
    seedRng(pixel + vec2u(in.slice * 131u, in.slice * 17u), s);
    for (var i = 0u; i < lightCount; i++) {
      let direct = sampleLight(i, p, vec3f(0.0), true, true);
      occludedSum += luminance(direct.occluded);
      openSum += luminance(direct.open);
    }
    let d = sphereDirection();
    let radiance = pathRadiance(p, d, true);
    ambient += radiance;
    direction += d * (3.0 * luminance(radiance));
  }
  let scale = 1.0 / f32(samples);
  var out: ProbeOut;
  out.ambient = vec4f(ambient * scale, bake.params.x);
  out.direction = vec4f(direction * scale, bake.params.x);
  out.visibility = vec4f(occludedSum * scale, openSum * scale, 0.0, bake.params.x);
  return out;
}
