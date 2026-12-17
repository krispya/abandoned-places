// Mesh depth is linear in metres along the light's projection axis, including
// the perspective views under the ceiling panels.
struct ShadowView {
  source: vec4f, // origin and projection (0 sun, 1 blinds, otherwise panel)
  tile: vec4f,   // atlas offset, size and one local texel
};

@group(0) @binding(3) var propDepth: texture_depth_2d;
@group(0) @binding(4) var shadowSampler: sampler_comparison;

// 64 texels per metre. The snapped origin always moves by whole texels.
const SUN_SPAN = 24.0;
const WINDOW_SPAN = 3.2;
const PANEL_SPAN = 14.4;
const DEPTH_SPAN = 12.0;

fn projectShadow(p: vec3f, source: vec4f) -> vec4f {
  let local = p - source.xyz;
  if (source.w == 0.0) {
    let sun = atmosphere().sun;
    let ground = local.xz - p.y * (sun.xz / sun.y);
    return vec4f(ground * (2.0 / SUN_SPAN), 10.0 - p.y, 1.0);
  }
  if (source.w == 1.0) {
    let pane = local.yz + vec2f(0.36,0.49) * local.x;
    return vec4f(pane * (2.0 / WINDOW_SPAN), local.x, 1.0);
  }
  return vec4f(local.xz * (2.0 * source.y / PANEL_SPAN), -local.y, -local.y);
}

struct Caster {
  @builtin(position) clip: vec4f,
  @location(0) uv: vec2f,
  @location(1) depth: f32,
};

@vertex
fn vsCaster(in: VertexIn, @location(3) a: vec4f, @location(4) b: vec4f,
            @location(5) c: vec4f, @location(6) d: vec4f, @location(7) slot: f32) -> Caster {
  let world = mat4x4f(a,b,c,d) * vec4f(in.position,1.0);
  let q = projectShadow(world.xyz,frame.lights[u32(slot)].source);
  return Caster(vec4f(q.x,-q.y,0.5*q.w,q.w), in.uv, q.z / DEPTH_SPAN);
}

@fragment
fn fsCaster(in: Caster) -> @builtin(frag_depth) f32 {
  if (in.depth <= 0.0 || (material.detail.w > 0.5 && textureSampleLevel(colorTexture,surfaceSampler,in.uv,0.0).a < 0.4)) {
    discard;
  }
  return in.depth;
}

// How many of the taps below a tier can afford. Fewer are spread over the same disk.
override BLOCKER_TAPS: i32 = 12;
override FILTER_TAPS: i32 = 16;

// A panel's shadows are drawn as if it were this fraction of its width. A whole panel
// spreads the shadow of a chair leg until nothing of it is left to see.
const PENUMBRA = 0.6;

// Fixed taps in light space keep the filter steady through head motion.
const DISK = array<vec2f,16>(
  vec2f(0.00,0.00), vec2f(-0.23,0.21), vec2f(0.04,-0.39), vec2f(0.28,0.37),
  vec2f(-0.52,-0.09), vec2f(0.49,-0.31), vec2f(-0.16,0.61), vec2f(-0.32,-0.61),
  vec2f(0.69,0.25), vec2f(-0.72,0.30), vec2f(0.34,-0.73), vec2f(0.26,0.80),
  vec2f(-0.75,-0.45), vec2f(0.90,-0.20), vec2f(-0.55,0.78), vec2f(-0.13,-0.98)
);

fn propVisibility(p: vec3f, light: ShadowView) -> f32 {
  let tile = light.tile;
  if (tile.z == 0.0) { return 1.0; }
  let q = projectShadow(p,light.source);
  let uv = 0.5 + q.xy * (0.5 / max(q.w,0.001));
  let edge = min(uv,1.0-uv);
  let border = min(edge.x,edge.y);
  // Keep both the blocker search and the filter inside this light's tile.
  if (q.z <= 0.0 || border <= 0.06) { return 1.0; }
  let panel = light.source.w >= 2.0;
  // Search for blockers, then use the distance behind them to size the
  // comparison filter. A fixed radius here would detach the chair legs.
  var slope = 0.009 / WINDOW_SPAN;
  if (light.source.w == 0.0) {
    slope = 0.048 / (SUN_SPAN * atmosphere().sun.y);
  } else if (panel) {
    slope = PENUMBRA * PANEL_HALF_SIZE * light.source.y / (PANEL_SPAN * q.z);
  }
  let search = max(tile.w, min(0.035, slope * min(1.1,q.z*0.45)));
  let centre = tile.xy + uv * tile.z;
  let size = vec2f(textureDimensions(propDepth));
  let depth = q.z - 0.018;
  var total = 0.0;
  var count = 0.0;
  let farStride = 8 / (BLOCKER_TAPS - 4);
  for (var i=0; i<BLOCKER_TAPS; i++) {
    // Include the immediate neighbourhood so thin casters survive in a
    // large search disk. The remaining taps find more distant silhouettes.
    let scale = select(search*1.2, 2.5*tile.w, i<4);
    let offset = DISK[select(4 + (i-4)*farStride, i, i<4)] * (scale * tile.z);
    let sampleDepth = textureLoad(propDepth,vec2i((centre+offset)*size),0) * DEPTH_SPAN;
    if (sampleDepth < depth) {
      total += sampleDepth;
      count += 1.0;
    }
  }
  if (count == 0.0) {
    return textureSampleCompareLevel(propDepth,shadowSampler,centre,depth/DEPTH_SPAN);
  }
  let blocker = total/count;
  let widening = select(1.0, q.z / max(blocker,0.1), panel);
  let width = clamp(slope * (q.z-blocker) * widening, tile.w, 0.055);
  var lit = 0.0;
  let stride = 16 / FILTER_TAPS;
  for (var i=0; i<FILTER_TAPS; i++) {
    let offset = DISK[i*stride] * (width * tile.z);
    lit += textureSampleCompareLevel(propDepth,shadowSampler,centre+offset,depth/DEPTH_SPAN);
    lit += textureSampleCompareLevel(propDepth,shadowSampler,centre-offset,depth/DEPTH_SPAN);
  }
  return mix(1.0, lit/f32(2*FILTER_TAPS), smoothstep(0.06,0.14,border));
}
