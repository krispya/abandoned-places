// Forward pass over the streamed floor plan.
override CELL: f32;
override GRID_SIZE: i32;
override WALL_HEIGHT: f32;
override DOOR_HEIGHT: f32;
override DOOR_WIDTH: f32;
override PANEL_HALF_SIZE: f32;

// How much of the ambient light an object takes away where it blocks the lamps.
const PROP_SHELTER = 0.6;
// How far past the door the lit office reaches into a room with its power cut, in metres.
const SPILL_REACH = 6.5;
// How bright the lit office looks through its doorway, against the bounce light inside it.
const SPILL_GLOW = 30.0;
// Past this depth the doorway's light has thinned to nothing, in metres.
const GLOW_REACH = 12.0;

struct Cell {
  ambient: vec4f, // RGB and ceiling height
  panel: vec4f,   // radiance and type (-1 is an empty socket open to the sky)
  edges: vec4f,   // east, north, pillar half-width, sky exposure
  reserve: vec4f, // RGB bounce and panel power when the mains drop out
  circuit: vec4f, // RGB bounce and panel mask on the active room circuit
  grade: vec4f, // descent axes, drop in metres, number of risers
  finishes: vec3u, // floor, wall and ceiling RGB. Bit 24 of the floor marks a breeze.
  wear: f32,
};

struct Frame {
  viewProj: mat4x4f,
  // xyz, and the time in seconds
  cameraPos: vec4f,
  // light scale, debug view, depth into the maze, shutter fraction
  params: vec4f,
  previousViewProj: mat4x4f,
  // previous time and maze depth, render width and height in pixels
  history: vec4f,
  // Loss of detail and the brief overlap on entering a less familiar room.
  forgetting: vec2f,
  // Doorway blackout before entry, mains power after entry.
  anteroom: vec2f,
  outage: f32, // fraction of the room circuit's output lost
  spill: f32, // office light reaching across the threshold
  gi: f32,
  haze: f32,
  probeOrigin: vec2f, // in floor-plan cells
  fogRange: f32,
  minFloor: f32,
  // Sub-pixel offset of this frame's samples in pixels (x right, y down), and
  // how much finer than the pixel grid the surface maps are filtered.
  jitter: vec4f,
  // What the room circuit's tubes give for each unit of their own brightness once they have
  // turned colour, and how far they have turned.
  chroma: vec4f,
  tv: vec4f, // centre of the tube and scale of the cabinet, zero while out of range
  tvRoom: vec4f, // floor plan bounds in metres
  tvLight: vec4f, // mean light emitted by this frame of the film
  lights: array<ShadowView, 27>,
  lamps: array<vec4f, LAMPS>, // the nearest floor lamps: the bulb, and its power
  lampAxes: array<vec4f, LAMPS>, // which way each one's top points, and how much its shadows show
  lampGlows: array<vec4f, LAMPS>, // the light that comes through its shade
  home: vec4f, // blue threshold xz, blue spill or door swing, seconds inside (negative outside)
  homePose: vec4f, // bedroom origin xz and cosine, sine of its heading
  homeDoors: vec4f, // entry and landing threshold in bedroom space
};

const LAMPS = 6;

struct Instance {
  model: mat4x4f,
  previousModel: mat4x4f,
};

struct Material {
  tint: vec4f,
  // rgb, and the kind of emitter: 0 flat, 1 ceiling panel
  emissive: vec4f,
  // roughness factor, metallic constant, normal scale, ao strength
  params: vec4f,
  roughMask: vec4f,
  aoMask: vec4f,
  metalMask: vec4f,
  // surface detail, contrast of the colour map, metres per repeat, 1 to cut out what is clear
  detail: vec4f,
  average: vec3f, // mean colour
  hasHinges: f32,
};

struct LeafHinge {
  pivot: vec3f,
  vein: u32,
};

@group(0) @binding(0) var<uniform> frame: Frame;
@group(0) @binding(1) var<storage, read> cells: array<Cell>;
@group(0) @binding(2) var<storage, read> instances: array<Instance>;

@group(1) @binding(0) var<uniform> material: Material;
@group(1) @binding(1) var surfaceSampler: sampler;
@group(1) @binding(2) var colorTexture: texture_2d<f32>;
@group(1) @binding(3) var normalTexture: texture_2d<f32>;
@group(1) @binding(4) var roughTexture: texture_2d<f32>;
@group(1) @binding(5) var aoTexture: texture_2d<f32>;
@group(1) @binding(6) var<storage, read> hinges: array<LeafHinge>;

// The grid is a power of two across, so wrapping a cell onto it is a mask. An integer
// remainder is slow on a phone's GPU, and the wall test wraps dozens of cells a pixel.
fn cellAt(index: vec2i) -> Cell {
  let local = index & vec2i(GRID_SIZE - 1);
  return cells[local.y * GRID_SIZE + local.x];
}

