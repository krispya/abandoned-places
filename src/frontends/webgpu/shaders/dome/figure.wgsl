// The figure: a surface found by walking each eye ray through the blend of its forms' distance fields.

struct FigureVertex {
  @builtin(position) clip: vec4f,
  @location(0) world: vec3f,
}

/** The box the fields fill, stood where the figure stands. */
@vertex
fn figureVertex(@builtin(vertex_index) index: u32) -> FigureVertex {
  // Thirty-six corners of a cube, two triangles a face.
  const CORNERS = array<u32, 36>(
    0, 2, 1, 1, 2, 3, 4, 5, 6, 5, 7, 6,
    0, 1, 4, 1, 5, 4, 2, 6, 3, 3, 6, 7,
    0, 4, 2, 2, 4, 6, 1, 3, 5, 3, 7, 5);
  let corner = CORNERS[index];
  let unit = vec3f(f32(corner & 1u), f32((corner >> 1u) & 1u), f32((corner >> 2u) & 1u));
  let f = mix(frame.boxMin.xyz, frame.boxMax.xyz, unit);
  var out: FigureVertex;
  out.world = frame.figure.xyz + turnFromFigure(f) * frame.figure.w;
  out.clip = frame.viewProjection * vec4f(out.world, 1.0);
  return out;
}

struct FigureOut {
  @location(0) colorDepth: vec4f,
  @location(1) velocity: vec2f,
  @builtin(frag_depth) depth: f32,
  @builtin(sample_mask) samples: u32,
}

/** Which way the surface faces at a point, from readings of the field round it. */
fn figureNormal(f: vec3f, blade: bool, portrait: f32) -> vec3f {
  // The diagonal probes can reach through a leaf or petal and pick up the opposite
  // face. Short symmetric probes keep the normal centred on the lit face.
  if (blade) {
    let h = vec2f(frame.field.y * 0.73, 0.0);
    return normalize(vec3f(
      figureDistance(f + h.xyy) - figureDistance(f - h.xyy),
      figureDistance(f + h.yxy) - figureDistance(f - h.yxy),
      figureDistance(f + h.yyx) - figureDistance(f - h.yyx)));
  }
  let e = mix(frame.field.y * 0.75, PORTRAIT_VOXEL * 0.56, portrait);
  let k = vec2f(1.0, -1.0);
  return normalize(
    k.xyy * figureDistance(f + k.xyy * e) +
    k.yyx * figureDistance(f + k.yyx * e) +
    k.yxy * figureDistance(f + k.yxy * e) +
    k.xxx * figureDistance(f + k.xxx * e));
}

/** How much light a point on the figure sees past the rest of the figure. */
fn passSelf(f: vec3f, direction: vec3f, reach: f32, radius: f32) -> f32 {
  let span = crossBox(f, direction, frame.boxMin.xyz, frame.boxMax.xyz);
  let leave = min(span.y, reach);
  var seen = 1.0;
  var t = 0.004;
  for (var i = 0; i < 40; i++) {
    let d = figureDistance(f + direction * t);
    let cone = radius * t + 0.0025;
    seen = min(seen, d / cone);
    if (seen < -1.0) {
      break;
    }
    t += clamp(d * 0.75, 0.004, 0.08);
    if (t > leave) {
      break;
    }
  }
  seen = clamp(seen, -1.0, 1.0);
  return 0.25 * (1.0 + seen) * (1.0 + seen) * (2.0 - seen);
}

/** How far along a ray the figure's box begins and ends, in heights of the figure. */
fn boxSpan(origin: vec3f, direction: vec3f) -> vec2f {
  let span = crossBox(origin, direction, frame.boxMin.xyz + frame.field.y, frame.boxMax.xyz - frame.field.y);
  return vec2f(max(span.x, 0.0), span.y);
}

/** While it is between forms the field is steeper than a true distance, and is walked with more care. */
fn careTaken() -> f32 {
  return mix(0.9, 0.55, frame.figureTurn.z);
}

/** Nothing is known of a tile that the box does not reach the middle of. */
const PAST = 1e3;

/**
 * How far every ray through one tile of the screen can go before any of them could meet the
 * figure. One ray goes ahead for all of them, as wide as the tile.
 */
