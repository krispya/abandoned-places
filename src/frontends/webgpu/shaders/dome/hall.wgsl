// The hall: one mesh of many stones, each worked out from where the point is.

struct HallVertex {
  @builtin(position) @invariant clip: vec4f,
  @location(0) world: vec3f,
  @location(1) normal: vec3f,
  @location(2) @interpolate(flat) material: u32,
  /** Whether this is part of the nave, which does not last. */
  @location(3) @interpolate(flat) fading: u32,
}

@vertex
fn hallVertex(
  @location(0) position: vec3f,
  @location(1) normal: vec3f,
  @location(2) material: f32,
) -> HallVertex {
  var out: HallVertex;
  let id = u32(material + 0.5);
  out.material = id % FADING;
  out.fading = id / FADING;
  out.world = position;
  out.normal = normal;
  if (onLantern(out.material)) {
    let axes = lanternAxes();
    out.world = frame.lamp.xyz + axes * position;
    out.normal = axes * normal;
  }
  out.clip = frame.viewProjection * vec4f(out.world, 1.0);
  return out;
}

/** Veins: thin bright lines where a slow noise crosses its middle. */
fn veins(p: vec3f, scale: f32, sharp: f32) -> f32 {
  let warp = vec3f(fbm(p * scale * 0.6), fbm(p * scale * 0.6 + 5.2), fbm(p * scale * 0.6 + 9.4));
  let n = fbm(p * scale + warp * 2.2);
  return pow(1.0 - abs(n * 2.0 - 1.0), sharp);
}

/** A point of the hall, and how far it moves from one pixel of the screen to the next, across and down. */
struct Place {
  p: vec3f,
  dx: vec3f,
  dy: vec3f,
}

/**
 * A slab of stone in one bay of the apse wall. Each bay is cut from one block and opened like
 * a book, so its two halves mirror each other about the middle of the bay, and no two bays
 * are cut from the same part of the block.
 */
fn slabAt(layer: u32, at: Place, scale: f32) -> Stone {
  let p = at.p;
  let around = atan2(-p.z, -p.x) / PI * f32(PILASTER_COUNT) + 0.5;
  let bay = floor(around);
  let half = fract(around) - 0.5;
  let across = abs(half) * PI / f32(PILASTER_COUNT) * APSE_RADIUS;
  let uv = vec2f(across + bay * 0.37, -p.y + bay * 0.61) * scale;
  let along = normalize(vec3f(-p.z, 0.0, p.x));
  let dx = vec2f(dot(at.dx, along), at.dx.y) * scale;
  let dy = vec2f(dot(at.dy, along), at.dy.y) * scale;
  var slab = stoneFlat(layer, uv, dx, dy);
  // The same stone again, much finer, for what the eye finds when it comes close.
  let fine = stoneFlat(layer, uv.yx * FINER + vec2f(0.31, 0.77), dx.yx * FINER, dy.yx * FINER);
  slab.color *= mix(vec3f(1), grainOf(fine), 0.4);
  slab.roughness = mix(slab.roughness, fine.roughness, 0.4);
  let lean = slab.lean.xy + fine.lean.yx * 0.7;
  slab.lean = along * lean.x * sign(half) - vec3f(0.0, lean.y, 0.0);
  return slab;
}

/**
 * A polished stone is never quite flat. It was rubbed down by hand, and it rises and falls
 * a little over a hand's width and again over a finger's, which is what bends and breaks
 * whatever it mirrors. This is which way it leans at a point, to be added to its normal.
 */
fn polish(p: vec3f) -> vec3f {
  let slow = vec3f(noise(p * 4.3), noise(p * 4.3 + 17.0), noise(p * 4.3 + 31.0)) - 0.5;
  let quick = vec3f(noise(p * 23.0 + 5.0), noise(p * 23.0 + 41.0), noise(p * 23.0 + 13.0)) - 0.5;
  return slow * 0.05 + quick * 0.018;
}

// Follow the edge of the arch across the plaster as the sun climbs. The front
// wavers a little in the stone. A whole passage takes a few seconds of the dawn.
fn morningFold(p: vec3f) -> f32 {
  if (frame.day <= 0.0) {
    return -1.0;
  }
  let local = p - vec3f(0.0, SPRING, 0.0);
  let hit = local.xy - frame.sun.xy * (p.z / frame.sun.z);
  let shade = length(hit) - APSE_RADIUS;
  let drift = noise(p * vec3f(0.61, 0.85, 0.61)) - 0.5;
  let ripple = noise(p * 1.87) - 0.5;
  let delay = 0.31 + 0.05 * shade + 0.04 * p.x + 0.044 * abs(local.y);
  let arrival = 0.22 + 0.38 * smoothstep(0.135, 0.735, delay);
  let lag = 0.20 * smoothstep(0.0, 1.4, -local.y);
  return frame.day - arrival - lag - 0.079 * drift - 0.033 * ripple;
}

