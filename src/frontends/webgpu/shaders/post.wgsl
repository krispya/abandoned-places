// Bloom, lens response and film.

struct Post {
  // Inverse source size, metres per pixel at unit depth, fog range (zero disables each effect)
  texel: vec4f,
  // exposure, bloom strength, time, fade
  params: vec4f,
  // barrel distortion, motion tile width in pixels, light falloff, grain
  lens: vec4f,
  shutter: f32,
  delta: f32,
  // Persistent exposure history in stops, initially zero.
  meter: f32,
  adaptation: f32,
};

@group(0) @binding(0) var<uniform> post: Post;
@group(0) @binding(1) var source: texture_2d<f32>;
@group(0) @binding(2) var linearSampler: sampler;
@group(0) @binding(3) var bloomTexture: texture_2d<f32>;
@group(0) @binding(4) var velocity: texture_2d<f32>;
@group(0) @binding(5) var motionTiles: texture_2d<f32>;
@group(0) @binding(6) var air: texture_3d<f32>;
// Linear view depth on its own, copied out of the scene's alpha.
@group(0) @binding(7) var viewDepth: texture_2d<f32>;
// The compute pass updates the same buffer the composite reads as a uniform.
@group(0) @binding(8) var<storage, read_write> eye: Post;

// Depth pairs read around each pixel for contact shading.
override CONTACT_TAPS: i32 = 9;

struct ScreenOut {
  @builtin(position) clip: vec4f,
  @location(0) uv: vec2f,
};

@vertex
fn vs(@builtin(vertex_index) vertex: u32) -> ScreenOut {
  var out: ScreenOut;
  let corner = vec2f(f32((vertex << 1u) & 2u), f32(vertex & 2u));
  out.clip = vec4f(corner * 2.0 - 1.0, 0.0, 1.0);
  out.uv = vec2f(corner.x, 1.0 - corner.y);
  return out;
}

// Contact shading reads depth many times around every pixel. One channel on its own is
// a quarter of the memory to pull through the cache, and holds the same values.
@fragment
fn fsViewDepth(in: ScreenOut) -> @location(0) f32 {
  return textureLoad(source, vec2i(in.clip.xy), 0).a;
}

// One workgroup meters the shaded scene before bloom and the wake-up fade.
var<workgroup> readings: array<vec3f, 256>;

@compute @workgroup_size(16, 16)
fn adaptExposure(@builtin(local_invocation_id) id: vec3u, @builtin(local_invocation_index) i: u32) {
  let uv = (vec2f(id.xy) + 0.5) / 16.0;
  let offset = 2.0 * uv - 1.0;
  let weight = 1.0 - 0.5 * dot(offset, offset);
  // A centre-weighted geometric mean limits the influence of individual tubes.
  let color = textureSampleLevel(source, linearSampler, uv, 0.0).rgb;
  let light = luminanceOf(color);
  // Count bright sources separately so a dark ceiling cannot hide a lamp in direct view.
  let highlights = smoothstep(1.0, 4.0, light) * weight * weight;
  readings[i] = vec3f(log2(clamp(light, 0.004, 0.5)), 1.0, highlights) * weight;
  for (var stride = 128u; stride > 0u; stride /= 2u) {
    workgroupBarrier();
    if (i < stride) {
      readings[i] += readings[i + stride];
    }
  }
  if (i == 0u) {
    // Leave normal office light alone and preserve the contrast between rooms.
    let ev = log2(0.115) - readings[0].x / readings[0].y;
    let correction = sign(ev) * max(0.0, abs(ev) - 0.22) * 0.6;
    let directLight = smoothstep(0.03, 0.18, readings[0].z / readings[0].y);
    let desired = mix(clamp(correction, -0.48, 0.75), -0.48, directLight);
    // Soften passing glances, then open slowly in the dark and recover faster in light.
    eye.meter = mix(eye.meter, desired, 1.0 - exp(-5.0 * eye.delta));
    let rate = select(0.68, 1.75, eye.meter < eye.adaptation);
    eye.adaptation = mix(eye.adaptation, eye.meter, 1.0 - exp(-rate * eye.delta));
    eye.params.x *= exp2(eye.adaptation);
    // Bright sources flare while the eye is still adjusted to a darker view.
    let glare = smoothstep(0.08, 0.65, eye.adaptation - eye.meter);
    eye.params.y *= 1.0 + 1.6 * glare;
  }
}

