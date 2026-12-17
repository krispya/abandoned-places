// Bloom, lens response and film.

struct Post {
  // Inverse source size, metres per pixel at unit depth, fog range (zero disables each effect)
  texel: vec4f,
  // exposure, bloom strength, time, fade
  params: vec4f,
  // barrel distortion, motion tile width in pixels, light falloff, grain
  lens: vec4f,
};

@group(0) @binding(0) var<uniform> post: Post;
@group(0) @binding(1) var source: texture_2d<f32>;
@group(0) @binding(2) var linearSampler: sampler;
@group(0) @binding(3) var bloomTexture: texture_2d<f32>;
@group(0) @binding(4) var velocity: texture_2d<f32>;
@group(0) @binding(5) var motionTiles: texture_2d<f32>;
@group(0) @binding(6) var air: texture_3d<f32>;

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

// The resolved HDR alpha holds linear view depth. Opposite samples on a plane
// have cancelling slopes. In a recess both slopes bend towards the eye.
fn contactShade(center: vec2i, z: f32) -> f32 {
  let radius = 0.14;
  if (z <= 0.0 || z > 18.0 || post.texel.z == 0.0) {
    return 1.0;
  }
  let size = vec2i(textureDimensions(source));
  let pixels = min(radius / (post.texel.z * z), 96.0);
  var obscurance = 0.0;
  // Rotate a short spiral per pixel to avoid bands along straight edges.
  let theta = 3.14159 * fract(52.982 * fract(dot(vec2f(center), vec2f(0.06711056, 0.00583715))));
  var axis = vec2f(cos(theta), sin(theta));
  for (var i = 0; i < 9; i++) {
    let t = (f32(i) + 1.0) / 10.0;
    let stepPx = round(axis * (1.0 + pixels * t * t));
    let offset = vec2i(stepPx);
    let a = textureLoad(source, clamp(center + offset, vec2i(0), size - 1), 0).a;
    let b = textureLoad(source, clamp(center - offset, vec2i(0), size - 1), 0).a;
    let depth = vec2f(a, b);
    let dz = z - depth;
    let r = length(stepPx) * post.texel.z * depth;
    let d2 = dz * dz + r * r;
    let cosines = dz * inverseSqrt(max(d2, vec2f(1e-6)));
    let weight = max(0.0, 1.0 - max(d2.x, d2.y) / (radius * radius));
    obscurance += max(0.0, cosines.x + cosines.y - 0.08) * weight;
    axis = mat2x2f(0.3624, 0.9320, -0.9320, 0.3624) * axis;
  }
  return 1.0 - min(0.6, 0.087 * obscurance) * (1.0 - smoothstep(10.0, 18.0, z));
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
  return vec4f(color, scene.a);
}

// Find fast silhouettes even on pixels just outside a moving object. Each tile
// keeps a real vector so opposing movements cannot cancel each other out.
fn longest(a: vec2f, b: vec2f) -> vec2f {
  return select(a, b, dot(b, b) > dot(a, a));
}

@fragment
fn fsMotionTiles(in: ScreenOut) -> @location(0) vec2f {
  let size = i32(post.lens.y);
  let start = vec2i(in.clip.xy) * size;
  let end = min(start + size, vec2i(textureDimensions(velocity)));
  var motion = vec2f(0.0);
  for (var y = start.y; y < end.y; y++) {
    for (var x = start.x; x < end.x; x++) {
      motion = longest(motion, textureLoad(velocity, vec2i(x, y), 0).xy);
    }
  }
  return motion;
}

// How much of a pixel at offset d is covered by the shutter path [-v, v]?
fn coverage(v: vec2f, d: vec2f) -> f32 {
  let t = clamp(dot(d, v) / max(dot(v, v), 1e-5), -1.0, 1.0);
  return 1.0 - smoothstep(0.0, 1.0, length(d - t * v));
}

fn motionBlur(uv: vec2f) -> vec3f {
  let center = textureSampleLevel(source, linearSampler, uv, 0.0);
  let tileSize = post.lens.y;
  if (tileSize == 0.0) { return center.rgb; }
  let pixel = uv / post.texel.xy;
  let local = textureLoad(velocity, vec2i(pixel), 0).xy * 0.5;
  let base = vec2i(floor(pixel / tileSize - 0.5));
  let edge = vec2i(textureDimensions(motionTiles)) - 1;
  var nearby = vec2f(0.0);
  for (var i = 0; i < 4; i++) {
    let tile = clamp(base + vec2i(i % 2, i / 2), vec2i(0), edge);
    nearby = longest(nearby, textureLoad(motionTiles, tile, 0).xy);
  }
  // Prefer the actual surface motion. Borrow a search direction only when a
  // much faster silhouette could cross this pixel during the exposure.
  let path = select(local, nearby * 0.5, length(nearby) > 3.0 * length(local));
  let speed = length(path);
  if (speed < 0.5) { return center.rgb; }
  let radius = min(speed, tileSize * 0.5);
  let steps = i32(ceil(radius));
  let stride = path * (radius / (speed * (f32(steps) + 0.5)));
  let tolerance = max(0.01, center.a * 0.02);
  var sum = center.rgb;
  for (var i = -steps; i <= steps; i++) {
    if (i == 0) { continue; }
    let d = f32(i) * stride;
    let tap = clamp(uv + d * post.texel.xy, 0.5 * post.texel.xy, 1.0 - 0.5 * post.texel.xy);
    let sample = textureSampleLevel(source, linearSampler, tap, 0.0);
    let other = textureLoad(velocity, vec2i(tap / post.texel.xy), 0).xy * 0.5;
    // Only the nearer surface can expose or hide the farther one.
    let front = smoothstep(-tolerance, tolerance, center.a - sample.a);
    let weight = mix(coverage(local, d), coverage(other, d), front);
    sum += mix(center.rgb, sample.rgb, weight);
  }
  return mix(center.rgb, sum / f32(2 * steps + 1), smoothstep(0.5, 1.0, speed));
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