/** The onyx of the apse wall: honey and amber in folded bands, lit a little from inside. */
fn onyx(at: Place, n: vec3f) -> Surface {
  let p = at.p;
  let slab = slabAt(S_ONYX, at, 0.62);
  // A slow cloud over the bands, so one bay is not as bright as the next.
  let cloud = fbm(p * vec3f(0.9, 0.5, 0.9));
  let t = clamp((toneOf(slab) - 0.62) * 1.25 + (cloud - 0.5) * 0.5, 0.0, 1.0);
  let dark = vec3f(0.52, 0.17, 0.035);
  let honey = vec3f(0.93, 0.5, 0.14);
  let pale = vec3f(1.0, 0.8, 0.5);
  let banded = mix(mix(dark, honey, smoothstep(0.0, 0.5, t)), pale, smoothstep(0.55, 1.0, t));
  let amber = mix(banded, honey * grainOf(slab), 0.3);
  var s: Surface;
  s.metal = 0.0;
  s.open = 1.0;
  s.albedo = amber;
  // Lit from behind, more in its pale bands, and never quite steady.
  let breath = 0.85 + 0.15 * sin(frame.eye.w * 0.31 + p.x * 0.6);
  s.emission = s.albedo * s.albedo * GLOW * ONYX_LIGHT * breath;
  // Its bands are not all as hard as each other, and the soft ones have dulled.
  s.roughness = 0.07 + 0.5 * slab.roughness + 0.1 * smoothstep(0.9, 0.5, toneOf(slab));
  s.normal = normalize(n + slab.lean * 0.45 + polish(p));
  return s;
}

/** A sunken panel with a bevelled frame: how deep the point is, and which way the bevel leans. */
fn coffer(cell: vec2f) -> vec3f {
  let q = abs(cell);
  let edge = max(q.x, q.y);
  let depth = 1.0 - smoothstep(0.66, 0.86, edge);
  let onBevel = step(0.66, edge) * step(edge, 0.86);
  let lean = select(vec2f(0, sign(cell.y)), vec2f(sign(cell.x), 0), q.x > q.y);
  return vec3f(lean * onBevel, depth);
}

// Only the well inside a coffer changes. Shallow fluting fans out behind
// the gold, stopping short of the fixed square bevel.
fn domeCoffer(cell: vec2f, fold: f32) -> vec3f {
  let square = coffer(cell);
  let r = length(cell);
  if (fold <= -0.08 || r >= 0.63 || r < 0.13) {
    return square;
  }
  let radial = cell / r;
  let angle = 9.0 * atan2(cell.y, cell.x) + 4.0 * r;
  let relief = smoothstep(-0.08, 0.16, fold - 0.12 * r) * sin(PI * (r - 0.13) / 0.5);
  let slope = vec2f(-radial.y, radial.x) * sin(angle) + radial * cos(angle);
  return vec3f(slope * 0.155 * relief, 1.0 - 0.12 * (1.0 + cos(angle)) * relief);
}

// Two staggered rows of leaves follow the lobes of the bell. The narrow
// channels hold darkened gold, and the ridges have been rubbed bright.
fn gilding(at: Place, n: vec3f) -> Surface {
  let p = at.p;
  var leaf = 0.0;
  var vein = 0.0;
  var rim = 0.0;
  var slope = vec3f(0.0);
  if (p.y < ENTABLATURE) {
    for (var i = 0u; i < COLUMN_COUNT; i++) {
      let column = COLUMNS[i];
      let d = p.xz - column.xz;
      if (dot(d, d) > 2.25 * column.w * column.w) {
        continue;
      }
      let k = column.w / COLUMN_RADIUS;
      // The collar ends 0.56 m below the cornice on a full column.
      let t = ((p.y - ENTABLATURE) / k + 0.56) / 0.45;
      let a = 4.0 * atan2(d.y, d.x) / PI;
      let upper = t > 0.47;
      let u = fract(a + select(0.5, 0.0, upper)) - 0.5;
      let y = select(t / 0.5, (t - 0.42) / 0.58, upper);
      let mask = smoothstep(0.0, 0.15, y) * (1.0 - smoothstep(0.86, 1.0, y))
        * smoothstep(0.002, 0.055, abs(t - 0.47));
      let width = 0.38 * sin(PI * clamp(y * 0.83 + 0.13, 0.0, 1.0));
      let edge = abs(u) - width;
      let cut = 1.0 - smoothstep(0.0, 0.054, abs(edge));
      let rib = 1.0 - smoothstep(0.0, 0.08, abs(u));
      let blade = 1.0 - smoothstep(-0.065, 0.0, edge);
      let lines = sin(PI * (7.0 * y - 5.0 * abs(u)));
      let fine = 1.0 - smoothstep(0.006, 0.017, max(length(at.dx), length(at.dy)));
      leaf = mask * (0.4 * blade + 0.58 * rib + 0.14 * lines * blade * fine);
      vein = cut * mask;
      rim = 1.0 - smoothstep(0.008, 0.041, abs(t - 0.466));
      let tangent = normalize(vec3f(-d.y, 0, d.x));
      slope = tangent * sign(u) * mask * (0.21 * blade - 0.26 * cut + 0.19 * rib);
      slope.y = mask * (0.12 * blade * lines * fine - 0.18 * cos(PI * y));
      break;
    }
  }
  let pits = stoneAt(S_GRANITE, p * 3.6, n, at.dx * 3.6, at.dy * 3.6);
  let wear = clamp(0.18 + 0.39 * noise(p * 27.0) + 0.61 * leaf + 0.59 * rim - 0.28 * vein, 0.0, 1.0);
  var s: Surface;
  s.albedo = mix(vec3f(0.44, 0.21, 0.078), vec3f(1.0, 0.76, 0.32), wear);
  s.albedo *= mix(vec3f(1), grainOf(pits), 0.23);
  s.normal = normalize(n + slope + pits.lean * 0.18 + polish(p) * 0.48);
  s.metal = 1.0;
  s.roughness = 0.41 - 0.21 * wear + 0.06 * pits.roughness;
  s.open = 1.0 - 0.39 * vein;
  let v = normalize(frame.eye.xyz - p);
  let r = reflect(-v, s.normal);
  let reflection = interiorReflection(r, s.roughness) * mix(0.58, 1.0, frame.sun.w);
  s.emission = reflection * s.albedo * (0.135 + 0.225 * wear) * s.open;
  return s;
}

