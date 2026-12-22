// Bounced light, solved on the surfaces of the floor plan. Each face of each cell holds four
// patches, found from a position and a normal with no search. A patch keeps the light it sends
// back into the room. Its rays read other patches, so every update carries light one bounce
// further. Light adds up, so each switch keeps its own share and a power cut is only a change
// of weights. The probes read the patches the same way, for pixels, objects and air alike.
override SURFACE_CACHE: bool = false;

// Cells across the window that follows the camera. A power of two, so it wraps with a mask.
const CACHE_CELLS = 32;
const PATCHES = 24;
const PROBES = vec3i(32, 32, 9);

struct Shares {
  office: vec4f,  // rgb of the lamps that never go out, then the television's response
  mains: vec4f,   // rgb, then what is left of the mains lamps on reserve power
  circuit: vec4f, // rgb of the room's own circuit, then the stamp of the cell it was solved for
  day: vec4f,     // rgb of the sky, the sun and the window, then how many updates it has had
  lamps: vec4f,   // rgb of the floor lamps, then their own count: a lamp can move
};

struct ProbeShares {
  light: Shares,
  // The luminance-weighted direction each share arrives from.
  office: vec4f,
  mains: vec4f,
  circuit: vec4f,
  day: vec4f,
  lamps: vec4f,
};

const TRACKED_LAMPS = 16;

struct CacheFrame {
  origin: vec2i, // of the window, in cells
  tick: u32,
  phase: u32,    // which of every `stride` patches and probes is updated
  stride: u32,
  rays: u32,
  probeRays: u32,
  gain: f32,     // how much of the bounced light the place gives back
  near: vec2i,   // corner of the square around a moving lamp, in cells
  nearCells: i32, // its width, or zero when this is everything's ordinary turn
  lampCount: i32,
  solvedCells: i32, // the width of that square, which the ordinary turn leaves alone
  lamps: array<vec4f, TRACKED_LAMPS>,
  lampAxes: array<vec4f, TRACKED_LAMPS>,
  lampGlows: array<vec4f, TRACKED_LAMPS>,
};

@group(0) @binding(14) var<uniform> cacheFrame: CacheFrame;
@group(0) @binding(15) var<storage, read_write> patches: array<Shares>;
@group(0) @binding(16) var<storage, read_write> probes: array<ProbeShares>;

fn noShares() -> Shares { return Shares(vec4f(0), vec4f(0), vec4f(0), vec4f(0), vec4f(0)); }

fn addShares(a: Shares, b: Shares, tint: vec3f) -> Shares {
  let t = vec4f(tint, luminance(tint));
  return Shares(a.office + b.office * t, a.mains + b.mains * t,
    a.circuit + vec4f(b.circuit.rgb * tint, 0.0), a.day + vec4f(b.day.rgb * tint, 0.0),
    a.lamps + vec4f(b.lamps.rgb * tint, 0.0));
}

var<private> dice: u32;
fn roll() -> f32 {
  dice = pcg(dice);
  return f32(dice >> 8u) / 16777216.0;
}

// What a cell is made of. A patch solved for another cell, or for this one before its room
// was swapped, starts again.
fn stampOf(index: vec2i, cell: Cell) -> f32 {
  let shape = bitcast<vec4u>(vec4f(cell.edges.xyz, cell.ambient.w));
  var h = pcg(bitcast<u32>(index.x) ^ pcg(bitcast<u32>(index.y)));
  h = pcg(h ^ shape.x ^ pcg(shape.y) ^ pcg(shape.w + 7u));
  h = pcg(h ^ cell.finishes.x ^ pcg(cell.finishes.y) ^ pcg(cell.finishes.z + 3u));
  h = pcg(h ^ bitcast<u32>(cell.panel.w) ^ bitcast<u32>(cell.grade.z));
  return f32(h >> 9u) + 1.0;
}

fn patchIndex(index: vec2i, face: i32, sub: i32) -> i32 {
  let local = index & vec2i(CACHE_CELLS - 1);
  return (local.y * CACHE_CELLS + local.x) * PATCHES + face * 4 + sub;
}

