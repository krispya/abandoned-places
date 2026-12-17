// Weathering is anchored to the building, so a surface keeps its marks across
// chunk boundaries and when it streams back into view.
fn surfaceHash(p: vec2f) -> f32 {
  var q = fract(p.xyx * vec3f(0.1031, 0.1030, 0.0973));
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}

fn mottling(p: vec2f) -> f32 {
  let cell = floor(p);
  let f = fract(p);
  let w = f * f * (3.0 - 2.0 * f);
  let a = mix(surfaceHash(cell), surfaceHash(cell + vec2f(1, 0)), w.x);
  let b = mix(surfaceHash(cell + vec2f(0, 1)), surfaceHash(cell + vec2f(1, 1)), w.x);
  return mix(a, b, w.y);
}

fn openFinish(edge: f32, offset: f32) -> bool {
  return edge == 0.0 || (edge == 2.0 && abs(offset) * CELL < 0.5 * DOOR_WIDTH);
}

// Carry moisture a short distance across an opening. Walls keep their
// two finishes separate even when both rooms use the same paper.
fn surfaceWear(world: vec2f) -> f32 {
  let grid = world / CELL;
  let index = vec2i(floor(grid));
  let here = cellAt(index);
  let delta = fract(grid) - 0.5;
  let blend = 0.5 * smoothstep(vec2f(0.26),vec2f(0.5),abs(delta));
  let direction = select(vec2i(-1),vec2i(1),delta > vec2f(0));
  var wear = here.wear;
  if (blend.x > 0.0) {
    let other = cellAt(index + vec2i(direction.x,0));
    if (openFinish(select(other.edges.x, here.edges.x, direction.x > 0), delta.y)) {
      wear += blend.x * (other.wear - here.wear);
    }
  }
  if (blend.y > 0.0) {
    let other = cellAt(index + vec2i(0,direction.y));
    if (openFinish(select(other.edges.y, here.edges.y, direction.y > 0), delta.x)) {
      wear += blend.y * (other.wear - here.wear);
    }
  }
  return wear;
}

// A roll is six stripes wide. Offset the scan between drops without moving the
// printed pattern. Use the same offset for colour, roughness and normal maps.
fn paperOffset(metres: vec2f, batch: f32) -> vec2f {
  let roll = vec2f(floor(metres.x / 0.54), batch * 10.0);
  return vec2f(surfaceHash(roll), surfaceHash(roll + 17.0));
}

// A wallpaper of two-tone stripes with a pin line between them and a small diamond on every
// other one. p is in metres along the wall and up it.
fn wallpaperPattern(p: vec2f) -> f32 {
  let x = p.x / 0.09;
  let width = max(fwidth(x), 0.0001);
  let stripe = floor(x);
  let fx = fract(x);
  let odd = step(0.5, fract(stripe * 0.5));
  let edge = min(fx, 1.0 - fx);
  let line = (1.0 - smoothstep(0.0, max(0.03, width), edge)) * min(1.0, 0.03 / width);
  let cell = vec2f(fx - 0.5, fract(p.y / 0.18 + 0.5 * odd) - 0.5);
  let diamond = 1.0 - smoothstep(0.1 - width * 0.5, 0.12 + width * 0.5, abs(cell.x) + abs(cell.y) * 2.0);
  let pattern = mix(0.92, 1.0, odd) * (1.0 - 0.21 * line) * (1.0 - 0.23 * diamond * odd);
  // Too far away to resolve, it is its mean
  return mix(pattern, 0.955, smoothstep(0.35, 0.9, width));
}

struct SurfaceFinish {
  color: vec3f,
  relief: f32,
  roughness: f32,
};