// The sheen arrives with the morning shadow. Reflections change colour
// with the tilt of each face, from violet through blue to a green glint.
fn featherLight(s: Surface, at: Place, view: vec3f, fold: f32, color: vec3f) -> vec3f {
  if (fold < -0.225) {
    return color;
  }
  let p = at.p;
  let n = s.normal;
  let r = reflect(-view, n);
  let edge = 1.0 - clamp(dot(n, view), 0.0, 1.0);
  let veil = 1.0 - smoothstep(0.0, 0.15, abs(fold + 0.075));
  let crest = smoothstep(-0.15, 0.1, fold) * (1.0 - smoothstep(0.125, 0.41, fold));
  let after = smoothstep(0.08, 0.32, fold);

  // Fine strands fan out either side of the seam in the stone. Fade them
  // before they get too fine to resolve and follow the folds of the surface.
  let bay = atan2(-p.z, -p.x) * f32(PILASTER_COUNT);
  let grain = noise(p * vec3f(2.65, 1.95, 2.65)) - 0.5;
  let vein = p.y + 0.24 * cos(2.0 * bay + 0.4 * p.y) + 0.12 * grain;
  let detail = 1.0 - smoothstep(0.006, 0.019, max(length(at.dx), length(at.dy)));
  let fine = noise(24.0 * p);
  let strand = sin(132.0 * vein + 3.3 * fine + 1.6 * sin(13.0 * p.x + p.y))
    * detail * (0.12 + 0.34 * crest) * (0.4 + 0.6 * fine);
  let thickness = 1.4 * grain + 0.86 * sin(4.2 * vein) + 0.21 * strand + 2.32 * luma(s.albedo);
  let phase = smoothstep(-0.235, 0.53, fold);
  let band = 7.6 * phase - 1.85 + 3.4 * edge + 2.1 * r.y + thickness;
  let turn = 0.5 + 0.5 * cos(band - 2.77);
  let blue = mix(vec3f(0.29, 0.115, 0.71), vec3f(0.018, 0.38, 1.0), smoothstep(0.0, 0.52, turn));
  let jade = mix(blue, vec3f(0.013, 0.91, 0.66), smoothstep(0.48, 0.94, turn));
  let hue = mix(jade, vec3f(0.69, 1.0, 0.37), 0.35 * smoothstep(0.94, 1.0, turn));

  // The polished faces pick up thin, bright strokes of the arch. The
  // cooler body of the reflection stays in the marble as the crest passes.
  let gloss = 1.0 - s.roughness;
  let sunspot = pow(max(0.0, dot(r, frame.sun.xyz)), 8.0);
  let brush = smoothstep(0.62, 1.0, cos(band + 2.6 * r.x + 0.45 * strand));
  let glint = brush * (0.45 + 0.65 * gloss) * (0.83 + 0.17 * strand);
  let bright = 0.157 + 0.52 * gloss + 0.49 * edge + 0.39 * sunspot;
  let amount = min(0.74, (0.52 * crest + 0.31 * after) * (bright + 0.47 * glint));
  let body = color * (1.0 - 0.23 * veil);
  let light = luma(color);
  let sheen = hue * (light * 0.97 + (0.105 + 0.178 * glint + 0.125 * sunspot) * s.open);
  let reflected = body * (1.0 - amount * 0.94) + amount * sheen;
  return mix(color, reflected, smoothstep(DADO, DADO + 0.32, p.y));
}
/**
 * The joints of cut stone laid in courses: how near a joint the point is, which way the
 * stone's edge leans there, and a number for the stone the point is in.
 */
fn courses(along: f32, up: f32) -> vec4f {
  let row = floor(up / COURSE);
  let u = along / (COURSE * 2.2) + 0.5 * (row - 2.0 * floor(row * 0.5));
  let cell = vec2f(fract(u) - 0.5, fract(up / COURSE) - 0.5) * vec2f(COURSE * 2.2, COURSE);
  let edge = vec2f(COURSE * 1.1, COURSE * 0.5) - abs(cell);
  let nearest = min(edge.x, edge.y);
  let lean = select(vec2f(0, -sign(cell.y)), vec2f(-sign(cell.x), 0), edge.x < edge.y);
  return vec4f(nearest, lean, hash3(vec3f(floor(u), row, 3.0)));
}

/** The same for the stones of the arch, which are wedges that point at its middle. */
fn wedges(p: vec3f) -> vec4f {
  let q = vec2f(p.x, p.y - SPRING);
  let reach = length(q);
  let turn = atan2(q.y, q.x) / PI * ARCH_STONES;
  let cell = fract(turn) - 0.5;
  let side = (0.5 - abs(cell)) * PI / ARCH_STONES * reach;
  let outer = ARCH_OUTER - reach;
  let radial = q / reach;
  let lean = select(-radial, vec2f(radial.y, -radial.x) * sign(cell), side < outer);
  return vec4f(min(side, outer), lean, hash3(vec3f(floor(turn), 91.0, 3.0)));
}