struct PatchPoint {
  p: vec3f,
  normal: vec3f,
  albedo: vec3f,
  valid: bool,
};

// A point on one of the patches. Faces are the floor, the ceiling, then the walls that face
// +x, -x, +z and -z into the cell.
fn patchPoint(index: vec2i, cell: Cell, face: i32, sub: i32, jitter: vec2f) -> PatchPoint {
  let uv = (vec2f(f32(sub & 1), f32(sub >> 1)) + jitter) * 0.5;
  let base = vec2f(index) * CELL;
  let roof = cell.ambient.w;
  if (roof <= 0.0) { return PatchPoint(vec3f(0), vec3f(0,1,0), vec3f(0), false); }
  if (face == 0) {
    return PatchPoint(vec3f(base.x + uv.x*CELL, groundHeight(cell,uv), base.y + uv.y*CELL), vec3f(0,1,0),
      unpack4x8unorm(cell.finishes.x).rgb, (cell.finishes.x & 0xffffffu) != 0u);
  }
  if (face == 1) {
    return PatchPoint(vec3f(base.x + uv.x*CELL, roof, base.y + uv.y*CELL), vec3f(0,-1,0),
      unpack4x8unorm(cell.finishes.z).rgb, cell.panel.w >= 0.0);
  }
  let alongX = face < 4;
  let far = (face & 1) == 1;
  let axis = select(vec2i(0,1), vec2i(1,0), alongX);
  let beyond = cellAt(index + select(-axis, axis, far));
  var owner = cell;
  if (!far) { owner = beyond; }
  let edge = select(owner.edges.y, owner.edges.x, alongX);
  let inset = select(0.5 * WALL_THICKNESS, CELL - 0.5 * WALL_THICKNESS, far);
  // Where a ceiling steps down there is a face above the opening.
  let stands = edge > 0.0 || beyond.ambient.w < roof;
  // With no wall, a column can still stand on the corner at this patch's end.
  let ownerIndex = select(index + select(-axis, vec2i(0), far), index, far);
  let tangent = vec2i(1) - axis;
  let post = select(cellAt(ownerIndex - tangent).edges.z, owner.edges.z, (sub & 1) == 1);
  var along = uv.x * CELL;
  if (!stands) { along = select(jitter.x * post, CELL - jitter.x * post, (sub & 1) == 1); }
  let xz = base + select(vec2f(along, inset), vec2f(inset, along), alongX);
  let low = groundHeight(cell, (xz - base) / CELL);
  let normal = vec3f(vec2f(axis) * select(1.0, -1.0, far), 0.0).xzy;
  return PatchPoint(vec3f(xz.x, mix(low, roof, uv.y), xz.y), normal,
    unpack4x8unorm(owner.finishes.y).rgb, stands || post > 0.0);
}

fn hitPatch(hit: SurfaceHit) -> i32 {
  let index = vec2i(floor((hit.p.xz + hit.normal.xz * 0.3) / CELL));
  let rel = index - cacheFrame.origin;
  if (any(rel < vec2i(0)) || any(rel >= vec2i(CACHE_CELLS))) { return -1; }
  let local = fract(hit.p.xz / CELL);
  if (abs(hit.normal.y) > 0.5) {
    let half = vec2i(local * 2.0);
    return patchIndex(index, select(1, 0, hit.normal.y > 0.0), half.y * 2 + half.x);
  }
  let alongX = abs(hit.normal.x) > 0.5;
  let face = select(select(5, 4, hit.normal.z > 0.0), select(3, 2, hit.normal.x > 0.0), alongX);
  let along = i32(select(local.x, local.y, alongX) * 2.0);
  let upper = i32(hit.p.y > 0.5 * cellAt(index).ambient.w);
  return patchIndex(index, face, upper * 2 + along);
}

// The light that comes back along a ray from whatever it meets.
fn incoming(origin: vec3f, ray: vec3f) -> Shares {
  let hit = firstSurface(origin, ray);
  var light = noShares();
  if (all(hit.normal == vec3f(0))) {
    light.day = vec4f(hit.albedo, 0.0);
    return light;
  }
  let at = hitPatch(hit);
  if (at < 0) { return light; }
  return patches[at];
}