// Keep the print in register. Wear changes how much of the damaged scan
// and the backing show through, never the positions of the marks.
fn paperFinish(metres: vec2f, height: f32, batch: f32, roll: vec2f,
               depth: f32, scan: vec3f, roughness: f32) -> SurfaceFinish {
  let print = wallpaperPattern(metres);
  let footprint = fwidth(metres);
  let width = max(footprint.x, 0.0001);
  let distanceFade = smoothstep(0.003, 0.029, max(width, footprint.y));
  let seam = abs(fract(metres.x / 0.54 + 0.5) - 0.5) * 0.54;
  let line = (1.0 - smoothstep(0.0, 0.002 + width, seam)) * min(1.0, 0.003 / width);
  let fresh = material.average.rgb * vec3f(1.04, 1.075, 1.24);
  if (depth < 0.001) {
    return SurfaceFinish(fresh * print, 0.16, 0.68);
  }

  // Broad patches of moisture span multiple drops. Fine runs, scuffs and
  // lifting edges pick out individual rolls as the damp climbs from the trim.
  let p = metres + batch * vec2f(8.73, 3.17);
  let pooling = mottling(p * vec2f(0.68, 0.91));
  let cloud = mottling(p * vec2f(2.7, 3.4) + 9.0);
  let streak = mottling(p * vec2f(16.0, 1.8));
  let grit = mix(mottling(p * vec2f(41.0, 24.0)), 0.5, distanceFade);
  let waterline = 0.1 + depth * (0.12 + 1.18 * pooling + 0.36 * streak);
  let rising = 1.0 - smoothstep(waterline - 0.3, waterline + 0.05, height);
  let joint = 1.0 - smoothstep(0.0, 0.07, seam);
  let grain = 0.36 * pooling + 0.29 * cloud + 0.19 * streak + 0.16 * grit;
  let stress = grain + 0.21 * rising + 0.12 * joint + 0.08 * (roll.x - 0.5);

  let age = smoothstep(0.0, 0.54, depth);
  let scuff = mix(age, 1.0, smoothstep(0.44, 0.9, stress) * smoothstep(0.0, 0.23, depth));
  let stain = smoothstep(0.76, 0.99, stress + 0.39 * depth) * smoothstep(0.03, 0.48, depth);
  let faded = mix(fresh, scan, scuff) * (1.0 - 0.33 * scuff * line);
  let damp = faded * mix(vec3f(1.0), vec3f(0.54, 0.43, 0.35), stain);
  // Let tears follow the scratches in the scan. A narrow rim of pale
  // fibres separates the printed face from the darker, matte backing.
  let scratches = material.average.g - scan.g;
  let tear = stress + 0.43 * depth + 0.34 * scratches - 1.08;
  let blur = mix(0.009, 0.065, distanceFade);
  let failure = smoothstep(0.33, 0.8, depth);
  let torn = smoothstep(-blur, blur, tear) * failure;
  let rim = (1.0 - smoothstep(0.0, 0.021, abs(tear + 0.012))) * failure * (1.0 - distanceFade);
  let backing = scan * vec3f(0.31, 0.28, 0.37) * (0.79 + 0.41 * grit);
  let paper = mix(damp * print + 0.12 * rim, backing, torn);
  let finish = max(0.18, mix(0.68, roughness, scuff) - 0.16 * stain);
  return SurfaceFinish(paper, 0.16 + scuff + 0.42 * torn, mix(finish, 0.92, torn));
}

// Distance to the skirting and amount of traffic at a doorway. The closest
// grid vertex owns four half-walls. Include the ends of freestanding walls
// so moisture wraps around corners without crossing an open corridor.
fn carpetEdges(world: vec2f) -> vec2f {
  let corner = floor(world / CELL + 0.5);
  let offset = world - corner * CELL;
  let d = abs(offset);
  let owner = vec2i(corner) - 1;
  let back = cellAt(owner).edges;
  let front = vec2f(cellAt(owner + vec2i(0, 1)).edges.x, cellAt(owner + vec2i(1, 0)).edges.y);
  let edge = select(back.xy, front, offset.yx > vec2f(0.0));
  let door = edge == vec2f(2.0);
  let along = 0.5 * CELL - d.yx;
  let jamb = select(vec2f(0.0), max(0.5 * DOOR_WIDTH - along, vec2f(0.0)), door);
  let gap = max(d - 0.5 * WALL_THICKNESS, vec2f(0.0));
  let walls = select(vec2f(CELL), sqrt(gap * gap + jamb * jamb), edge > vec2f(0.0));
  let radius = max(back.z, select(0.0, 0.5 * WALL_THICKNESS, any(back.xy + front > vec2f(0.0))));
  let tip = select(CELL, length(max(d - radius, vec2f(0.0))), radius > 0.0);
  // The flattened patch is longer in the direction of travel.
  let track = d * d + 3.0 * along * along;
  let path = select(vec2f(0.0), 1.0 - smoothstep(vec2f(0.0), vec2f(1.32), track), door);
  return vec2f(min(tip, min(walls.x, walls.y)), max(path.x, path.y));
}