/** Limestone cut in courses, and in wedges round the arch of the front wall. */
fn ashlar(at: Place, n: vec3f) -> Surface {
  let p = at.p;
  var s: Surface;
  s.metal = 0.0;
  s.emission = vec3f(0);
  let stone = stoneAt(S_LIMESTONE, p * 0.7, n, at.dx * 0.7, at.dy * 0.7);
  let flat = abs(n.z) > 0.5;
  let arched = flat && p.z < 0.5 && p.y > SPRING;
  let reach = length(vec2f(p.x, p.y - SPRING));
  var cut = courses(select(p.z, p.x, flat), p.y);
  if (arched && reach < ARCH_OUTER) {
    cut = wedges(p);
  } else if (arched) {
    // The courses are cut to meet the arch.
    cut.x = min(cut.x, reach - ARCH_OUTER);
  }
  // A stone's edge is rounded off, and the joint between two is dark and a little sunk.
  let rounded = smoothstep(0.028, 0.004, cut.x);
  let joint = smoothstep(0.009, 0.004, cut.x);
  let across = select(vec3f(0, cut.z, cut.y), vec3f(cut.y, cut.z, 0), flat);
  s.normal = normalize(n + stone.lean * 0.9 - across * rounded * 0.55);
  let mottle = fbm(p * 1.3) * 0.6 + fbm(p * 7.0) * 0.4;
  s.albedo = mix(vec3f(0.5, 0.39, 0.23), vec3f(0.7, 0.57, 0.36), mottle) * grainOf(stone) * (0.82 + 0.36 * cut.w);
  s.albedo = mix(s.albedo, vec3f(0.07, 0.055, 0.04), joint);
  s.roughness = clamp(0.45 + 0.5 * stone.roughness, 0.0, 1.0);
  s.open = 1.0 - 0.5 * joint;
  return s;
}

