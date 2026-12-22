// Horizontal slices through the cone from a surface to an area light.
override WALL_THICKNESS: f32;

// How much light gets past a grid crossing? Project the distances to the two
// ends onto the plane perpendicular to the ray. When the centre ray moves off
// a wall, the neighbouring open edge sees the rest of the same penumbra.
// `edge` is what stands on the stretch of grid line the ray crosses, `local` how far along
// that stretch it crosses, `continuation` whether a wall carries on past each end, and
// `pillars` half the width of what stands on each end otherwise.
fn edgeCover(edge: f32, continuation: vec2<bool>, pillars: vec2f, local: f32, alongX: bool,
             hit: vec3f, direction: vec2f, travel: f32, spread: f32, vertical: f32) -> f32 {
  let cosine = abs(select(direction.y, direction.x, alongX));
  let sine = select(direction.x, direction.y, alongX);
  let ends = vec2f(local, CELL - local);
  let gap = ends * cosine;
  let diagonal = cosine + abs(sine);
  let cap = WALL_THICKNESS * 0.5 * diagonal;
  let radius = max(0.002, travel * spread);

  // Use the distance to each silhouette corner, not the point where the
  // centre ray crosses the grid. These differ most at grazing angles.
  let side = vec2f(1.0, -1.0);
  let depth = travel - ends * side * sine;
  let skew = side * sign(sine) * (abs(sine) - cosine);
  if (edge != 0.0) {
    // A solid run admits light only around its exposed ends.
    let width = max(vec2f(0.002), (depth - skew * (WALL_THICKNESS * 0.5)) * spread);
    let around = smoothstep(-width, width, -gap - cap);
    var visible = dot(select(around, vec2f(0.0), continuation), vec2f(1.0));
    if (edge == 2.0) {
      let jamb = (0.5 * DOOR_WIDTH - abs(local - 0.5 * CELL)) * cosine;
      let opening = smoothstep(-radius, radius, jamb);
      let lintel = smoothstep(-vertical, vertical, DOOR_HEIGHT - hit.y);
      visible += opening * lintel;
    }
    return min(1.0, visible);
  }
  // A narrow column can be smaller than the cone. Its two sides then
  // contribute to the same pixel, letting light wrap around both sides.
  let halfWidth = select(pillars, vec2f(WALL_THICKNESS * 0.5), continuation);
  let extent = halfWidth * diagonal;
  let nearDepth = depth + halfWidth * skew;
  let nearWidth = max(vec2f(0.002), nearDepth * spread);
  let farWidth = max(vec2f(0.002), (depth - halfWidth * skew) * spread);
  let near = smoothstep(-nearWidth, nearWidth, extent - gap);
  let far = smoothstep(-farWidth, farWidth, -extent - gap);
  let blocked = near - select(far, vec2f(0.0), continuation);
  // A ray heading away from a corner can cross the grid inside the
  // thickness of its end cap without ever meeting the solid.
  let behind = ends - side * sine * travel > halfWidth;
  let mask = select(blocked, vec2f(0.0), behind & (side * sine > vec2f(0.0)));
  return clamp(1.0 - mask.x - mask.y, 0.0, 1.0);
}

fn edgeVisibility(owner: vec2i, alongX: bool, hit: vec3f, direction: vec2f,
                  travel: f32, spread: f32, vertical: f32) -> f32 {
  let edges = cellAt(owner).edges;
  let tangent = select(vec2i(1,0), vec2i(0,1), alongX);
  let local = select(hit.x, hit.z, alongX) - f32(select(owner.x, owner.y, alongX)) * CELL;
  let prev = cellAt(owner - tangent).edges;
  let next = cellAt(owner + tangent).edges;
  let continuation = select(vec2f(prev.y, next.y), vec2f(prev.x, next.x), alongX) > vec2f(0.0);
  return edgeCover(select(edges.y, edges.x, alongX), continuation, vec2f(prev.z, edges.z), local,
    alongX, hit, direction, travel, spread, vertical);
}

fn transmission(p: vec3f, q: vec3f, sunlight: bool) -> f32 {
  return wallsBetween(p, q, sunlight, PANEL_HALF_SIZE);
}