// Floor lamps run off a supply of their own.
fn floorLampShare(p: vec3f, n: vec3f) -> vec4f {
  var light = vec3f(0);
  for (var i = 0; i < cacheFrame.lampCount; i++) {
    let q = cacheFrame.lamps[i].xyz;
    let e = lampLight(p, n, q, cacheFrame.lampAxes[i].xyz, cacheFrame.lampGlows[i].rgb);
    if (e.r > 0.0005) { light += e * wallsBetween(p,q,false,LAMP_WIDTH); }
  }
  return vec4f(light, 0.0);
}

// What the lamps put on a surface, for each switch. Radiance here is irradiance over pi.
fn lampShares(p: vec3f, n: vec3f) -> Shares {
  var light = noShares();
  if (n.y > -0.5) {
    let base = vec2i(floor((p.xz/CELL - 0.5)*0.5))*2;
    for (var i = 0; i < 4; i++) {
      let index = base + vec2i(i%2,i/2)*2;
      let cell = cellAt(index);
      if (cell.panel.w < 0.5) { continue; }
      let center = (vec2f(index)+0.5)*CELL;
      let q = vec3f(center.x,cell.ambient.w-0.008,center.y);
      if (q.y <= p.y || distance(p,q) > 10.0) { continue; }
      let lamp = RectLight(vec4f(q,1), vec4f(PANEL_HALF_SIZE,0,0,0), vec4f(0,0,PANEL_HALF_SIZE,0),
        vec4f(0,-1,0,0),vec4f(0));
      let form = rectDiffuse(n, rectFormFactor(p, lamp));
      if (form <= 0.0) { continue; }
      let e = cell.panel.rgb * (form * transmission(p,q,false) * select(1.0,0.45,failing(cell)));
      if ((cell.finishes.y & (1u << 24u)) != 0u) { light.circuit += vec4f(e, 0.0); }
      else if (cell.reserve.w == 1.0) { light.office += vec4f(e, 0.0); }
      else { light.mains += vec4f(e * (1.0 - cell.reserve.w), luminance(e) * cell.reserve.w); }
    }
  }
  light.lamps = floorLampShare(p, n);
  if (inTelevisionRoom(p)) {
    let size = vec2f(0.153,0.113) * frame.tv.w;
    let tube = RectLight(vec4f(frame.tv.xyz,1),vec4f(size.x,0,0,0),vec4f(0,size.y,0,0),
                         vec4f(0,0,1,0),vec4f(0));
    light.office.w += 7.0 * rectDiffuse(n, rectFormFactor(p, tube));
  }
  if (inOffice(p)) {
    light.day += vec4f(windowLight(p,0.055) * max(0.0,dot(n,windowDirection())), 0.0);
  }
  if (cellAt(vec2i(floor(p.xz/CELL))).edges.w > 0.0) {
    let sky = atmosphere();
    let facing = dot(n, sky.sun);
    if (facing > 0.0) {
      let top = p + sky.sun * (max(0.0,WALL_HEIGHT + 0.5 - p.y) / sky.sun.y);
      light.day += vec4f(sky.key * (facing * transmission(p,top,true)), 0.0);
    }
  }
  return light;
}

// Around a moving lamp every patch and probe is solved on every frame, for the lamps alone.
// The same rays each time: with new ones the light would flicker, and there is no time to
// average that away. What fixed rays miss stays missed until the lamp rests.
const NEAR_SHARE = 0.35;
// The updates that a solve with fixed rays stands for once the ordinary ones take over.
const NEAR_COUNT = 24.0;
const NEAR_RAYS = 8;
const NEAR_PROBE_RAYS = 24;

fn inNearSquare(index: vec2i) -> bool {
  let rel = index - cacheFrame.near;
  return all(rel >= vec2i(0)) && all(rel < vec2i(cacheFrame.solvedCells));
}