fn describe(material: u32, at: Place, n: vec3f, fold: f32) -> Surface {
  let p = at.p;
  var s: Surface;
  s.normal = n;
  s.metal = 0.0;
  s.emission = vec3f(0);
  s.open = 1.0;
  switch material {
    case M_VERDE: {
      // The photograph gives the breccia its broken pieces. The colours are worked out here.
      let slab = slabAt(S_VERDE, at, 0.55);
      let tone = toneOf(slab);
      let v = veins(p, 2.3, 5.0);
      s.albedo = mix(vec3f(0.014, 0.06, 0.04), vec3f(0.07, 0.19, 0.12), smoothstep(0.35, 1.5, tone) * 0.7 + fbm(p * 5.0) * 0.3);
      s.albedo = mix(s.albedo, vec3f(0.45, 0.58, 0.47), clamp(smoothstep(1.7, 4.5, tone) * 0.85 + v * 0.35, 0.0, 0.9));
      // The pale pieces of a breccia take less of a polish than the dark stone that holds them.
      s.roughness = 0.07 + 0.55 * slab.roughness + 0.12 * smoothstep(1.7, 4.5, tone);
      s.normal = normalize(n + slab.lean * 0.45 + polish(p));
    }
    case M_ONYX: {
      s = onyx(at, n);
    }
    case M_FLOOR: {
      // Square slabs of red marble in a dark grid. Each slab is cut from a different part of
      // the stone and laid whichever way round it came.
      let tile = p.xz / TILE;
      let cell = fract(tile) - 0.5;
      let id = floor(tile);
      let each = hash3(vec3f(id, 7.0));
      let turned = hash3(vec3f(id, 23.0)) > 0.5;
      let uv = select(cell, vec2f(-cell.y, cell.x), turned) * TILE * 0.8 + vec2f(each * 40.0, each * 17.0);
      let slab = stoneFlat(S_ROSSO, uv,
        select(at.dx.xz, vec2f(-at.dx.z, at.dx.x), turned) * 0.8,
        select(at.dy.xz, vec2f(-at.dy.z, at.dy.x), turned) * 0.8);
      let tone = toneOf(slab);
      let q = p + vec3f(each * 40.0, 0.0, each * 17.0);
      let cloud = fbm(q * 2.4);
      var stone = mix(vec3f(0.1, 0.03, 0.022), vec3f(0.3, 0.1, 0.055), cloud * 0.6 + smoothstep(0.5, 1.6, tone) * 0.4);
      stone = mix(stone, vec3f(0.62, 0.46, 0.36), smoothstep(1.5, 3.6, tone) * 0.7);
      // Far off a joint is thinner than a pixel, and is taken as its share of the slab.
      let span = max(length(at.dx.xz), length(at.dy.xz)) / TILE;
      let joint = mix(smoothstep(0.465, 0.48, max(abs(cell.x), abs(cell.y))), 0.07, smoothstep(0.01, 0.12, span));
      s.albedo = mix(stone * (0.82 + 0.3 * each), vec3f(0.03, 0.035, 0.03), joint);
      s.roughness = mix(0.07 + 0.35 * slab.roughness, 0.3, joint);
      s.normal = normalize(n + vec3f(slab.lean.x, 0.0, slab.lean.y) * 0.2 + polish(q) * 0.5);
    }
    case M_DAIS: {
      // Pale stone with a dark ring let in round the plinth, and a red one inside it.
      let r = length(p.xz - frame.figure.xz);
      let slab = stoneFlat(S_MARBLE, p.xz * 0.5, at.dx.xz * 0.5, at.dy.xz * 0.5);
      let v = veins(p, 1.7, 6.0);
      var stone = mix(vec3f(0.74, 0.71, 0.66), vec3f(0.42, 0.42, 0.44), v * 0.5) * mix(vec3f(1), grainOf(slab), 0.9);
      let ring = smoothstep(0.02, 0.0, abs(r - 1.62) - 0.11);
      let inner = smoothstep(0.015, 0.0, abs(r - 1.22) - 0.04);
      stone = mix(stone, vec3f(0.035, 0.09, 0.06) * grainOf(slab), ring);
      stone = mix(stone, vec3f(0.4, 0.09, 0.05) * grainOf(slab), inner);
      s.albedo = stone;
      s.roughness = 0.08 + 0.5 * slab.roughness;
    }
    case M_ASHLAR: {
      s = ashlar(at, n);
    }
    case M_WALL: {
      // The nave's walls are of the same stone. Between each pair of columns a slab of green
      // marble is let into them, in a line of gilt.
      s = ashlar(at, n);
      if (abs(n.x) > 0.9 && p.y < ENTABLATURE) {
        let along = abs(fract((p.z - 2.4) / 3.8 + 0.5) - 0.5) * 3.8;
        let d = max(along - 1.25, abs(p.y - (DADO + ENTABLATURE) * 0.5) - (ENTABLATURE - DADO) * 0.5 + 0.34);
        if (d < 0.0) {
          let slab = stoneFlat(S_VERDE, p.zy * 0.55, at.dx.zy * 0.55, at.dy.zy * 0.55);
          let tone = toneOf(slab);
          s.albedo = mix(vec3f(0.014, 0.06, 0.04), vec3f(0.07, 0.19, 0.12), smoothstep(0.35, 1.5, tone) * 0.7 + fbm(p * 5.0) * 0.3);
          s.albedo = mix(s.albedo, vec3f(0.45, 0.58, 0.47), smoothstep(1.7, 4.5, tone) * 0.85);
          s.roughness = 0.1 + 0.5 * slab.roughness;
          s.normal = n;
          s.open = 1.0;
        }
        let line = smoothstep(0.03, 0.015, abs(d - 0.07));
        s.albedo = mix(s.albedo, vec3f(1.0, 0.7, 0.3), line);
        s.metal = line;
        s.roughness = mix(s.roughness, 0.38, line);
      }
    }
    case M_CEILING: {
      // Square coffers in plaster.
      let cell = fract(p.xz / 1.9 + vec2f(0.5, 0.0)) * 2.0 - 1.0;
      let c = coffer(cell);
      let plaster = stoneAt(S_PLASTER, p * 0.45, n, at.dx * 0.45, at.dy * 0.45);
      s.normal = normalize(n + vec3f(c.x, 0.0, c.y) * 0.85 + plaster.lean * 0.8);
      s.albedo = mix(vec3f(0.5, 0.4, 0.24), vec3f(0.26, 0.19, 0.11), c.z) * mix(vec3f(1), grainOf(plaster), 0.8);
      s.roughness = 0.8;
      s.open = 1.0 - 0.4 * c.z;
    }
    case M_DOME: {
      // Rows of coffers that narrow towards the crown, each with a gilt boss.
      let d = normalize(p - vec3f(0, SPRING, 0));
      let around = atan2(-d.z, d.x);
      let rise = asin(clamp(d.y, -1.0, 1.0));
      let rows = 5.0;
      let v = (rise - 0.07) / 1.2 * rows;
      let row = floor(v);
      let inRows = step(0.0, v) * step(v, rows);
      // Fewer coffers in the upper rows, so they stay nearly square.
      let count = max(4.0, round(18.0 * cos(0.07 + (row + 0.5) * 1.2 / rows) / 1.0));
      let u = around / PI * count;
      let cell = vec2f(fract(u), fract(v)) * 2.0 - 1.0;
      let c = domeCoffer(cell, fold) * inRows;
      let east = vec3f(-sin(around), 0.0, -cos(around));
      let north = vec3f(-sin(rise) * cos(around), cos(rise), sin(rise) * sin(around));
      // Plaster laid on with a trowel, which shows where the lamp rakes across it.
      let plaster = stoneAt(S_PLASTER, p * 0.45, n, at.dx * 0.45, at.dy * 0.45);
      s.normal = normalize(n + (east * c.x + north * c.y) * 0.85 + plaster.lean * 0.8);
      let mottle = fbm(p * 2.0);
      let wall = mix(vec3f(0.74, 0.64, 0.47), vec3f(0.86, 0.78, 0.62), mottle);
      let sunk = mix(vec3f(0.5, 0.39, 0.25), vec3f(0.62, 0.5, 0.33), mottle);
      s.albedo = mix(wall, sunk, c.z * step(0.5, c.z)) * mix(vec3f(1), grainOf(plaster), 0.8);
      s.roughness = 0.85;
      let boss = (1.0 - smoothstep(0.15, 0.2, length(cell))) * inRows;
      s.albedo = mix(s.albedo, vec3f(1.0, 0.72, 0.32), boss);
      s.metal = boss;
      s.roughness = mix(s.roughness, 0.35, boss);
      s.open = 1.0 - 0.35 * c.z;
    }
    case M_GILT: {
      s = gilding(at, n);
    }
    case M_PORPHYRY: {
      // The crystals of a granite, in the dark red of porphyry.
      let stone = stoneAt(S_GRANITE, p * 1.3, n, at.dx * 1.3, at.dy * 1.3);
      let grain = grainOf(stone);
      s.albedo = mix(vec3f(0.08, 0.018, 0.02), vec3f(0.19, 0.05, 0.045), fbm(p * 3.0)) * grain;
      s.albedo = mix(s.albedo, vec3f(0.5, 0.36, 0.33), smoothstep(1.25, 1.8, luma(grain)) * 0.4);
      s.roughness = 0.1 + 0.3 * stone.roughness;
      // The recessed red band has a rubbed edge under the gilded bead.
      if (p.y > ENTABLATURE) {
        let h = p.y - (ENTABLATURE + 0.45);
        let lip = smoothstep(0.099, 0.12, abs(h));
        s.normal = normalize(n + 0.57 * stone.lean + 0.93 * polish(p)
          + vec3f(0.0, 0.32 * lip * sign(h), 0.0));
        s.roughness = clamp(s.roughness + 0.095 * (luma(grain) - 1.0) - 0.12 * lip, 0.13, 0.49);
        let shadow = smoothstep(0.04, 0.12, abs(h));
        s.albedo *= 1.0 - 0.24 * shadow;
        s.open = 1.0 - 0.42 * shadow;
      }
    }
    default: {
      // White marble. Its long grey veins are worked out here, so that they run on from one
      // block to the next, and the photograph gives it everything finer.
      let stone = stoneAt(S_MARBLE, p * 0.6, n, at.dx * 0.6, at.dy * 0.6);
      let v = veins(p, 1.4, 6.0);
      let cloud = fbm(p * 0.8);
      s.albedo = mix(vec3f(0.82, 0.78, 0.7), vec3f(0.68, 0.65, 0.6), cloud * 0.6);
      s.albedo = mix(s.albedo, vec3f(0.36, 0.34, 0.34), v * 0.4) * grainOf(stone);
      // The same stone again, much finer, for what the eye finds when it comes close.
      let fine = stoneAt(S_MARBLE, p * 0.6 * FINER + 0.41, n, at.dx * 0.6 * FINER, at.dy * 0.6 * FINER);
      s.albedo *= mix(vec3f(1), grainOf(fine), 0.35);
      s.roughness = 0.12 + 0.6 * mix(stone.roughness, fine.roughness, 0.4);
      s.normal = normalize(n + stone.lean * 0.4 + fine.lean * 0.3 + polish(p) * 0.6);
    }
  }
  return s;
}