fn pcg(value: u32) -> u32 {
  let state = value * 747796405u + 2891336453u;
  let word = ((state >> ((state >> 28u) + 4u)) ^ state) * 277803737u;
  return (word >> 22u) ^ word;
}

fn supply(cell: Cell) -> f32 {
  return mix(cell.reserve.w, 1.0, frame.anteroom.y) * (1.0 - frame.outage * cell.circuit.w);
}

fn panelPower(cell: Cell, roomPower: f32, officePower: f32) -> f32 {
  let cut = select(roomPower, frame.anteroom.x, cell.panel.w >= 3.0);
  return supply(cell) * select(cut, officePower, cell.reserve.w == 1.0);
}

// Light from the room circuit in the colour its tubes have turned. 'share' is how much of
// the light is theirs.
fn recoloured(light: vec3f, share: f32) -> vec3f {
  return mix(light, luminance(light) * frame.chroma.rgb, frame.chroma.a * share);
}

// Kinds 2 and 4 are on their way out. 4 is also on the doorway circuit, as 3 is.
fn failing(cell: Cell) -> bool {
  return cell.panel.w == 2.0 || cell.panel.w == 4.0;
}

// Keep the light and its ballast in step with level/flicker.ts.
fn radiance(index: vec2i, cell: Cell) -> vec3f {
  let panel = vec4f(recoloured(cell.panel.rgb, cell.circuit.w), cell.panel.w);
  if (!failing(cell)) { return panel.rgb; }
  let seed = pcg(pcg(bitcast<u32>(index.x)) + bitcast<u32>(index.y));
  let time = frame.cameraPos.w;
  let spell = u32(floor(time * 0.45 + f32(seed & 255u) / 256.0));
  let stutter = f32(pcg(seed + spell * 7919u)) / 4294967296.0 > 0.6;
  let wave = f32(pcg(seed ^ (u32(floor(time * 14.0)) * 104729u))) / 4294967296.0;
  return panel.rgb * select(0.9 + 0.1 * wave, 0.12 + 0.88 * wave * wave, stutter);
}

fn inOffice(p: vec3f) -> bool {
  return p.z > -2.0*CELL && p.z < CELL && p.x > -CELL && p.x < 2.0*CELL;
}

fn windowDirection() -> vec3f {
  return normalize(vec3f(-1,0.36,0.49));
}

fn windowLight(p: vec3f, footprint: f32) -> vec3f {
  let travel = p.x + CELL - 0.13;
  let pane = p.yz + vec2f(0.36, 0.49) * travel - vec2f(1.65, -0.5*CELL);
  let penumbra = 0.004 + 0.009 * travel + footprint;
  let bounds = 1.0 - smoothstep(vec2f(0.68,0.94)-penumbra,vec2f(0.68,0.94)+penumbra,abs(pane));
  let slat = abs(fract(pane.x / 0.08 + 0.5) - 0.5) * 0.08;
  let stripe = smoothstep(0.013-penumbra,0.013+penumbra,slat);
  return vec3f(1.08,0.65,0.26)*bounds.x*bounds.y*(0.21+stripe);
}

fn indirect(index: vec2i) -> vec4f {
  let cell = cellAt(index);
  let shift = (1.0 - frame.outage) * (recoloured(cell.circuit.rgb, 1.0) - cell.circuit.rgb);
  let powered = max(vec3f(0.0), cell.ambient.rgb - frame.outage * cell.circuit.rgb + shift);
  return vec4f(mix(cell.reserve.rgb, powered, frame.anteroom.y), cell.edges.w);
}

fn bounce(p: vec2f) -> vec4f {
  let g = p / CELL - 0.5;
  let c = vec2i(floor(g));
  let w = fract(g);
  let a = mix(indirect(c), indirect(c + vec2i(1,0)), w.x);
  let b = mix(indirect(c + vec2i(0,1)), indirect(c + vec2i(1,1)), w.x);
  let light = mix(a,b,w.y);
  let fill = mix(0.009, 0.012, frame.anteroom.y);
  return vec4f(light.rgb * vec3f(0.082,0.069,0.048) + fill, light.w);
}

// Bounce light thins where two surfaces meet, each standing in the other's view of the room,
// and the probes are too far apart to show it. The depths were measured by path tracing a plain
// room with one panel. Next to a wall a ceiling loses a quarter of its bounce light. A wall
// loses a sixth next to the floor, an eighth next to the ceiling and a tenth next to another
// wall, more if the walls are dark. A floor loses none: the wall beside it is as bright as the
// ceiling it hides. The loss fades out over the 0.6 m between a wall and the nearest probes.
const CORNER_REACH = 0.6;
// The measured depths are scaled up by this much, to read at a glance.
const CORNER_DEPTH = 1.5;