fn lampRay(origin: vec3f, ray: vec3f) -> vec3f {
  let hit = firstSurface(origin, ray);
  if (all(hit.normal == vec3f(0))) { return vec3f(0); }
  let at = hitPatch(hit);
  if (at < 0) { return vec3f(0); }
  return patches[at].lamps.rgb;
}

fn blend(old: vec4f, now: vec4f, share: f32) -> vec4f { return mix(old, now, share); }

@compute @workgroup_size(64)
fn relight(@builtin(global_invocation_id) id: vec3u) {
  var slot = i32(id.x * cacheFrame.stride + cacheFrame.phase);
  if (cacheFrame.nearCells > 0) {
    let step = i32(id.x) / PATCHES;
    let near = cacheFrame.near + vec2i(step % cacheFrame.nearCells, step / cacheFrame.nearCells);
    let rel = near - cacheFrame.origin;
    if (any(rel < vec2i(0)) || any(rel >= vec2i(CACHE_CELLS))) { return; }
    slot = patchIndex(near, 0, 0) + i32(id.x) % PATCHES;
  }
  if (slot >= CACHE_CELLS * CACHE_CELLS * PATCHES) { return; }
  let place = slot / PATCHES;
  let local = vec2i(place % CACHE_CELLS, place / CACHE_CELLS);
  let index = cacheFrame.origin + ((local - cacheFrame.origin) & vec2i(CACHE_CELLS - 1));
  let cell = cellAt(index);
  let face = (slot % PATCHES) / 4;
  let sub = slot % 4;
  let close = cacheFrame.nearCells > 0;
  dice = pcg(u32(slot) ^ pcg(select(cacheFrame.tick, 0u, close)));
  let stamp = stampOf(index, cell);
  var old = patches[slot];
  if (old.circuit.w != stamp) { old = noShares(); }
  let at = patchPoint(index, cell, face, sub, vec2f(roll(), roll()));
  if (!at.valid) {
    var none = noShares();
    none.circuit.w = stamp;
    patches[slot] = none;
    return;
  }
  let p = at.p + at.normal * 0.03;
  let side = normalize(select(vec3f(1,0,0), vec3f(0,1,0), abs(at.normal.x) > 0.5));
  let u = cross(at.normal, side);
  let v = cross(at.normal, u);
  if (close) {
    // The edge of the beam crosses a patch smoothly when several points of it are looked at.
    // A lamp on the floor lights a spot far smaller than a patch, so beside one it takes more.
    let middle = patchPoint(index, cell, face, sub, vec2f(0.5));
    var nearest = 100.0;
    for (var i = 0; i < cacheFrame.lampCount; i++) {
      nearest = min(nearest, distance(cacheFrame.lamps[i].xyz, middle.p));
    }
    let across = select(2, 8, nearest < 2.0);
    let part = 1.0 / f32(across);
    var lit = vec3f(0);
    for (var i = 0; i < across * across; i++) {
      let spot = patchPoint(index, cell, face, sub, (vec2f(f32(i % across), f32(i / across)) + 0.5) * part);
      lit += part * part * floorLampShare(spot.p + spot.normal * 0.03, spot.normal).rgb;
    }
    let turn = roll();
    for (var i = 0; i < NEAR_RAYS; i++) {
      let r2 = (f32(i) + 0.5) / f32(NEAR_RAYS);
      let a = 2.0 * PI * fract(turn + f32(i) * 0.61803399);
      let r = sqrt(r2);
      let ray = u * (r * cos(a)) + v * (r * sin(a)) + at.normal * sqrt(1.0 - r2);
      lit += lampRay(p, ray) / f32(NEAR_RAYS);
    }
    old.circuit.w = stamp;
    old.lamps = vec4f(mix(old.lamps.rgb, lit * at.albedo, NEAR_SHARE), NEAR_COUNT);
    patches[slot] = old;
    return;
  }
  var light = lampShares(p, at.normal);
  let share = 1.0 / f32(cacheFrame.rays);
  let turn = roll();
  for (var i = 0u; i < cacheFrame.rays; i++) {
    // One ray in each ring of a cosine-weighted hemisphere, so their mean needs no weights.
    let r2 = (f32(i) + roll()) * share;
    let a = 2.0 * PI * fract(turn + f32(i) * 0.61803399);
    let r = sqrt(r2);
    let ray = u * (r * cos(a)) + v * (r * sin(a)) + at.normal * sqrt(1.0 - r2);
    light = addShares(light, incoming(p, ray), vec3f(share));
  }
  let sent = addShares(noShares(), light, at.albedo);
  let count = min(old.day.w + 1.0, 48.0);
  let weight = 1.0 / count;
  let lampCount = min(old.lamps.w + 1.0, 48.0);
  var lamps = vec4f(mix(old.lamps.rgb, sent.lamps.rgb, 1.0 / lampCount), lampCount);
  if (inNearSquare(index)) { lamps = old.lamps; }
  patches[slot] = Shares(blend(old.office, sent.office, weight), blend(old.mains, sent.mains, weight),
    vec4f(mix(old.circuit.rgb, sent.circuit.rgb, weight), stamp),
    vec4f(mix(old.day.rgb, sent.day.rgb, weight), count),
    lamps);
}