@fragment
fn aheadFragment(in: FigureVertex) -> @location(0) vec4f {
  let origin = toFigure(frame.eye.xyz);
  let direction = turnToFigure(normalize(in.world - frame.eye.xyz));
  // From the middle of a tile to its corner, and a pixel over.
  let wide = frame.viewport.z * (0.7072 * f32(TILE_PIXELS) + 1.0);
  let span = crossBox(origin, direction, frame.boxMin.xyz, frame.boxMax.xyz);
  // The rays round it can come to the box before it does, or after it has left.
  var t = max(max(span.x, 0.0) * 0.97 - 0.03, 0.0);
  let leave = span.y * 1.03 + 0.03;
  let care = careTaken();
  for (var i = 0; i < 96; i++) {
    let clear = figureDistance(origin + direction * t) - t * wide;
    if (clear < 0.0015) {
      return vec4f(t, 0.0, 0.0, 0.0);
    }
    t += clear * care;
    if (t > leave) {
      return vec4f(PAST, 0.0, 0.0, 0.0);
    }
  }
  return vec4f(t, 0.0, 0.0, 0.0);
}

/** What an eye ray meets: its light, how far along the ray in metres, and the samples of the pixel it covers. */
struct FigureSeen {
  color: vec3f,
  away: f32,
  samples: u32,
}

fn drawnFigure(in: FigureVertex, seen: FigureSeen) -> FigureOut {
  let p = frame.eye.xyz + normalize(in.world - frame.eye.xyz) * seen.away;
  let clip = frame.viewProjection * vec4f(p, 1.0);
  return FigureOut(vec4f(seen.color, clip.w),
    moved(in.clip.xy, frame.previousViewProjection * vec4f(p, 1.0)), clip.z / clip.w, seen.samples);
}

@fragment
fn figureFragment(in: FigureVertex) -> FigureOut {
  return drawnFigure(in, figureSeen(in));
}