/** Stone darkens where it meets other stone: under the columns, round the plinth, along the foot of a wall. */
fn openness(p: vec3f, n: vec3f) -> f32 {
  var open = 1.0;
  if (n.y > 0.5) {
    for (var i = 0u; i < COLUMN_COUNT; i++) {
      let column = COLUMNS[i];
      let d = length(p.xz - column.xz) - column.w * 1.5;
      var dark = 0.6 * exp(-max(d, 0.0) / 0.28) * step(abs(p.y - column.y), 0.3);
      if (i >= FADING_COLUMNS && dark > 0.01) {
        dark *= 1.0 - naveGone(vec3f(column.x, 2.2, column.z));
      }
      open *= 1.0 - dark;
    }
    let plinth = length(p.xz - frame.figure.xz) - PLINTH_RADIUS - 0.17;
    open *= 1.0 - 0.6 * exp(-max(plinth, 0.0) / 0.35) * step(abs(p.y - DAIS_HEIGHT), 0.1);
    // Inside the apse the wall is round. In front of it the wall is flat, and so are the blocks at the ends of the steps.
    let apse = APSE_RADIUS - 0.14 - length(p.xz);
    let front = select(1e3, p.z, abs(p.x) > APSE_RADIUS);
    let cheek = select(1e3, cheekDistance(p), p.y < 0.1);
    let wall = min(select(front, apse, p.z < 0.0), cheek);
    open *= 1.0 - 0.45 * exp(-max(wall, 0.0) / 0.4);
  } else if (n.y > -0.5 && p.z < 0.6 && p.y > DAIS_HEIGHT && p.y < ENTABLATURE + 0.1) {
    // Round the apse the wall is dark beside each half column, and a half column is dark
    // where it goes into the wall. Both are dark up under the entablature and down at the foot.
    let off = APSE_RADIUS - length(p.xz);
    if (off < 0.06) {
      for (var i = 0u; i < COLUMN_COUNT; i++) {
        let column = COLUMNS[i];
        let d = length(p.xz - column.xz) - column.w;
        open *= 1.0 - 0.55 * exp(-max(d, 0.0) / 0.16) * step(d, 1.0);
      }
    } else if (off < 0.7) {
      open *= 1.0 - 0.5 * exp(-off / 0.14);
    }
    open *= 1.0 - 0.4 * exp(-max(ENTABLATURE - p.y, 0.0) / 0.3);
    open *= 1.0 - 0.3 * exp(-max(p.y - DAIS_HEIGHT, 0.0) / 0.2);
  }
  return open;
}

/**
 * What a polished floor shows of the apse wall. The eye's ray is turned in the floor and
 * followed to the wall, and the wall is asked what it is there.
 */