fn cornerLight(p: vec3f, n: vec3f, reflectance: f32) -> f32 {
  let grid = p.xz / CELL;
  let index = vec2i(floor(grid));
  let local = fract(grid);
  let home = cellAt(index);
  // The nearer grid line each way belongs to this cell or to the one before it.
  let low = local < vec2f(0.5);
  let owner = index - select(vec2i(0), vec2i(1), low);
  let walls = vec2f(cellAt(vec2i(owner.x, index.y)).edges.x, cellAt(vec2i(index.x, owner.y)).edges.y);
  let doorway = (walls == vec2f(2.0)) & (abs(local.yx - 0.5) * CELL < vec2f(0.5 * DOOR_WIDTH))
    & vec2<bool>(p.y < DOOR_HEIGHT);
  let solid = (walls > vec2f(0.0)) & !doorway;
  let roof = home.ambient.w;
  // Distances to the two walls, the ceiling and the floor.
  let gaps = vec4f(min(local, 1.0 - local) * CELL - 0.5 * WALL_THICKNESS,
    select(CORNER_REACH, roof - p.y, roof > 0.0), p.y - groundHeight(home, local));
  let near = 1.0 - clamp(gaps / CORNER_REACH, vec4f(0.0), vec4f(1.0));
  // A surface loses the most when it faces what it meets and nothing when it faces away.
  let toward = select(vec2f(1.0), vec2f(-1.0), low);
  let facing = clamp(1.0 + vec4f(n.xz * toward, n.y, -n.y), vec4f(0.0), vec4f(1.5));
  let wall = 0.24 * (1.0 - reflectance) * (1.0 - abs(n.y)) + 0.25 * max(-n.y, 0.0);
  let depth = vec4f(select(vec2f(0.0), vec2f(wall), solid), 0.12, 0.17);
  let kept = 1.0 - min(vec4f(0.9), CORNER_DEPTH * depth * facing * near * near);
  return kept.x * kept.y * kept.z * kept.w;
}

struct VertexIn {
  @location(0) position: vec3f,
  @location(1) normal: vec3f,
  @location(2) uv: vec2f,
};

struct VertexOut {
  @builtin(position) clip: vec4f,
  @location(0) worldPos: vec3f,
  @location(1) normal: vec3f,
  @location(2) uv: vec2f,
  @location(3) previousClip: vec4f,
};

// The draught comes and goes in patches. Each leaf rocks at its own rate
// and twists a little along its midrib. Every vertex gets the same quaternion.
fn leafTurn(vein: vec3f, across: vec3f, delay: f32, seed: vec4f, t: f32) -> vec4f {
  let air = 0.5 + 0.28 * sin(1.53*t - delay) + 0.22 * sin(0.87*t - 1.7*delay);
  let response = (0.09 + 0.91 * smoothstep(0.25,0.88,air)) * (0.55 + 0.45*seed.z);
  let rock = sin((3.7 + 2.2*seed.x)*t + 6.28*seed.y);
  let tremor = sin((8.2 + 4.1*seed.w)*t + 6.28*seed.x);
  let pitch = 0.027*rock + 0.011*tremor;
  let twist = 0.055*tremor + 0.022*rock;
  return normalize(vec4f((across*pitch + vein*twist) * (0.5*response), 1.0));
}

fn turnLeaf(v: vec3f, q: vec4f) -> vec3f {
  return v + 2.0 * cross(q.xyz, cross(q.xyz,v) + q.w*v);
}

@vertex
fn vs(in: VertexIn, @builtin(instance_index) instance: u32, @builtin(vertex_index) vertex: u32) -> VertexOut {
  let model = instances[instance].model;
  var position = in.position;
  var oldPosition = in.position;
  var normal = in.normal;
  if (material.hasHinges > 0.5) {
    let room = cellAt(vec2i(floor(model[3].xz / CELL)));
    let hinge = hinges[vertex];
    if ((room.finishes.x & (1u << 24u)) != 0u && hinge.vein != 0u) {
      let vein = normalize(unpack4x8snorm(hinge.vein).xyz);
      let across = normalize(vec3f(-vein.z,0.0,vein.x));
      let pivot = (model * vec4f(hinge.pivot,1.0)).xyz;
      let seed = unpack4x8unorm(pcg(hinge.vein ^ bitcast<u32>(pivot.x)));
      let delay = dot(pivot,vec3f(2.1,1.4,-1.6)) + seed.w;
      let now = leafTurn(vein,across,delay,seed,frame.cameraPos.w);
      let old = leafTurn(vein,across,delay,seed,frame.history.x);
      let local = in.position - hinge.pivot;
      position = hinge.pivot + turnLeaf(local,now);
      oldPosition = hinge.pivot + turnLeaf(local,old);
      normal = turnLeaf(normal,now);
    }
  }
  let world = model * vec4f(position,1.0);
  let previous = instances[instance].previousModel * vec4f(oldPosition,1.0);
  var out: VertexOut;
  out.clip = frame.viewProj * world;
  // The upper run is in another space. Never silhouette it against an open roof.
  if (material.detail.x == 12.0 && position.y >= SHAFT_BOTTOM && frame.cameraPos.y < SHAFT_BOTTOM) {
    out.clip = vec4f(0,0,-1,1);
  }
  out.previousClip = frame.previousViewProj * previous;
  out.worldPos = world.xyz;
  // Divide by the scale of each axis twice: once to undo it, once for the stretch.
  let scales = vec3f(dot(model[0].xyz,model[0].xyz), dot(model[1].xyz,model[1].xyz), dot(model[2].xyz,model[2].xyz));
  out.normal = (model * vec4f(normal * scales.x / scales, 0.0)).xyz;
  out.uv = in.uv;
  return out;
}