fn figureSeen(in: FigureVertex) -> FigureSeen {
  let height = frame.figure.w;
  let ray = normalize(in.world - frame.eye.xyz);
  let origin = toFigure(frame.eye.xyz);
  let direction = turnToFigure(ray);
  let span = boxSpan(origin, direction);
  let ahead = textureLoad(aheadTexture, vec2u(in.clip.xy) / TILE_PIXELS, 0).r;
  if (span.y <= span.x || ahead >= PAST) {
    // A discard alone does not stop here: the rest would still be worked out and thrown away.
    discard;
    return FigureSeen();
  }

  // One pixel's worth of the figure at a distance of one, in the figure's own measure.
  let pixel = frame.viewport.z;
  let care = careTaken();
  var t = max(span.x, ahead);
  var hit = false;
  // The nearest the ray came to the surface, as a share of a pixel, and where.
  var grazed = 1e3;
  var grazedAt = t;
  // How much of the stone is the second form, where the walk ends and where it came nearest.
  var second = 0.0;
  var grazedSecond = 0.0;
  for (var i = 0; i < 150; i++) {
    let surface = figureSurface(origin + direction * t);
    let d = surface.x;
    second = surface.y;
    let size = max(t * pixel, 1e-5);
    if (d < size * 0.5) {
      hit = true;
      break;
    }
    if (d / size < grazed) {
      grazed = d / size;
      grazedAt = t;
      grazedSecond = second;
    }
    t += max(d * care, size * 0.25);
    if (t > span.y) {
      break;
    }
  }
  // A ray that only brushed past still covers part of its pixel, which softens the outline.
  var samples = 0xffffffffu;
  if (!hit) {
    var cover = clamp(1.0 - grazed, 0.0, 1.0);
    // While the figure is between forms its field says where the stone is and too little of
    // how far off, so how near the ray came is worked out again from how fast the field rises there.
    if (cover > 0.0 && frame.figureTurn.z > 0.0) {
      let near = origin + direction * grazedAt;
      let e = frame.field.y * 0.75;
      let k = vec2f(1.0, -1.0);
      let rising = length(
        k.xyy * figureDistance(near + k.xyy * e) +
        k.yyx * figureDistance(near + k.yyx * e) +
        k.yxy * figureDistance(near + k.yxy * e) +
        k.xxx * figureDistance(near + k.xxx * e)) / (4.0 * e);
      cover = clamp(1.0 - grazed / max(rising, 0.05), 0.0, 1.0);
    }
    let count = u32(cover * frame.viewport.w + 0.5);
    if (count == 0u) {
      discard;
      return FigureSeen();
    }
    samples = (1u << count) - 1u;
    t = grazedAt;
    second = grazedSecond;
  }

  let f = origin + direction * t;
  let p = frame.eye.xyz + ray * (t * height);
  let taken = max(takenAt(f), 0.0);
  let leg = min(u32(taken), FORMS - 2u);
  let w = changeAt(f, taken - f32(leg));
  let rose = select(0.0, 1.0 - second, leg == ROSE) + select(0.0, second, leg + 1u == ROSE);
  // Only the receding form softens. Freshly exposed stone keeps its carved surface.
  let wax = (1.0 - second) * smoothstep(0.02, 0.36, w) * (1.0 - smoothstep(0.68, 0.98, w));

  var flower = f;
  var flowering = rose;
  if (leg == ROSE) {
    let fall = veilPhase(roseStage(), w);
    flower = fallingBloom(f, fall).xyz;
    // The last blush trails down the folds after the petals have passed.
    let trail = 1.0 - smoothstep(0.15, 0.35, length(flower - BLOOM_HEART));
    flowering += 0.46 * second * trail * smoothstep(0.25, 0.49, fall);
    flowering *= 1.0 - smoothstep(0.35, 0.75, fall + 0.18 * (f.y - 0.58));
  } else if (leg + 1u == ROSE) {
    flower = bloomPoint(f, roseStage());
  }

  // Work in the unfolded flower so the veins stay with the petals as they turn and fall.
  let stemToTip = flower - BUD_HIP;
  let radius = length(stemToTip);
  let face = dot(stemToTip, BUD_FACE);
  var tissue = 0.0;
  if (rose > 0.0 && radius < PETAL_REACH) {
    tissue = rose * flowering * smoothstep(0.075, 0.15, radius) * smoothstep(-0.085, -0.027, face)
      * (1.0 - smoothstep(0.008, 0.024, shapeAt(PETALS, flower, false)));
  }
  // The leaves clear the stalk below the neck. Let their softer surface
  // subside into the stone again as they fold into the robe.
  let leaf = rose * (1.0 - tissue) * smoothstep(0.055, 0.145, length(f.xz))
    * smoothstep(0.075, 0.125, f.y) * (1.0 - smoothstep(0.53, 0.575, f.y));
  let blade = max(leaf, tissue);
  let portrait = select(0.0, portraitWeight(f) * second, leg + 1u == WOMAN);
  var n = figureNormal(f, blade > 0.0, portrait);

  // Stone, with the grain of something cut by hand.
  // The figure has no map of its own, so the photographs are laid along its own three axes,
  // and one pixel of the screen is taken to cover the same of it in every direction.
  let across = normalize(cross(n, vec3f(0.31, 0.9, 0.3)));
  let covers = max(t * pixel, 1e-5);
  let marble = stoneAt(S_MARBLE, f * 1.9, n, across * covers * 1.9, cross(n, across) * covers * 1.9);
  let pitted = stoneAt(S_LIMESTONE, f * 2.7 + 0.37, n, across * covers * 2.7, cross(n, across) * covers * 2.7);
  let grain = fbm(f * 34.0);
  let cloud = fbm(f * 5.0 + 11.0);
  var stone = mix(vec3f(0.69, 0.64, 0.57), vec3f(0.82, 0.79, 0.73), cloud) * (0.9 + 0.2 * grain);
  stone *= mix(vec3f(1), grainOf(marble), 0.75) * mix(1.0, toneOf(pitted), 0.5);

  var s: Surface;
  s.roughness = mix(0.5, 0.34, clamp(taken, 0.0, 1.0));
  s.metal = 0.0;
  s.emission = vec3f(0);
  // How open the point is: the field a little way out along the normal, against how far out that is.
  var open = 1.0;
  for (var i = 1; i <= 4; i++) {
    let reach = 0.012 * f32(i) * f32(i);
    let d = figureDistance(f + n * reach);
    open -= max(reach - d, 0.0) / reach * 0.24;
  }
  s.open = clamp(open, 0.0, 1.0);
  // Resting on the plinth.
  s.open *= mix(0.45, 1.0, smoothstep(0.0, 0.07, f.y));
  s.albedo = stone;
  var veinShade = 0.0;
  if (leaf > 0.0) {
    // A ray just through a blade clears the thin skin but stays inside its veins.
    veinShade = 1.0 - smoothstep(0.001, 0.0038, figureDistance(f - n * 0.011));
    s.albedo *= 1.0 - 0.29 * leaf * veinShade;
  }

  let rim = smoothstep(0.145, 0.245, radius);
  var lip = 0.0;
  if (tissue > 0.0) {
    // A fan of fine fibres. Fade the smallest marks before they become subpixel.
    let fan = stemToTip / max(radius, 0.075);
    // A short step along the fibre leaves the sheet at its free edge.
    lip = smoothstep(0.008, 0.014, shapeAt(PETALS, flower + 0.013 * fan, false));
    let warp = noise(fan * 4.0 + radius * 12.0);
    let fibre = noise(fan * 79.0 + warp * 2.0) - 0.5;
    let vein = 1.0 - smoothstep(0.0, 0.115, abs(noise(fan * 17.0 + warp) - 0.5));
    let fine = 1.0 - smoothstep(0.001, 0.004, covers);
    let pattern = 0.955 + 0.075 * warp + fine * (0.185 * fibre + 0.08 * vein);
    s.albedo = mix(stone, vec3f(0.77, 0.74, 0.7) * pattern, 0.82 * tissue);
  }

  // A film of wax fills the tool marks and catches the moving lamp in long highlights.
  n = normalize(n + (pitted.lean * 0.7 + marble.lean * 0.3) * (1.0 - 0.88 * wax) * (1.0 - 0.88 * blade));
  s.normal = turnFromFigure(n);
  s.roughness = mix(s.roughness + 0.25 * (pitted.roughness - 0.5), 0.26, wax);
  s.roughness = mix(s.roughness, mix(0.58, 0.47, leaf), blade);

  let v = -ray;
  // A soft sheen when a leaf or petal is nearly edge-on.
  let grazing = 1.0 - abs(dot(v, s.normal));
  let sheen = blade * (0.23 + 2.0 * grazing * grazing);
  var color = ambientLight(s) * (2.0 - frame.sun.w + sheen) + glowLight(s, p) * FIGURE_GLOW + floorLight(s, p);

  // The stone probe can land in a neighbouring petal. For petals estimate
  // transmission from their taper and how sheltered they are in the bloom.
  var thin = 0.0;
  if (blade < 1.0) {
    let through = 0.035 + 0.025 * wax;
    thin = clamp((figureDistance(f - n * through) + through) / through, 0.0, 1.0);
  }
  let passing = vec3f(0.75, 0.5, 0.36);
  let bloom = 1.0 - smoothstep(0.16, 0.34, length(flower - BLOOM_HEART));
  let spill = flowering * max(bloom * (1.0 - leaf), 0.73 * tissue);
  for (var i = 0; i < 2; i++) {
    let lamp = i == 0;
    var beam = beamAt(p, lamp);
    if (beam.light.r <= 0.0) {
      continue;
    }
    let lf = turnToFigure(beam.direction);
    var seen = 0.0;
    if (dot(n, lf) > -0.2) {
      seen = passHall(p + s.normal * 0.02, beam, lamp);
      if (seen > 0.002) {
        seen *= passSelf(f + n * 0.003, lf, beam.reach / height, beam.radius);
      }
    }
    // A pool of rose light travels with the lamp. The sky still fills the shadows.
    if (lamp && spill > 0.0) {
      let blush = ROSE_LIGHT * beam.light.r;
      let wrap = max(dot(s.normal, beam.direction) * 0.5 + 0.5, 0.0);
      let scatter = (0.012 + 0.035 * wrap) * (0.1 + 0.9 * s.open) * (1.0 - 0.42 * rim);
      color += s.albedo * blush * spill * scatter;
      beam.light = mix(beam.light, blush, spill * (0.84 - 0.43 * lip));
    }
    color += reflectLight(s, v, beam, seen, lamp);
    let back = max(dot(-s.normal, beam.direction), 0.0) * 0.6 + 0.12;
    let stoneLight = passing * thin * thin * back * (0.09 + 0.17 * wax) * mix(1.0, seen, 0.5);
    let petalLight = (0.009 + 0.088 * back + 0.014 * lip + 0.012 * grazing * grazing)
      * (0.2 + 0.8 * rim) * (0.28 + 0.72 * s.open);
    let leafLight = (0.008 + 0.113 * back) * s.open * (1.0 - 0.54 * veinShade);
    let transmitted = mix(stoneLight, vec3f(petalLight), tissue);
    color += s.albedo * beam.light * mix(transmitted, vec3f(leafLight), leaf);
  }

  color += airLight(frame.eye.xyz, ray, t * height);

  return FigureSeen(color * frame.look.x, t * height, samples);
}