// Keeps only what is bright enough to bloom
@fragment
fn fsThreshold(in: ScreenOut) -> @location(0) vec4f {
  let t = post.texel.xy;
  var c = textureSampleLevel(source, linearSampler, in.uv + vec2f(-t.x, -t.y), 0.0).rgb;
  c += textureSampleLevel(source, linearSampler, in.uv + vec2f(t.x, -t.y), 0.0).rgb;
  c += textureSampleLevel(source, linearSampler, in.uv + vec2f(-t.x, t.y), 0.0).rgb;
  c += textureSampleLevel(source, linearSampler, in.uv + vec2f(t.x, t.y), 0.0).rgb;
  c *= 0.25;
  let brightness = max(c.r, max(c.g, c.b));
  let knee = 1.0;
  let soft = clamp(brightness - 1.0 + knee, 0.0, 2.0 * knee);
  let weight = max(soft * soft / (4.0 * knee + 1e-4), brightness - 1.0) / max(brightness, 1e-4);
  return vec4f(min(c * weight, vec3f(64.0)), 1.0);
}

@fragment
fn fsDownsample(in: ScreenOut) -> @location(0) vec4f {
  let t = post.texel.xy;
  var c = textureSampleLevel(source, linearSampler, in.uv, 0.0).rgb * 4.0;
  c += textureSampleLevel(source, linearSampler, in.uv + vec2f(-t.x, -t.y), 0.0).rgb;
  c += textureSampleLevel(source, linearSampler, in.uv + vec2f(t.x, -t.y), 0.0).rgb;
  c += textureSampleLevel(source, linearSampler, in.uv + vec2f(-t.x, t.y), 0.0).rgb;
  c += textureSampleLevel(source, linearSampler, in.uv + vec2f(t.x, t.y), 0.0).rgb;
  return vec4f(c / 8.0, 1.0);
}

// Tent filter, added onto the level above
@fragment
fn fsUpsample(in: ScreenOut) -> @location(0) vec4f {
  let t = post.texel.xy;
  var c = textureSampleLevel(source, linearSampler, in.uv, 0.0).rgb * 4.0;
  c += textureSampleLevel(source, linearSampler, in.uv + vec2f(-t.x, 0.0), 0.0).rgb * 2.0;
  c += textureSampleLevel(source, linearSampler, in.uv + vec2f(t.x, 0.0), 0.0).rgb * 2.0;
  c += textureSampleLevel(source, linearSampler, in.uv + vec2f(0.0, -t.y), 0.0).rgb * 2.0;
  c += textureSampleLevel(source, linearSampler, in.uv + vec2f(0.0, t.y), 0.0).rgb * 2.0;
  c += textureSampleLevel(source, linearSampler, in.uv + vec2f(-t.x, -t.y), 0.0).rgb;
  c += textureSampleLevel(source, linearSampler, in.uv + vec2f(t.x, -t.y), 0.0).rgb;
  c += textureSampleLevel(source, linearSampler, in.uv + vec2f(-t.x, t.y), 0.0).rgb;
  c += textureSampleLevel(source, linearSampler, in.uv + vec2f(t.x, t.y), 0.0).rgb;
  return vec4f(c / 16.0, 1.0);
}

fn toneMap(color: vec3f) -> vec3f {
  // ACES fit by Stephen Hill
  let input = mat3x3f(
    vec3f(0.59719, 0.07600, 0.02840),
    vec3f(0.35458, 0.90834, 0.13383),
    vec3f(0.04823, 0.01566, 0.83777)
  );
  let output = mat3x3f(
    vec3f(1.60475, -0.10208, -0.00327),
    vec3f(-0.53108, 1.10813, -0.07276),
    vec3f(-0.07367, -0.00605, 1.07602)
  );
  let v = input * color;
  let a = v * (v + 0.0245786) - 0.000090537;
  let b = v * (0.983729 * v + 0.4329510) + 0.238081;
  return clamp(output * (a / b), vec3f(0.0), vec3f(1.0));
}

fn toSrgb(c: vec3f) -> vec3f {
  let low = c * 12.92;
  let high = 1.055 * pow(c, vec3f(1.0 / 2.4)) - 0.055;
  return select(high, low, c <= vec3f(0.0031308));
}