// The same for a light of any size. A small one gives the walls sharp shadows.
fn wallsBetween(p: vec3f, q: vec3f, sunlight: bool, halfSize: f32) -> f32 {
  let delta = q.xz - p.xz;
  let dir = select(vec2i(-1), vec2i(1), delta >= vec2f(0.0));
  let stepT = CELL / max(abs(delta), vec2f(1e-6));
  var cell = vec2i(floor(p.xz / CELL));
  let within = fract(p.xz / CELL);
  var t = stepT * select(within, 1.0 - within, dir > vec2i(0));
  let distance = max(length(delta), 1e-6);
  let direction = delta / distance;
  // The sky has a fixed angular size. A panel has a fixed physical size.
  let source = select(halfSize, 0.048 * length(q - p), sunlight);
  // One continuous roof can cross both grid axes. Its coverage at a shared
  // corner must be independent of which edge the ray visits first.
  let skyRun = sqrt(abs(delta.x * delta.y));
  var visibility = 1.0;
  var roofShadow = 0.0;
  var entry = p.y;
  var entryWidth = 0.001;
  for (var i = 0; i < 8; i++) {
    let at = min(t.x, t.y);
    if (!sunlight && at >= 1.0) { break; }
    let alongX = t.x < t.y;
    let hit = mix(p, q, min(at, 1.0));
    // 'at' is receiver-to-blocker distance divided by receiver-to-light
    // distance. Contact stays sharp however far the camera is from it.
    let radius = max(0.002, min(at, 1.0) * source);
    let run = select(abs(delta.y), abs(delta.x), alongX);
    let vertical = max(0.002, radius * (q.y - p.y) / max(select(run, skyRun, sunlight), 0.001));
    if (sunlight) {
      let ceiling = cellAt(cell);
      let roof = ceiling.ambient.w;
      if (roof > 0.0) {
        // Adjacent pieces of one ceiling add up to full cover at their seam.
        let enter = smoothstep(-entryWidth, entryWidth, entry - roof);
        let leave = smoothstep(-vertical, vertical, hit.y - roof);
        var cover = max(0.0, leave - enter);
        if (ceiling.panel.w < 0.0 && cover > 0.0) {
          // Project the missing fixture onto the same sun cone as the roof.
          let plane = clamp((roof - p.y) / max(q.y - p.y, 0.001), 0.0, 1.0);
          let offset = abs(p.xz + delta * plane - (vec2f(cell) + 0.5) * CELL);
          let width = max(0.002, source * plane);
          let hole = 1.0 - smoothstep(vec2f(-width), vec2f(width), offset - PANEL_HALF_SIZE);
          cover *= 1.0 - hole.x * hole.y;
        }
        roofShadow += cover;
        if (roofShadow >= 1.0) { return 0.0; }
      }
      if (at >= 1.0) { break; }
      entry = hit.y;
      entryWidth = vertical;
    } else {
      // A recessed panel can only reach a lower ceiling through its opening.
      let roof = cellAt(cell).ambient.w;
      if (roof > 0.0 && q.y > roof) {
        visibility = min(visibility, smoothstep(-vertical, vertical, roof - hit.y));
        if (visibility <= 0.0) { return 0.0; }
      }
    }
    let jump = select(vec2i(0,dir.y), vec2i(dir.x,0), alongX);
    let owner = min(cell, cell + jump);
    var visible = edgeVisibility(owner, alongX, hit, direction, at * distance, source / distance, vertical);
    if (sunlight) {
      let over = smoothstep(-vertical, vertical, hit.y - WALL_HEIGHT);
      visible = mix(visible, 1.0, over);
    }
    // The same silhouette can be reached on both axes near a grid corner.
    visibility = min(visibility, visible);
    if (visibility <= 0.0) { return 0.0; }
    cell += jump;
    t += select(vec2f(0.0), stepT, jump != vec2i(0));
  }
  return min(visibility, 1.0 - roofShadow);
}

override PILLAR_HALF_SIZE: f32;
override HALL_COLUMN: f32;

// Where each cell's list of panels starts and how many it holds, then the lists.
// See light-lists.ts for how they are made and packed.
@group(0) @binding(11) var<storage, read> lightLists: array<u32>;

fn pillarWidth(code: u32) -> f32 {
  return select(select(PILLAR_HALF_SIZE, HALL_COLUMN, code == 2u), 0.0, code == 0u);
}

// What `transmission` finds for a panel at q, from the edges listed for the cell that p is
// in. The edges were picked out when the chunk loaded, so nothing is walked here: each one
// is either crossed by the ray, and tested as the walk would test it, or passed over.
fn listedLight(p: vec3f, q: vec3f, home: vec2i, first: u32, end: u32) -> f32 {
  let delta = q.xz - p.xz;
  let distance = max(length(delta), 1e-6);
  let direction = delta / distance;
  var visibility = 1.0;
  for (var i = first; i < end; i++) {
    let word = lightLists[i];
    let alongX = (word & 1u) == 1u;
    let line = select(home.y, home.x, alongX) + i32((word >> 1u) & 15u) - 8;
    let owner = select(home.x, home.y, alongX) + i32((word >> 5u) & 15u) - 8;
    let at = (f32(line) * CELL - select(p.z, p.x, alongX)) / select(delta.y, delta.x, alongX);
    let hit = mix(p, q, at);
    let along = select(hit.x, hit.z, alongX);
    if (i32(floor(along / CELL)) != owner) { continue; }
    let radius = max(0.002, at * PANEL_HALF_SIZE);
    let run = abs(select(delta.y, delta.x, alongX));
    let vertical = max(0.002, radius * (q.y - p.y) / max(run, 0.001));
    if ((word & 0x20000u) != 0u) {
      // A recessed panel can only reach a lower ceiling through its opening.
      let forward = select(delta.y, delta.x, alongX) > 0.0;
      let across = select(line, line - 1, forward);
      let roof = cellAt(select(vec2i(owner, across), vec2i(across, owner), alongX)).ambient.w;
      visibility = min(visibility, smoothstep(-vertical, vertical, roof - hit.y));
      if (visibility <= 0.0) { return 0.0; }
    }
    let continuation = vec2<bool>((word & 0x800u) != 0u, (word & 0x1000u) != 0u);
    let pillars = vec2f(pillarWidth((word >> 13u) & 3u), pillarWidth((word >> 15u) & 3u));
    let visible = edgeCover(f32((word >> 9u) & 3u), continuation, pillars, along - f32(owner) * CELL,
      alongX, hit, direction, at * distance, PANEL_HALF_SIZE / distance, vertical);
    visibility = min(visibility, visible);
    if (visibility <= 0.0) { return 0.0; }
  }
  return visibility;
}