struct SceneOutput {
  @location(0) colorDepth: vec4f,
  @location(1) velocity: vec2f,
};

// Interpolate homogeneous coordinates before dividing. This also handles long walls
// seen at a grazing angle and rotating models whose corners move at different speeds.
// The result is a fraction of the screen moved since the last frame, with y down.
// Both ends leave out the jitter, so a still surface reports exactly zero.
fn motionVector(pixel: vec2f, old: vec4f) -> vec2f {
  let previousUv = old.xy / max(old.w, 0.001) * vec2f(0.5, -0.5) + 0.5;
  let uv = (pixel + frame.jitter.xy) / frame.history.zw;
  return select(vec2f(0.0), uv - previousUv, old.w > 0.0);
}

fn sceneOutput(in: VertexOut, color: vec3f) -> SceneOutput {
  return SceneOutput(vec4f(color, 1.0 / in.clip.w), motionVector(in.clip.xy, in.previousClip));
}

// Tangent frame from screen derivatives, so meshes need no tangents
fn perturbNormal(n: vec3f, p: vec3f, uv: vec2f, tangentNormal: vec3f) -> vec3f {
  let dp1 = dpdx(p);
  let dp2 = dpdy(p);
  let duv1 = dpdx(uv);
  let duv2 = dpdy(uv);
  let dp2perp = cross(dp2, n);
  let dp1perp = cross(n, dp1);
  let t = dp2perp * duv1.x + dp1perp * duv2.x;
  let b = dp2perp * duv1.y + dp1perp * duv2.y;
  let scale = inverseSqrt(max(max(dot(t, t), dot(b, b)), 1e-12));
  // WebGPU screen Y points down. Both cotangents above carry the negative screen determinant.
  return normalize(-t * (scale * tangentNormal.x) - b * (scale * tangentNormal.y) + n * tangentNormal.z);
}

// Look through the glass into another floor of the building. Intersect the
// sightline with the repeating grid instead of streaming an inaccessible maze.
fn endlessOffice(p: vec3f) -> vec3f {
  let ray = normalize(p - frame.cameraPos.xyz);
  let ceiling = ray.y > 0.0;
  let height = select(0.0, 3.3, ceiling);
  let distance = min(90.0, abs(height - p.y) / max(abs(ray.y), 0.001));
  let tile = p.xz + ray.xz * distance;
  let pitch = 2.0 * CELL;
  let grid = abs(fract(tile / pitch) - 0.5) * pitch;
  let light = 1.0 - smoothstep(0.45, 0.57, max(grid.x, grid.y));
  let spread = exp(-0.72 * dot(grid, grid));
  let paper = vec3f(0.29, 0.215, 0.127);
  let dusk = smoothstep(0.46,0.96,frame.params.z);
  let tint = mix(vec3f(1.0,0.8,0.49),vec3f(0.6,0.7,1.0),dusk);
  let mist = mix(vec3f(0.029,0.022,0.016),vec3f(0.055,0.032,0.089),dusk);
  var lightPool = (0.08 + 0.19 * spread) * paper;
  if (ceiling) {
    let seam = min(abs(fract(tile.x / 0.6)-0.5),abs(fract(tile.y / 0.6)-0.5));
    lightPool = tint * (0.043 + 0.092 * spread + 2.1 * light - 0.017 * step(seam,0.034));
  }
  var color = mix(mist,lightPool,exp(-0.066*distance));
  // Occlude the floor and its reflected pools of light with rows of columns.
  let stride = pitch / max(-ray.z,0.001);
  for (var i = 8; i >= 0; i--) {
    let t = (f32(i)+0.5) * stride;
    if (t >= distance) { continue; }
    let x = abs(fract((p.x + ray.x*t)/pitch + 0.5)-0.5)*pitch;
    let column = 1.0-smoothstep(0.16,0.19+0.002*t,x);
    let occluder = mix(mist,paper * (0.09 + 0.37*x),exp(-0.072*t));
    color = mix(color,occluder,column);
  }
  return color;
}