fn probeSlot(at: vec3i) -> i32 {
  let local = at.xy & (PROBES.xy - 1);
  return (at.z * PROBES.y + local.y) * PROBES.x + local.x;
}

@compute @workgroup_size(64)
fn gatherProbes(@builtin(global_invocation_id) id: vec3u) {
  var slot = i32(id.x * cacheFrame.stride + cacheFrame.phase);
  if (cacheFrame.nearCells > 0) {
    let width = cacheFrame.nearCells * 2;
    let step = i32(id.x);
    let near = cacheFrame.near * 2 + vec2i(step % width, (step / width) % width);
    let rel = near - vec2i(frame.probeOrigin * 2.0);
    if (any(rel < vec2i(0)) || any(rel >= PROBES.xy)) { return; }
    slot = probeSlot(vec3i(near, step / (width * width)));
  }
  if (slot >= PROBES.x * PROBES.y * PROBES.z) { return; }
  let local = vec2i(slot % PROBES.x, (slot / PROBES.x) % PROBES.y);
  let layer = slot / (PROBES.x * PROBES.y);
  let start = vec2i(frame.probeOrigin * 2.0);
  let at = start + ((local - start) & (PROBES.xy - 1));
  let xz = (vec2f(at) + 0.5) * 0.5 * CELL;
  let index = vec2i(floor(xz / CELL));
  let cell = cellAt(index);
  let close = cacheFrame.nearCells > 0;
  dice = pcg(u32(slot) ^ pcg(cacheFrame.tick + 977u));
  // Halves of a cell share its contents but not their light.
  let stamp = stampOf(at + 4096, cell);
  var old = probes[slot];
  if (old.light.circuit.w != stamp) {
    old = ProbeShares(noShares(), vec4f(0), vec4f(0), vec4f(0), vec4f(0), vec4f(0));
  }
  let y = FIRST_LAYER + f32(layer) * LAYER_HEIGHT;
  let roof = cell.ambient.w;
  var now = ProbeShares(noShares(), vec4f(0), vec4f(0), vec4f(0), vec4f(0), vec4f(0));
  if (roof > 0.0 && y <= roof + LAYER_HEIGHT) {
    let p = vec3f(xz.x, clamp(y, groundHeight(cell,fract(xz/CELL))+0.16, roof-0.16), xz.y);
    if (close) {
      // Neighbours share these rays too, so what they miss does not show as blotches.
      var lit = vec3f(0);
      var moment = vec3f(0);
      for (var i = 0; i < NEAR_PROBE_RAYS; i++) {
        let h = (f32(i) + 0.5) * 2.0 / f32(NEAR_PROBE_RAYS) - 1.0;
        let a = 2.0 * PI * fract(f32(i) * 0.61803399);
        let r = sqrt(max(0.0, 1.0 - h*h));
        let ray = vec3f(r*cos(a), h, r*sin(a));
        let light = lampRay(p, ray) / f32(NEAR_PROBE_RAYS);
        lit += light;
        moment += ray * luminance(light);
      }
      old.light.circuit.w = stamp;
      old.light.lamps = vec4f(mix(old.light.lamps.rgb, lit, NEAR_SHARE), NEAR_COUNT);
      old.lamps = vec4f(mix(old.lamps.xyz, moment, NEAR_SHARE), 0.0);
      probes[slot] = old;
      return;
    }
    let share = 1.0 / f32(cacheFrame.probeRays);
    let turn = roll();
    let lift = roll();
    for (var i = 0u; i < cacheFrame.probeRays; i++) {
      let h = (f32(i) + lift) * 2.0 * share - 1.0;
      let a = 2.0 * PI * fract(turn + f32(i) * 0.61803399);
      let r = sqrt(max(0.0, 1.0 - h*h));
      let ray = vec3f(r*cos(a), h, r*sin(a));
      let light = incoming(p, ray);
      now.light = addShares(now.light, light, vec3f(share));
      now.office += vec4f(ray * (luminance(light.office.rgb) * share), 0.0);
      now.mains += vec4f(ray * (luminance(light.mains.rgb) * share), 0.0);
      now.circuit += vec4f(ray * (luminance(light.circuit.rgb) * share), 0.0);
      now.day += vec4f(ray * (luminance(light.day.rgb) * share), 0.0);
      now.lamps += vec4f(ray * (luminance(light.lamps.rgb) * share), 0.0);
    }
  }
  let count = min(old.light.day.w + 1.0, 64.0);
  let w = 1.0 / count;
  let lampCount = min(old.light.lamps.w + 1.0, 64.0);
  // The square around a moving lamp has been solved already.
  let lately = select(1.0 / lampCount, 0.0, inNearSquare(index));
  probes[slot] = ProbeShares(
    Shares(mix(old.light.office, now.light.office, w), mix(old.light.mains, now.light.mains, w),
      vec4f(mix(old.light.circuit.rgb, now.light.circuit.rgb, w), stamp),
      vec4f(mix(old.light.day.rgb, now.light.day.rgb, w), count),
      vec4f(mix(old.light.lamps.rgb, now.light.lamps.rgb, lately), lampCount)),
    mix(old.office, now.office, w), mix(old.mains, now.mains, w),
    mix(old.circuit, now.circuit, w), mix(old.day, now.day, w), mix(old.lamps, now.lamps, lately));
}