fn mirrorWall(p: vec3f, direction: vec3f) -> vec3f {
  let flat = direction.xz;
  let a = dot(flat, flat);
  if (a < 1e-5) {
    return vec3f(0);
  }
  let b = dot(p.xz, flat);
  let c = dot(p.xz, p.xz) - APSE_RADIUS * APSE_RADIUS;
  let root = b * b - a * c;
  if (root < 0.0) {
    return vec3f(0);
  }
  let t = (-b + sqrt(root)) / a;
  let hit = p + direction * t;
  if (t <= 0.0 || hit.z > 0.0 || hit.y < DADO + 0.16 || hit.y > ENTABLATURE - 0.16) {
    return vec3f(0);
  }
  // Only the five bays at the back are onyx.
  let around = atan2(-hit.z, -hit.x) / PI * f32(PILASTER_COUNT) + 0.5;
  let bay = floor(around);
  let within = abs(fract(around) - 0.5);
  if (bay < 2.0 || bay > 6.0 || within > 0.5 - 0.085 * f32(PILASTER_COUNT) / PI) {
    return vec3f(0);
  }
  // A floor is never so flat that what it shows is sharp.
  let normal = -normalize(vec3f(hit.x, 0.0, hit.z));
  let at = Place(hit, vec3f(0.012, 0.0, 0.012), vec3f(0.0, 0.012, 0.0));
  let slab = onyx(at, normal);
  let sun = sunlight();
  let lit = lampLight(hit) * max(dot(normalize(frame.lamp.xyz - hit), normal), 0.0)
          + sun.light * throughArch(hit) * max(dot(sun.direction, normal), 0.0);
  let color = slab.albedo * lit / PI + slab.emission;
  return featherLight(slab, at, -direction, morningFold(hit), color);
}

/**
 * Whether a ray thrown up off the floor reaches the sky. One that heads for the front wall
 * meets it or goes through the arch into the apse, and one from inside the apse reaches the
 * sky only through the arch.
 */
fn reachesSky(p: vec3f, direction: vec3f) -> f32 {
  if (abs(p.x) > FRONT_HALF_WIDTH && direction.x * p.x >= 0.0) {
    return 1.0;
  }
  if (direction.z * p.z >= 0.0) {
    return select(naveOver(p, direction), 0.0, p.z < 0.0);
  }
  let hit = p - direction * (p.z / direction.z);
  let x = abs(hit.x);
  if (p.z > 0.0) {
    return select(0.0, 1.0, x > FRONT_HALF_WIDTH || hit.y > FRONT_TOP + 0.5);
  }
  // Through the arch it is in the nave, for as long as there is one.
  let arch = SPRING + sqrt(max(APSE_RADIUS * APSE_RADIUS - x * x, 0.0));
  return select(0.0, naveOver(hit + direction * 0.01, direction), x < APSE_RADIUS && hit.y < arch);
}

/** The light that comes off a point of the hall, and how much of it is still there. */
fn hallLight(in: HallVertex, at: Place, gone: f32) -> vec4f {
  let p = in.world;
  let toEye = frame.eye.xyz - p;
  let distance = length(toEye);
  let v = toEye / distance;
  if (onLantern(in.material)) {
    return vec4f(lantern(in.material, p, normalize(in.normal), v, at.dx, at.dy), 1.0);
  }
  // Keep the light on the standing apse, including the columns at its mouth.
  let dome = in.material == M_DOME;
  let wall = in.fading == 0u && p.z < 1.1 && p.y > DADO && p.y < SPRING
    && length(p.xz) > APSE_RADIUS - 0.8 && in.material != M_ASHLAR;
  var fold = -1.0;
  if (dome || wall) {
    fold = morningFold(p);
  }
  // It was one white room to begin with, and each shadow leaves more of it as something else.
  var own = 0.0;
  if (in.fading == 0u) {
    if (in.material == M_FLOOR) {
      own = select(1.0, gone, inNave(p));
    } else {
      own = dressed(p);
    }
  }
  var s: Surface;
  if (own > 0.0) {
    s = describe(in.material, at, normalize(in.normal), fold);
  }
  if (own < 1.0) {
    let bare = whiteRoom(in.material, p, normalize(in.normal));
    s.albedo = mix(bare.albedo, s.albedo, own);
    s.normal = normalize(mix(bare.normal, s.normal, own));
    s.emission = mix(bare.emission, s.emission, own);
    s.roughness = mix(bare.roughness, s.roughness, own);
    s.metal = mix(bare.metal, s.metal, own);
    s.open = mix(bare.open, s.open, own);
  }
  s.open *= openness(p, s.normal);

  var color = s.emission + ambientLight(s) + glowLight(s, p) + floorLight(s, p);
  let start = p + normalize(in.normal) * 0.012;
  for (var i = 0; i < 2; i++) {
    let lamp = i == 0;
    let beam = beamAt(p, lamp);
    if (beam.light.r <= 0.0 || dot(s.normal, beam.direction) <= 0.0) {
      continue;
    }
    var seen = 1.0;
    if (!lamp) {
      seen = throughArch(start);
    }
    if (seen > 0.002) {
      seen *= passHall(start, beam, lamp);
      if (seen > 0.002) {
        seen *= passFigure(start, beam, lamp);
      }
      if (lamp && seen > 0.002) {
        seen *= passLedge(start, beam.direction, beam.reach);
        if (seen > 0.002 && in.material == M_FLOOR) {
          seen *= passFront(start, beam.direction, beam.reach);
        }
      }
    }
    color += reflectLight(s, v, beam, seen * select(1.0, 1.0 - smoothstep(0.0, 0.5, gone), in.fading > 0u), lamp);
  }

  if (own > 0.0) {
    color = mix(color, featherLight(s, at, v, fold, color), own);
  }
  if (in.material == M_FLOOR || in.material == M_DAIS) {
    // A polished floor shows the glowing wall, and the sky where nothing stands in the way.
    let r = reflect(-v, s.normal);
    let fresnel = 0.04 + 0.96 * pow(1.0 - max(dot(s.normal, v), 0.0), 5.0);
    let shine = fresnel * max(1.0 - s.roughness * 2.5, 0.0);
    if (shine * own > 0.0) {
      color += mirrorWall(p, r) * shine * own;
    }
    let sky = skyColor(r, 2.0);
    color += sky * reachesSky(p, r) * shine;
    color += airLight(frame.eye.xyz, -v, distance);

    // Morning haze softens the far edge of the terrace into its reflection.
    let lost = smoothstep(mix(0.4, 0.18, frame.sun.w) * TERRACE, TERRACE * 0.92, length(p.xz));
    return vec4f(mix(color, sky + airLight(frame.eye.xyz, -v, SKY_REACH), lost), 1.0);
  }

  color += airLight(frame.eye.xyz, -v, distance);
  return vec4f(color, 1.0);
}