// What the floor lamps add to a surface: the light, then how bright it is.
fn floorLamps(p: vec3f, n: vec3f) -> vec4f {
  var light = vec3f(0);
  var hidden = vec3f(0);
  if (material.detail.x >= 10.0) { return vec4f(0); }
  for (var i = 0; i < LAMPS; i++) {
    let lamp = frame.lamps[i];
    if (lamp.w <= 0.0) { break; }
    let axis = frame.lampAxes[i];
    let e = lampLight(p, n, lamp.xyz, axis.xyz, frame.lampGlows[i].rgb) * lamp.w;
    if (e.r <= 0.0005) { continue; }
    let walls = wallsBetween(p, lamp.xyz, false, LAMP_WIDTH);
    if (walls <= 0.0) { continue; }
    light += e * walls;
    if (i < SHADOWED_LAMPS && axis.w > 0.0) {
      let facing = dot(n, normalize(lamp.xyz - p));
      hidden += e * (walls * axis.w * (1.0 - lampVisibility(i, p, n, lamp.xyz, facing)));
    }
  }
  return vec4f(light - hidden, luminance(light));
}

// What the doorway lamp adds to a surface
struct DoorwayLamp {
  diffuse: vec3f,  // the light that gets past the walls
  open: f32,       // how bright it would be with no wall in the way
  unblocked: f32,  // how bright it is past the walls
};

// Ceiling panels shine down, so little of their light gets far past a doorway. What lights
// a dark room beside a lit one is the lit room itself, seen through the opening. During the
// cut the office doorway is a soft lamp the size of the door. It starts clear of the frame,
// where a surface lies in the plane of the opening.
fn doorwayLamp(p: vec3f, n: vec3f, geometric: vec3f, depth: f32) -> DoorwayLamp {
  var lamp = DoorwayLamp(vec3f(0.0), 0.0, 0.0);
  let within = smoothstep(2.0 * WALL_THICKNESS, 4.0 * WALL_THICKNESS, depth)
    * (1.0 - smoothstep(0.6 * GLOW_REACH, GLOW_REACH, depth));
  let glow = frame.spill * (1.0 - min(1.0, frame.anteroom.x)) * within;
  // On the rim of a surface seen edge on, a pixel's normal is taken from beyond the surface
  // and can be anything at all. The panels shrug that off; a light this close cannot.
  if (glow > 0.0 && dot(geometric, geometric) < 2.0 && dot(n, n) < 2.0) {
    let centre = vec3f(0.5 * CELL, 0.5 * DOOR_HEIGHT, -2.0 * CELL);
    let door = RectLight(vec4f(centre, 1), vec4f(0.5 * DOOR_WIDTH, 0, 0, 0),
      vec4f(0, 0.5 * DOOR_HEIGHT, 0, 0), vec4f(0, 0, -1, 0), vec4f(0));
    let ff = rectDiffuse(n, rectFormFactor(p, door));
    if (ff > 0.0 && ff <= 1.0) {
      let incident = SPILL_GLOW * glow * bounce(centre.xz + vec2f(0.0, 0.5 * CELL)).rgb;
      lamp.open = luminance(incident) * ff;
      // A partition inside the room shades it as it would a panel.
      let strength = transmission(p, centre + vec3f(0.0, 0.0, 0.05), false);
      if (strength > 0.0) {
        lamp.unblocked = luminance(incident) * strength * ff;
        lamp.diffuse = incident * strength * ff;
      }
    }
  }
  return lamp;
}

