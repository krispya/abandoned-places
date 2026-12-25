// Mesh depth is linear in metres along the light's projection axis, including
// the perspective views under the ceiling panels.
struct ShadowView {
  source: vec4f, // origin and projection (0 sun, 1 blinds, otherwise panel)
  tile: vec4f,   // atlas offset, size and one local texel
};

@group(0) @binding(3) var propDepth: texture_depth_2d;
@group(0) @binding(4) var shadowSampler: sampler_comparison;
// The least depth anywhere near each place in the atlas, sixteen times coarser. See cover.wgsl.
@group(0) @binding(12) var propCover: texture_depth_2d;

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

// A discard anywhere in a shader stops the GPU from passing over what is hidden. Most things have
// nothing to cut out, and a heap of wire carts draws a quarter faster without it.
@fragment
fn fsSolidCaster(in: Caster) -> @builtin(frag_depth) f32 {
  return in.depth;
}

// How many lookups a tier can afford: depths read in search of what stands between a
// surface and its light, and comparisons in the soft shadow of what was found.
override BLOCKER_TAPS: i32 = 12;
override FILTER_TAPS: i32 = 24;

// A panel's shadows are drawn as if it were this fraction of its width. A whole panel
// spreads the shadow of a chair leg until nothing of it is left to see.
const PENUMBRA = 0.6;

// A spiral that turns by the golden angle and reaches sqrt(i + 0.5) on its i-th tap. Its
// first n taps cover a disk of radius sqrt(n) evenly, whatever n is, up to the 32 here.
const SPIRAL = array<vec2f,32>(
  vec2f(0.707,0.000), vec2f(-0.903,0.827), vec2f(0.138,-1.575), vec2f(1.138,1.485),
  vec2f(-2.089,-0.369), vec2f(1.979,-1.259), vec2f(-0.662,2.462), vec2f(-1.262,-2.430),
  vec2f(2.739,1.000), vec2f(-2.849,1.176), vec2f(1.373,-2.935), vec2f(1.015,3.236),
  vec2f(-3.059,-1.773), vec2f(3.589,-0.789), vec2f(-2.190,3.115), vec2f(-0.506,-3.904),
  vec2f(3.106,2.618), vec2f(-4.180,0.173), vec2f(3.049,-3.034), vec2f(-0.204,4.411),
  vec2f(-2.901,-3.476), vec2f(4.595,0.618), vec2f(-3.894,2.709), vec2f(1.064,-4.729),
  vec2f(2.461,4.295), vec2f(-4.811,-1.535), vec2f(4.673,-2.159), vec2f(-2.025,4.837),
  vec2f(-1.807,-5.023), vec2f(4.808,2.527), vec2f(-5.340,1.408), vec2f(3.035,-4.721)
);

// Each pixel turns the spiral its own way. Fixed taps print faint copies of a caster's
// outline across its soft shadow; turned taps trade them for grain finer than the film's.
var<private> tapTurn: vec2f = vec2f(1.0,0.0);

fn turnTaps(pixel: vec2f) {
  let angle = 6.2831853 * fract(52.9829189 * fract(dot(pixel, vec2f(0.06711056,0.00583715))));
  tapTurn = vec2f(cos(angle), sin(angle));
}

fn turned(v: vec2f) -> vec2f {
  return vec2f(v.x*tapTurn.x - v.y*tapTurn.y, v.x*tapTurn.y + v.y*tapTurn.x);
}

// How fast the depth of a flat surface changes across its light's tile, in metres for
// each width of the tile. The side of a case under a panel is all but edge on to the map:
// one texel can span a hand's height of it.
fn depthSlope(p: vec3f, n: vec3f, source: vec4f, q: vec4f, uv: vec2f) -> vec2f {
  let across = normalize(cross(n, select(vec3f(0.0,1.0,0.0), vec3f(1.0,0.0,0.0), abs(n.y) > 0.7)));
  let along = cross(n, across);
  let a = projectShadow(p + 0.02*across, source);
  let b = projectShadow(p + 0.02*along, source);
  let ua = 0.5 + a.xy * (0.5 / max(a.w,0.001)) - uv;
  let ub = 0.5 + b.xy * (0.5 / max(b.w,0.001)) - uv;
  let za = a.z - q.z;
  let zb = b.z - q.z;
  let area = ua.x*ub.y - ua.y*ub.x;
  return vec2f(za*ub.y - zb*ua.y, zb*ua.x - za*ub.x) / select(max(area,1e-9), min(area,-1e-9), area < 0.0);
}

fn propVisibility(p: vec3f, n: vec3f, light: ShadowView) -> f32 {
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
  // The tallest thing that can stand over a surface, and how far aside its shadow can start.
  let rise = min(1.1,q.z*0.45);
  let search = max(tile.w, min(0.035, slope * select(rise, rise / (q.z - rise), panel)));
  let centre = tile.xy + uv * tile.z;
  let flat = q.z - 0.018;
  // Most surfaces have nothing between them and the light. One lookup says so. The sun's
  // search is wider than the cover map allows for.
  if (light.source.w >= 1.0) {
    let cover = textureLoad(propCover, vec2i(centre * vec2f(textureDimensions(propCover))), 0);
    if (flat <= cover * DEPTH_SPAN) { return 1.0; }
  }
  // A tap aside from the surface point is compared with the surface's own plane under that
  // tap, where the plane climbs towards the light, so a flat face cannot shade itself. Where
  // it falls away the surface point's own depth stands: nothing below it is in its light.
  // A texel's depth is taken at its middle, up to a texel from where it is read.
  let grade = depthSlope(p,n,light.source,q,uv);
  let depth = flat - min(4.0, (abs(grade.x)+abs(grade.y)) * tile.w);
  let size = vec2f(textureDimensions(propDepth));
  var total = 0.0;
  var count = 0.0;
  for (var i=0; i<BLOCKER_TAPS; i++) {
    // Include the immediate neighbourhood so thin casters survive in a
    // large search disk. The remaining taps find more distant silhouettes.
    let near = i < 4;
    let reach = select(search*1.2*inverseSqrt(f32(BLOCKER_TAPS-4)), 2.5*tile.w*0.5, near);
    let aside = select(turned(SPIRAL[max(i-4,0)]), SPIRAL[i], near) * reach;
    let sampleDepth = textureLoad(propDepth,vec2i((centre+aside*tile.z)*size),0) * DEPTH_SPAN;
    if (sampleDepth < depth + min(0.0,dot(grade,aside))) {
      total += sampleDepth;
      count += 1.0;
    }
  }
  if (count == 0.0) {
    return textureSampleCompareLevel(propDepth,shadowSampler,centre,depth/DEPTH_SPAN);
  }
  let blocker = total/count;
  // Similar triangles: the panel's width as the surface sees it, times how far the blocker
  // stands off the surface for each metre it hangs below the panel.
  let widening = select(1.0, 1.0 / max(blocker,0.1), panel);
  let width = clamp(slope * (q.z-blocker) * widening, tile.w, 0.055);
  var lit = 0.0;
  let step = width * inverseSqrt(f32(FILTER_TAPS));
  for (var i=0; i<FILTER_TAPS; i++) {
    let aside = turned(SPIRAL[i]) * step;
    lit += textureSampleCompareLevel(propDepth,shadowSampler,centre+aside*tile.z,
      (depth + min(0.0,dot(grade,aside)))/DEPTH_SPAN);
  }
  return mix(1.0, lit/f32(FILTER_TAPS), smoothstep(0.06,0.14,border));
}