/** The room goes as a shadow falls: the lamp's light leaves it, and past this it thins into the night behind it. */
const FIRST_GONE = 0.3;

fn goneAt(in: HallVertex) -> f32 {
  if (in.fading > 0u || (in.material == M_FLOOR && inNave(in.world))) {
    return naveGone(in.world);
  }
  return 0.0;
}

fn inNave(p: vec3f) -> bool {
  return abs(p.x) < NAVE_HALF_WIDTH && p.z > DAIS_EDGE && p.z < NAVE_LENGTH && frame.nave.x < 1.0;
}

/** How far a point of a wall is outside a door of the usual size, standing at a height. */
fn doorDistance(along: f32, up: f32) -> f32 {
  let d = abs(vec2f(along, up - 1.025)) - vec2f(0.52, 1.025);
  return length(max(d, vec2f(0))) + min(max(d.x, d.y), 0.0);
}

/**
 * The same place, with nothing remembered of it but its shape: the pale paper of the last room,
 * its skirting, its ceiling tiles, and its doors, which are shut and not where they should be.
 */
fn whiteRoom(material: u32, p: vec3f, n: vec3f) -> Surface {
  var s: Surface;
  s.albedo = vec3f(0.78, 0.755, 0.7);
  s.normal = n;
  s.emission = vec3f(0);
  s.roughness = 0.82;
  s.metal = 0.0;
  s.open = 1.0;
  if (material == M_FLOOR) {
    s.albedo = vec3f(0.6, 0.575, 0.52) * (0.86 + 0.2 * noise(p * 90.0) + 0.08 * noise(p * 1.3));
    s.roughness = 0.95;
  } else if (material == M_CEILING) {
    let tile = abs(fract(p.xz / 0.6) - 0.5);
    let gap = smoothstep(0.478, 0.49, max(tile.x, tile.y));
    s.albedo = mix(s.albedo, vec3f(0.5, 0.48, 0.44), gap);
  } else if (material == M_WALL || material == M_PORPHYRY) {
    let side = abs(n.x) > 0.5;
    let along = select(p.x, p.z, side);
    // Pressed stripes, faint enough to be taken for a trick of the light.
    s.albedo *= 1.0 - 0.035 * smoothstep(0.35, 0.65, abs(fract(along / 0.24) - 0.5) * 2.0);
    let skirting = smoothstep(0.004, 0.0, abs(p.y - 0.12));
    s.albedo *= 1.0 - 0.5 * skirting;
    var d = 1e3;
    if (side) {
      let hand = select(0.0, 1.0, n.x > 0.0);
      d = min(d, doorDistance(p.z - 6.2, p.y - hand * 2.3));
      d = min(d, doorDistance(p.z - 10.1, p.y - 5.55 - 1.1 * hand));
      d = min(d, doorDistance(p.z - 2.5, p.y - 7.1 + 1.4 * hand));
    } else {
      d = min(doorDistance(p.x, p.y), doorDistance(p.x - 3.1, p.y - 6.4));
    }
    let frameLine = smoothstep(0.075, 0.07, abs(d - 0.04));
    s.albedo = mix(s.albedo, vec3f(0.7, 0.67, 0.61), step(d, 0.0));
    s.albedo *= mix(1.0, 0.9, frameLine);
    s.open *= 1.0 - 0.75 * smoothstep(0.014, 0.0, abs(d)) - 0.4 * smoothstep(0.012, 0.0, abs(d - 0.115));
  }
  return s;
}

fn drawnHall(in: HallVertex, color: vec3f) -> Drawn {
  let before = in.world - select(vec3f(0.0), frame.lampStep.xyz, onLantern(in.material));
  return Drawn(vec4f(color, 1.0 / in.clip.w),
    moved(in.clip.xy, frame.previousViewProjection * vec4f(before, 1.0)));
}

/** Whatever of the hall is all there. */
@fragment
fn hallFragment(in: HallVertex) -> Drawn {
  return hallSeen(in);
}

fn hallSeen(in: HallVertex) -> Drawn {
  let at = Place(in.world, dpdx(in.world), dpdy(in.world));
  let gone = goneAt(in);
  if (in.fading > 0u && gone > FIRST_GONE) {
    // A discard alone does not stop here: the rest would still be worked out and thrown away.
    discard;
    return Drawn();
  }
  return drawnHall(in, hallLight(in, at, gone).rgb * frame.look.x);
}

/** Whatever is on its way out, which lets through what stands behind it. */
@fragment
fn goingFragment(in: HallVertex) -> @location(0) vec4f {
  let at = Place(in.world, dpdx(in.world), dpdy(in.world));
  let gone = goneAt(in);
  if (gone <= FIRST_GONE || gone >= 0.995) {
    discard;
    return vec4f();
  }
  return vec4f(hallLight(in, at, gone).rgb * frame.look.x, 1.0 - smoothstep(FIRST_GONE, 1.0, gone));
}

/** For settling what is in front before any of it is worked out. */
@fragment
fn unseen() {}