// Weigh each share by its switch, into the textures the scene and the air read. This is all
// that a power cut costs.
@compute @workgroup_size(4,4,1)
fn mixShares(@builtin(global_invocation_id) id: vec3u) {
  let at = vec3i(vec2i(frame.probeOrigin * 2.0) + vec2i(id.xy), i32(id.z));
  let probe = probes[probeSlot(at)];
  let z = (f32(at.y) + 0.5) * 0.5 * CELL;
  // The office's light is taken away from the room behind the door for the last frames of the
  // cut, so nothing gives the swap away.
  let office = select(1.0, frame.spill, z < -2.0 * CELL);
  let mains = frame.anteroom.x * frame.anteroom.y;
  // A lamp's circuit never changes, but only one circuit at a time is cut or turned. The floor
  // plan marks the cells its light reaches.
  let cell = cellAt(at.xy >> vec2u(1u));
  let live = select(0.0, 1.0, any(cell.circuit > vec4f(0)));
  let circuit = mains * (1.0 - frame.outage * live);
  let reserve = frame.anteroom.x * probe.light.mains.w;
  let turned = recoloured(probe.light.circuit.rgb, live);
  let light = probe.light.office.rgb * office + probe.light.mains.rgb * mains
    + turned * circuit + probe.light.day.rgb + probe.light.lamps.rgb + reserve * vec3f(1.0,0.86,0.62);
  let moment = probe.office.xyz * office + probe.mains.xyz * mains
    + probe.circuit.xyz * circuit + probe.day.xyz + probe.lamps.xyz;
  textureStore(lightOutput, id, vec4f(light * cacheFrame.gain, probe.light.office.w));
  textureStore(directionOutput, id, vec4f(moment * cacheFrame.gain, 1));
}