fn hash(p: vec2f) -> f32 {
  var q = fract(vec3f(p.xyx) * 0.1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}

// Opposite samples on a plane
// have cancelling slopes. In a recess both slopes bend towards the eye.
fn contactShade(center: vec2i, z: f32) -> f32 {
  let radius = 0.14;
  if (z <= 0.0 || z > 18.0 || post.texel.z == 0.0) {
    return 1.0;
  }
  let size = vec2i(textureDimensions(viewDepth));
  let pixels = min(radius / (post.texel.z * z), 96.0);
  var obscurance = 0.0;
  // Rotate a short spiral per pixel to avoid bands along straight edges.
  let theta = 3.14159 * fract(52.982 * fract(dot(vec2f(center), vec2f(0.06711056, 0.00583715))));
  var axis = vec2f(cos(theta), sin(theta));
  for (var i = 0; i < CONTACT_TAPS; i++) {
    let t = (f32(i) + 1.0) / (f32(CONTACT_TAPS) + 1.0);
    let stepPx = round(axis * (1.0 + pixels * t * t));
    let offset = vec2i(stepPx);
    let a = textureLoad(viewDepth, clamp(center + offset, vec2i(0), size - 1), 0).r;
    let b = textureLoad(viewDepth, clamp(center - offset, vec2i(0), size - 1), 0).r;
    let depth = vec2f(a, b);
    let dz = z - depth;
    let r = length(stepPx) * post.texel.z * depth;
    let d2 = dz * dz + r * r;
    let cosines = dz * inverseSqrt(max(d2, vec2f(1e-6)));
    let weight = max(0.0, 1.0 - max(d2.x, d2.y) / (radius * radius));
    obscurance += max(0.0, cosines.x + cosines.y - 0.08) * weight;
    axis = mat2x2f(0.3624, 0.9320, -0.9320, 0.3624) * axis;
  }
  // Fewer taps each stand for more of the disk.
  let shade = 0.087 * obscurance * (9.0 / f32(CONTACT_TAPS));
  return 1.0 - min(0.6, shade) * (1.0 - smoothstep(10.0, 18.0, z));
}

// Accumulate the shadow with its surface during the shutter interval.
@fragment
fn fsShade(in: ScreenOut) -> @location(0) vec4f {
  let pixel = vec2i(in.clip.xy);
  let scene = textureLoad(source, pixel, 0);
  var color = scene.rgb * contactShade(pixel, scene.a);
  if (post.texel.w > 0.0) {
    // Match the quadratic view-depth slices, sampling only the air before the surface.
    let slices = f32(textureDimensions(air).z);
    let layer = sqrt(clamp(scene.a/post.texel.w,0.0,1.0)) * (slices-1.0);
    let fog = textureSampleLevel(air,linearSampler,vec3f(in.uv,(layer+0.5)/slices),0);
    color = color*fog.a + fog.rgb;
  }
  // Opaque for the upscaler, which carries alpha as coverage. Later passes
  // read depth from the scene itself.
  return vec4f(color, 1.0);
}

// Find fast silhouettes even on pixels just outside a moving object. Each tile
// keeps a real vector so opposing movements cannot cancel each other out.
fn longest(a: vec2f, b: vec2f) -> vec2f {
  return select(a, b, dot(b, b) > dot(a, a));
}

// A tile is gathered in two steps of four pixels a side. One pass reading all of a tile's
// pixels would put every read into a handful of small render tiles, which a GPU that
// shades tile by tile cannot spread across its cores.
const TILE_STEP = 4;

fn longestIn(corner: vec2i, scale: vec2f) -> vec2f {
  let start = corner * TILE_STEP;
  let end = min(start + TILE_STEP, vec2i(textureDimensions(velocity)));
  var motion = vec2f(0.0);
  for (var y = start.y; y < end.y; y++) {
    for (var x = start.x; x < end.x; x++) {
      motion = longest(motion, textureLoad(velocity, vec2i(x, y), 0).xy * scale);
    }
  }
  return motion;
}

// Compare lengths in pixels. A fraction of the screen is longer across than up.
@fragment
fn fsMotionQuads(in: ScreenOut) -> @location(0) vec2f {
  return longestIn(vec2i(in.clip.xy), vec2f(textureDimensions(velocity)));
}

// Reads the quads, which are already in pixels.
@fragment
fn fsMotionTiles(in: ScreenOut) -> @location(0) vec2f {
  return longestIn(vec2i(in.clip.xy), vec2f(1.0));
}

// Pixels per frame to the pixels swept while the shutter is open.
fn exposed(motion: vec2f) -> vec2f {
  return clamp(motion * post.shutter, vec2f(-128.0), vec2f(128.0));
}

// How much of a pixel at offset d is covered by the shutter path [-v, v]?
fn coverage(v: vec2f, d: vec2f) -> f32 {
  let t = clamp(dot(d, v) / max(dot(v, v), 1e-5), -1.0, 1.0);
  return 1.0 - smoothstep(0.0, 1.0, length(d - t * v));
}

// Measure the blur in the pixels the scene was drawn in, which are the pixels of
// the velocity buffer. The source may have been upscaled since.
fn motionBlur(uv: vec2f) -> vec3f {
  let center = textureSampleLevel(source, linearSampler, uv, 0.0).rgb;
  let tileSize = post.lens.y;
  if (tileSize == 0.0) { return center; }
  let grid = vec2f(textureDimensions(velocity));
  let pixel = uv * grid;
  let local = exposed(textureLoad(velocity, vec2i(pixel), 0).xy * grid) * 0.5;
  let base = vec2i(floor(pixel / tileSize - 0.5));
  let edge = vec2i(textureDimensions(motionTiles)) - 1;
  var nearby = vec2f(0.0);
  for (var i = 0; i < 4; i++) {
    let tile = clamp(base + vec2i(i % 2, i / 2), vec2i(0), edge);
    nearby = longest(nearby, textureLoad(motionTiles, tile, 0).xy);
  }
  nearby = exposed(nearby);
  // Prefer the actual surface motion. Borrow a search direction only when a
  // much faster silhouette could cross this pixel during the exposure.
  let path = select(local, nearby * 0.5, length(nearby) > 3.0 * length(local));
  let speed = length(path);
  if (speed < 0.5) { return center; }
  let radius = min(speed, tileSize * 0.5);
  let steps = i32(ceil(radius));
  let stride = path * (radius / (speed * (f32(steps) + 0.5)));
  let depth = textureSampleLevel(viewDepth, linearSampler, uv, 0.0).r;
  let tolerance = max(0.01, depth * 0.02);
  let margin = 0.5 * post.texel.xy;
  var sum = center;
  for (var i = -steps; i <= steps; i++) {
    if (i == 0) { continue; }
    let d = f32(i) * stride;
    let tap = clamp(uv + d / grid, margin, 1.0 - margin);
    let sample = textureSampleLevel(source, linearSampler, tap, 0.0).rgb;
    let sampleDepth = textureSampleLevel(viewDepth, linearSampler, tap, 0.0).r;
    let other = exposed(textureLoad(velocity, vec2i(tap * grid), 0).xy * grid) * 0.5;
    // Only the nearer surface can expose or hide the farther one.
    let front = smoothstep(-tolerance, tolerance, depth - sampleDepth);
    let weight = mix(coverage(local, d), coverage(other, d), front);
    sum += mix(center, sample, weight);
  }
  return mix(center, sum / f32(2 * steps + 1), smoothstep(0.5, 1.0, speed));
}

@fragment
fn fsComposite(in: ScreenOut) -> @location(0) vec4f {
  // Measure from the optical axis in sensor pixels. The corner radius is one
  // and the lens stays circular even on a wide display.
  let texel = post.texel.xy;
  let radial = (2.0 * in.uv - 1.0) * normalize(1.0 / texel);
  let r2 = dot(radial, radial);
  let scale = 1.0 / (1.0 + post.lens.x * (1.0 - r2));
  let screen = 0.5 + (in.uv - 0.5) * scale;
  let uv = clamp(screen, 0.5 * texel, 1.0 - 0.5 * texel);

  var color = motionBlur(uv);
  color += textureSampleLevel(bloomTexture, linearSampler, uv, 0.0).rgb * post.params.y;

  // Cosine-fourth light falloff with a partially corrected lens.
  let cos2 = 1.0 / (1.0 + post.lens.z * r2);
  color *= post.params.x * post.params.w * cos2 * cos2;
  // Partially adapt to the warm tubes, leaving a little blue in deep shadows.
  let adapted = color * vec3f(0.94, 1.015, 1.25);
  color = toSrgb(toneMap(adapted) + vec3f(0.0015, 0.0020, 0.0030) * post.params.w);

  let grain = hash(in.clip.xy + vec2f(post.params.z * 61.7, post.params.z * 37.3)) - 0.5;
  color += grain * post.lens.w * (1.0 - 0.6 * luminanceOf(color)) * post.params.w;
  return vec4f(color, 1.0);
}

fn luminanceOf(c: vec3f) -> f32 {
  return dot(c, vec3f(0.2126, 0.7152, 0.0722));
}

// Copies one mip level into the next, for textures loaded from images
@fragment
fn fsCopy(in: ScreenOut) -> @location(0) vec4f {
  return textureSampleLevel(source, linearSampler, in.uv, 0.0);
}