// Use the folded texture coordinates for the fibres and stains, and the
// physical floor plan for the walls. Neither changes as the camera moves.
fn carpetFinish(p: vec2f, world: vec2f, depth: f32, scan: vec3f, roughness: f32) -> SurfaceFinish {
  let footprint = fwidth(p);
  let distant = smoothstep(0.004, 0.03, max(footprint.x, footprint.y));
  let fresh = mix(material.average.rgb, scan, 0.82) * vec3f(1.035, 1.05, 1.09);
  let nap = mix(0.83, roughness, 0.55);
  if (depth < 0.001) {
    return SurfaceFinish(fresh, 1.0, nap);
  }

  let edges = carpetEdges(world);
  let pile = mottling(p * 1.2);
  let pool = mottling(p * 0.74 + 12.0);
  let fleck = mottling(p * 4.2);
  let grit = mix(mottling(p * 41.0), 0.5, distant);
  let wear = smoothstep(0.0, 0.48, depth);
  let traffic = wear * clamp(0.28 + 0.8 * edges.y + 0.52 * (pile - 0.5), 0.0, 1.0);
  let worn = mix(fresh, scan, wear) * mix(vec3f(1.0), vec3f(0.69, 0.67, 0.68), traffic);

  // As moisture spreads the centre darkens and the drying front leaves
  // a narrow tide mark. Keep the original scan's fibres inside the stain.
  let fringe = 1.0 - smoothstep(0.0, 0.12 + depth * (0.18 + 0.54 * fleck), edges.x);
  let clumps = mix(mottling(p * 15.0), 0.5, smoothstep(0.018, 0.065, max(footprint.x, footprint.y)));
  let soil = 0.48 * pool + 0.29 * fleck + 0.15 * clumps + 0.08 * grit;
  let soak = soil + 0.24 * fringe + 0.1 * traffic + 0.36 * depth;
  let stain = smoothstep(0.7, 0.91, soak) * wear;
  let tide = (1.0 - smoothstep(0.0, 0.04 + 0.03 * distant, abs(soak - 0.77))) * stain;
  let wet = smoothstep(0.86, 1.14, soak) * smoothstep(0.32, 0.85, depth);
  let damp = worn * mix(vec3f(1.0), vec3f(0.51, 0.41, 0.35), stain) * (1.0 - 0.38 * tide - 0.27 * wet);

  // Late in the dream, irregular threadbare areas expose the coarse backing.
  let fibres = material.average.g - scan.g;
  let loss = soak + 0.32 * fibres - 1.075;
  let blur = mix(0.025, 0.085, distant);
  let bare = smoothstep(-blur, blur, loss) * smoothstep(0.52, 0.97, depth);
  let backing = scan * vec3f(0.21, 0.19, 0.17) * (0.75 + 0.5 * grit);
  let relief = 1.0 - 0.47 * traffic - 0.31 * wet;
  let sheen = mix(nap - 0.14 * traffic, 0.43, wet);
  return SurfaceFinish(mix(damp, backing, bare), mix(relief, 1.48, bare), mix(sheen, 0.91, bare));
}

// Thin T-bars support the acoustic tiles. Fade the narrow recess at distance.
fn ceilingWear(p: vec2f, wear: f32) -> vec3f {
  let tile = p / 0.6;
  let age = surfaceHash(floor(tile));
  let d = abs(fract(tile + 0.5) - 0.5) * 0.6;
  let edge = min(d.x, d.y);
  let width = max(fwidth(p.x), fwidth(p.y));
  let reveal = 1.0 - smoothstep(0.0, 0.004 + width * 0.6, abs(edge - 0.012));
  var panel = mix(vec3f(1.06), vec3f(0.85, 0.81, 0.73), age * age);
  if (wear > 0.0) {
    // Leaks spread across a few tiles. Porous panels hold a darker tide mark.
    let soak = 0.61 * mottling(p * 0.73) + 0.22 * mottling(p * 3.2) + 0.17 * age;
    let front = soak + 0.36 * wear - 0.81;
    let ring = 1.0 - smoothstep(0.0, 0.031 + min(width,0.09), abs(front));
    let damp = (0.64 * smoothstep(-0.06,0.07,front) + 0.36 * ring) * smoothstep(0.12,0.6,wear);
    panel *= mix(vec3f(1),vec3f(0.45,0.31,0.19),damp);
  }
  let rail = mix(vec3f(0.88), panel, smoothstep(0.008, 0.016, edge));
  return rail * (1.0 - 0.45 * reveal * min(1.0, 0.01 / max(width, 0.001)));
}

// Fluorescent tubes behind a prismatic diffuser, inside a rolled metal rim.
fn diffuser(uv: vec2f, radiance: vec3f, failing: bool) -> vec3f {
  let dist = min(uv, 1.0 - uv);
  let edge = min(dist.x, dist.y);
  let width = max(fwidth(uv.x), fwidth(uv.y));
  let tube = cos(uv.y * 8.0 * PI);
  let prism = sin(uv.x * 240.0 * PI) * sin(uv.y * 240.0 * PI);
  let detail = 1.0 - smoothstep(0.002, 0.006, width);
  let ribs = 1.0 - 0.12 * detail * prism;
  let ends = 0.36 + 0.64 * smoothstep(0.025, 0.16, dist.x);
  let dead = select(1.0, mix(0.045, 1.0, smoothstep(0.46, 0.54, uv.y)), failing);
  let glow = radiance * (0.62 - 0.36 * tube) * ribs * ends * dead;
  let rim = vec3f(0.16, 0.15, 0.13) * (0.28 + 0.72 * smoothstep(0.0, 0.008, edge));
  let glass = smoothstep(0.022 - width * 0.5, 0.026 + width * 0.5, edge);
  return mix(rim, glow, glass);
}
