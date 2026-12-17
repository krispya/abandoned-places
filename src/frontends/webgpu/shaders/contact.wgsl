// Precompute the light lost underneath each mesh. Each tile holds its silhouette
// as seen from one direction, projected onto the local XZ plane.
override GRID: u32;
@group(0) @binding(0) var<uniform> extent: vec2f;
@group(0) @binding(1) var silhouettes: texture_2d<f32>;

struct Projection {
  @builtin(position) clip: vec4f,
  @location(0) local: vec2f,
};

@vertex
fn vsProject(@location(0) p: vec3f, @builtin(instance_index) sample: u32) -> Projection {
  // Spiral over the upper hemisphere, biased toward the ceiling lights.
  let u = (f32(sample) + 0.5) / f32(GRID * GRID);
  let angle = f32(sample) * 2.39996323;
  let slope = vec2f(cos(angle), sin(angle)) * sqrt(u / (1.32 - u)) * 0.8;
  let projected = (p.xz + max(p.y, 0.0) * slope) / extent;
  let tile = vec2f(f32(sample % GRID), f32(sample / GRID));
  let uv = (tile + 0.5 + projected * 0.5) / f32(GRID);
  return Projection(vec4f(uv.x * 2.0 - 1.0, 1.0 - uv.y * 2.0, 0.0, 1.0), projected);
}

@fragment
fn fsProject(in: Projection) -> @location(0) f32 {
  if (any(abs(in.local) > vec2f(1.0))) { discard; }
  return 1.0;
}

@vertex
fn vsAverage(@builtin(vertex_index) index: u32) -> @builtin(position) vec4f {
  let corner = vec2f(f32((index << 1u) & 2u), f32(index & 2u));
  return vec4f(corner * 2.0 - 1.0, 0.0, 1.0);
}

@fragment
fn fsAverage(@builtin(position) pixel: vec4f) -> @location(0) f32 {
  let size = textureDimensions(silhouettes) / GRID;
  var blocked = 0.0;
  for (var y = 0u; y < GRID; y++) {
    for (var x = 0u; x < GRID; x++) {
      blocked += textureLoad(silhouettes, vec2u(pixel.xy) + vec2u(x, y) * size, 0).r;
    }
  }
  // Fade the outermost part of the projection in case the object is very tall.
  let d = abs(pixel.xy / vec2f(size) * 2.0 - 1.0);
  return (1.0 - smoothstep(0.74, 1.0, max(d.x, d.y))) * blocked / f32(GRID * GRID);
}

struct Contact {
  @builtin(position) clip: vec4f,
  @location(0) uv: vec2f,
  @location(1) @interpolate(flat) layer: u32,
};

@group(0) @binding(2) var<uniform> viewProj: mat4x4f;
@group(0) @binding(3) var atlas: texture_2d_array<f32>;
@group(0) @binding(4) var linearSampler: sampler;

@vertex
fn vsContact(@builtin(vertex_index) vertex: u32, @location(0) center: vec4f, @location(1) axes: vec4f) -> Contact {
  let uv = vec2f(f32(vertex & 1u), f32(vertex >> 1u));
  let p = center.xz + axes.xy * (2.0 * uv.x - 1.0) + axes.zw * (2.0 * uv.y - 1.0);
  return Contact(viewProj * vec4f(p.x, center.y + 0.0005, p.y, 1.0), uv, u32(center.w));
}

@fragment
fn fsContact(in: Contact) -> @location(0) vec4f {
  let occlusion = textureSample(atlas, linearSampler, in.uv, in.layer).r;
  return vec4f(0.0, 0.0, 0.0, 0.91 * occlusion);
}