@fragment
fn fs(in: VertexOut, @builtin(front_facing) front: bool) -> SceneOutput {
  // Jitter changes the turn each frame, for the upscaler to average. Without it the grain is still.
  turnTaps(in.clip.xy + frame.jitter.xy * 97.0);

  // Different rolls jump in UV space. Use the original UV gradients for filtering.
  // A frame drawn below the display size keeps the detail of the size it is shown at.
  let dx = dpdx(in.uv) * frame.jitter.z;
  let dy = dpdy(in.uv) * frame.jitter.z;
  let metres = in.uv * material.detail.z;
  if (material.detail.x == 12.0) {
    return sceneOutput(in, shaftLight(in.worldPos, in.normal, metres));
  }
  let paper = material.detail.x == 1.0;
  var batch = 0.0;
  var roll = vec2f(0.0);
  if (paper) {
    // The mirrored halves of a fold differ by a multiple of 40 cells.
    // Repeating every eight planes keeps their weathering in register.
    // A roll follows its wall onto the rounded edge. Keep the plane
    // fixed until the mitre where the other wall's UVs begin.
    let side = select(vec3f(0,0,1),vec3f(1,0,0),abs(in.normal.x) > abs(in.normal.z));
    let axis = select(side,vec3f(0,1,0),abs(in.normal.y) > 0.5);
    let plane = round(dot(in.worldPos / CELL - 0.5, axis * sign(in.normal)));
    batch = plane - 8.0 * floor(plane / 8.0);
    roll = paperOffset(metres, batch);
  }
  let uv = in.uv + roll;
  let colorSample = textureSampleGrad(colorTexture, surfaceSampler, uv, dx, dy);
  // Leaves are cards with the leaf painted on
  if (material.detail.w > 0.5 && colorSample.a * material.tint.a < 0.4) {
    discard;
  }
  let normalSample = textureSampleGrad(normalTexture, surfaceSampler, uv, dx, dy).xyz * 2.0 - 1.0;
  let roughSample = textureSampleGrad(roughTexture, surfaceSampler, uv, dx, dy);
  let aoSample = textureSampleGrad(aoTexture, surfaceSampler, uv, dx, dy);

  if (material.detail.x >= 13.0) {
    return sceneOutput(in, homeSurface(in.worldPos, in.normal, colorSample.rgb*material.tint.rgb, material.detail.x));
  }
  let colorMap = mix(material.average.rgb, colorSample.rgb, material.detail.y);
  let roughMap = clamp(dot(roughSample, material.roughMask) * material.params.x, 0.045, 1.0);
  var finish = SurfaceFinish(colorMap, 1.0, roughMap);
  var wear = 0.0;
  if (material.detail.x >= 1.0 && material.detail.x <= 3.0) {
    wear = surfaceWear(in.worldPos.xz + 0.01 * in.normal.xz);
  }
  if (paper) {
    finish = paperFinish(metres, in.worldPos.y, batch, roll, wear, colorMap, roughMap);
  } else if (material.detail.x == 2.0) {
    finish = carpetFinish(metres, in.worldPos.xz, wear, colorMap, roughMap);
  } else if (material.detail.x == 3.0) {
    finish.color *= ceilingWear(metres * vec2f(1,-1), wear);
  }
  // Keep the waterline visible as the higher strips of paper dissolve.
  let structure = material.detail.x == 0.0;
  let dissolved = lostDetail(in.worldPos) * select(1.0, 0.64, structure);
  let loss = dissolved * mix(0.22, 1.0, smoothstep(0.0, 0.3 + 1.2 * wear, in.worldPos.y));
  let base = mix(finish.color * material.tint.rgb, vec3f(0.59,0.535,0.45), loss);
  let normalScale = material.params.z * finish.relief * (1.0 - loss);
  let rough = mix(finish.roughness, 0.92, loss);

  var geometric = normalize(in.normal);
  if (!front) {
    geometric = -geometric;
  }
  // The maps are OpenGL style, and v runs down the image here, so green flips
  let n = perturbNormal(
    geometric,
    in.worldPos,
    in.uv,
    vec3f(normalSample.x * normalScale, -normalSample.y * normalScale, normalSample.z)
  );

  // The office stays lit during the cut, and its light pours through the doorway onto whatever
  // faces it. The wall test gives that light its shape. Here it only fades with depth, so the
  // far end of the room stays black.
  let depth = -2.0 * CELL - in.worldPos.z;
  let officeSide = 1.0 - smoothstep(-WALL_THICKNESS, WALL_THICKNESS, depth);
  let roomPower = mix(frame.anteroom.x, 1.0, officeSide);
  let spill = 1.0 - smoothstep(0.5 * WALL_THICKNESS, SPILL_REACH, depth);
  let spillPower = mix(frame.spill, 1.0, officeSide);
  let officePower = mix(min(frame.anteroom.x, frame.anteroom.y), spillPower, spill * spill);
  let lightScale = frame.params.x;
  let distance = length(frame.cameraPos.xyz - in.worldPos);
  let haze = rangeFade(distance);
  if (material.detail.x == 9.0) {
    let gallery = endlessOffice(in.worldPos) * mix(0.04, 1.0, frame.anteroom.y);
    return sceneOutput(in, mix(HALL_FOG,gallery,haze) * lightScale * roomPower);
  }
  if (material.emissive.w > 0.5) {
    let index = vec2i(floor(in.worldPos.xz / CELL));
    let cell = cellAt(index);
    let glow = diffuser(in.uv, radiance(index, cell), failing(cell)) * panelPower(cell, roomPower, officePower);
    return sceneOutput(in, mix(HALL_FOG * roomPower, glow, haze) * lightScale);
  }

  // Broaden the specular lobe where a pixel spans several surface directions.
  let nx = dpdx(n);
  let ny = dpdy(n);
  let variance = min(0.09, 0.16 * (dot(nx, nx) + dot(ny, ny)));
  let roughness = min(1.0, sqrt(sqrt(rough * rough * rough * rough + variance)));
  let metallic = clamp(dot(roughSample, material.metalMask) + material.params.y, 0.0, 1.0) * (1.0-loss);
  let ao = mix(1.0, dot(aoSample, material.aoMask), material.params.w * (1.0-loss));

  let albedo = base * (1.0 - metallic);
  let f0 = mix(vec3f(0.04), base, metallic);
  let v = normalize(frame.cameraPos.xyz - in.worldPos);
  let nov = clamp(dot(n, v), 1e-3, 1.0);
  let p = in.worldPos + geometric * 0.005;
  // Work this out here, not further down where its light is added. Down there the shader
  // compiler of an A17 Pro iPhone on iOS 27.2 goes wrong: during the cut, patches of the
  // office walls go missing and the dark room shows through them.
  var lamp = DoorwayLamp(vec3f(0.0), 0.0, 0.0);
  if (!SURFACE_CACHE) { lamp = doorwayLamp(p, n, geometric, depth); }
  let standing = floorLamps(p, n);
  var doorLight = vec2f(0);
  var picture = vec3f(0);
  let inside = inTelevisionRoom(p);
  if (frame.tv.w > 0.0) {
    doorLight = televisionDoor(p,n);
    if (inside) {
      picture = televisionLight(in.worldPos,geometric,n,v,albedo,ao,roughness,f0,distance);
      if (SURFACE_CACHE) { picture += albedo * ao * diffuseBounce(p,geometric,vec3f(0)); }
      if (doorLight.y <= 0.0) { return sceneOutput(in, picture * lightScale * haze); }
    }
  }
  let sky = atmosphere();
  let indirectLight = bounce(p.xz);
  let exposure = indirectLight.a;
  let corner = cornerLight(p, geometric, luminance(material.average * material.tint.rgb));
  let distant = indirectLight.rgb * (1.0 - 0.13 * n.y);
  let skyFill = exposure * sky.fill * (0.63 + 0.37 * n.y);
  var ambient = roomPower * corner * (diffuseBounce(p, geometric, distant) + skyFill)
    + frame.tvLight.rgb * (4.1 * doorLight.x);
  if (SURFACE_CACHE) {
    // Each lamp's share already carries its own switch, and the sky and the television are
    // among them. Only the grid past the probes' reach still follows the room's power.
    ambient = corner * diffuseBounce(p, geometric, roomPower * (distant + skyFill));
  }
  var diffuse = vec3f(0.0);
  var specular = vec3f(0.0);
  var open = 0.0;
  // The direct light that gets past the walls, before any object is in its way.
  var unblocked = 0.0;
  if (exposure > 0.0) {
    let top = p + sky.sun * (max(0.0,WALL_HEIGHT + 0.5 - p.y) / sky.sun.y);
    // Thin leaves transmit a portion of the sunlight on their back face.
    let facing = dot(n,sky.sun);
    let through = select(0.0, 0.34 * max(-facing,0.0), material.detail.w > 0.5);
    let sun = sky.key * (max(facing,0.0) + through) * min(1.0, 12.0 * exposure);
    open += luminance(sun);
    let skyVisible = transmission(p,top,true);
    if (skyVisible > 0.0) {
      unblocked += luminance(sun) * skyVisible;
      diffuse += sun * skyVisible * propVisibility(p, geometric, frame.lights[0]);
    }
  }
  // Oblique light through the slats of the west window in the office.
  if (inOffice(p)) {
    let sun = windowLight(p,0.0) * max(0.0,dot(n,windowDirection()));
    if (sun.r > 0.0) {
      unblocked += luminance(sun);
      diffuse += sun * propVisibility(p,geometric,frame.lights[1]);
    }
  }
  let nearest = vec2i(round((p.xz / CELL - 0.5) * 0.5)) * 2;
  let centre = vec2i(floor((frame.cameraPos.xz / CELL - 0.5) * 0.5 + 0.5));
  // The shadow view weighs what a hidden panel would have given. The lists keep those
  // panels while it is on.
  let shadowView = frame.params.y > 1.5 && frame.params.y < 2.5;
  // The panels that can reach this cell, and for each the walls that can stand in its way,
  // were listed when the chunk loaded.
  let home = vec2i(floor(p.xz / CELL));
  let slot = home & vec2i(GRID_SIZE - 1);
  let listed = lightLists[slot.y * GRID_SIZE + slot.x];
  var cursor = listed >> 5u;
  for (var i = 0u; i < (listed & 31u); i++) {
    let head = lightLists[cursor];
    let walls = cursor + 1u;
    cursor = walls + ((head >> 8u) & 31u);
    let index = home + vec2i(i32(head & 15u), i32((head >> 4u) & 15u)) - 8;
    // A pixel takes the three sockets nearest it each way. The far half of a cell
    // between two of them has a fourth on its list.
    if (any(abs(index - nearest) > vec2i(2))) { continue; }
    let cell = cellAt(index);
    if (cell.panel.w < 0.5) { continue; }
    let xz = (vec2f(index) + 0.5) * CELL;
    let q = vec3f(xz.x, cell.ambient.w - 0.008, xz.y);
    let d = length(p - q);
    let reach = max(7.2, q.y+3.2);
    if (q.y <= p.y || d >= reach) { continue; }
    // A panel behind a wall adds nothing. Find that out before integrating over the panel.
    var strength = listedLight(p, q, home, walls, cursor);
    if (strength <= 0.0 && !shadowView) { continue; }
    let light = RectLight(vec4f(q,1), vec4f(PANEL_HALF_SIZE,0,0,0), vec4f(0,0,PANEL_HALF_SIZE,0),
      vec4f(0,-1,0,0),cell.panel);
    let ff = rectDiffuse(n,rectFormFactor(p, light));
    if (ff <= 0.0) { continue; }
    let incident = radiance(index, cell) * panelPower(cell, roomPower, officePower) * (1.0 - smoothstep(reach-1.7,reach,d));
    open += luminance(incident) * ff;
    if (strength <= 0.0) { continue; }
    unblocked += luminance(incident) * strength * ff;
    let tile = index / 2 - centre;
    if (all(abs(tile) <= vec2i(2))) {
      let shadow = frame.lights[2 + (tile.y + 2) * 5 + tile.x + 2];
      let offset = abs(q.xz-frame.cameraPos.xz);
      let fade = smoothstep(4.0*CELL,5.0*CELL,max(offset.x,offset.y));
      strength *= mix(propVisibility(p,geometric,shadow),1.0,fade);
    }
    let visible = incident * strength;
    diffuse += visible * ff;
    specular += visible * rectSpecular(p,n,v,roughness,f0,light,ff);
  }
  open += standing.w;
  unblocked += standing.w;
  diffuse += standing.rgb;
  open += lamp.open;
  unblocked += lamp.unblocked;
  diffuse += lamp.diffuse;
  let visibility = luminance(diffuse) / max(open, 1e-4);
  let specularOcclusion = clamp(pow(nov + ao, exp2(-16.0 * roughness - 1.0)) - 1.0 + ao, 0.0, 1.0);
  // Bounced light arrives from much the same directions as the lamps that made it, so
  // where an object blocks them it shelters part of that too. The share fades out
  // where direct light is too weak to say which way the room is lit.
  let weak = 0.5 * luminance(ambient);
  // A room with its power cut has no light of either kind, and nothing to divide by.
  let lit = max(unblocked + weak, 1e-6);
  let sheltered = ambient * mix(1.0, (luminance(diffuse) + weak) / lit, PROP_SHELTER);
  var color = albedo * (diffuse + sheltered * ao);
  color += specular;
  color += sheltered * envBrdfApprox(f0, roughness, nov) * specularOcclusion;
  color += material.emissive.rgb * roomPower;
  if (material.detail.x == 10.0) {
    // The bulb shows through the linen, low on the shade, and the weave stands out against it.
    let rise = (1.0 - in.uv.y - 0.25) / 0.45;
    let weave = colorSample.rgb / max(luminance(material.average), 0.05);
    color = weave * material.tint.rgb * (0.1 + 0.75 * exp(-rise * rise)) * (0.72 + 0.28 * abs(dot(n, v)));
  } else if (material.detail.x == 11.0) {
    color += LAMP_COLOR * 14.0;
  }
  color = overlap(color, in.worldPos, -v, dissolved * select(1.0, 0.28, structure));

  let debug = frame.params.y;
  if (debug > 0.5 && debug < 1.5) {
    color = sheltered;
  } else if (debug > 1.5 && debug < 2.5) {
    color = vec3f(visibility);
  } else if (debug > 2.5 && debug < 3.5) {
    color = n * 0.5 + 0.5;
  } else if (debug > 3.5) {
    color = base;
  }

  // The post pass reads linear view depth from the unused alpha channel.
  let mist = select(HALL_FOG, vec3f(0), debug > 0.5);
  color = mix(mist * roomPower, color, haze);
  if (inside) { color = mix(picture * haze,color,doorLight.y); }
  if (frame.home.z>0.0 && frame.home.w<0.0) { color += blueSpill(in.worldPos); }
  if (frame.home.w>=0.0) {
    // Light returning from the landing onto the outside face of the office wall.
    let local = homeVector(in.worldPos-vec3f(frame.homePose.x,0.0,frame.homePose.y));
    let d = local.xz-frame.homeDoors.zw;
    if (d.x>0.0 && d.x<0.16) {
      let edge = max(abs(d.y)-DOOR_WIDTH*0.5, max(0.0,local.y-DOOR_HEIGHT));
      color += vec3f(0.64,0.33,0.085) * (0.3+0.7*base) * (0.19+0.84*exp(-3.5*edge));
    }
  }
  return sceneOutput(in, color * lightScale);
}
