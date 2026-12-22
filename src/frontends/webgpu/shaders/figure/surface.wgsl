// The figure in the room: found by walking each eye ray through its field, and lit by the same
// panels, lamps and bounced light as everything else.

override MARCH_STEPS: i32 = 150;
override SHADE_STEPS: i32 = 40;
override SAMPLES: u32 = 1;

/** The colour the lamplight takes where it passes through the petals. */
const ROSE_LIGHT = vec3f(1.0, 0.12, 0.26);

struct FigureVertex {
  @builtin(position) clip: vec4f,
  @location(0) world: vec3f,
}

/** The box the fields fill, stood where the figure stands. */
@vertex
fn vsFigure(@builtin(vertex_index) index: u32) -> FigureVertex {
  // Thirty-six corners of a cube, two triangles a face.
  const CORNERS = array<u32, 36>(
    0, 2, 1, 1, 2, 3, 4, 5, 6, 5, 7, 6,
    0, 1, 4, 1, 5, 4, 2, 6, 3, 3, 6, 7,
    0, 4, 2, 2, 4, 6, 1, 3, 5, 3, 7, 5);
  let corner = CORNERS[index];
  let unit = vec3f(f32(corner & 1u), f32((corner >> 1u) & 1u), f32((corner >> 2u) & 1u));
  let f = mix(figure.boxMin.xyz, figure.boxMax.xyz, unit);
  var out: FigureVertex;
  out.world = figure.place.xyz + turnFromFigure(f) * figure.place.w;
  out.clip = frame.viewProj * vec4f(out.world, 1.0);
  return out;
}

struct FigureOut {
  @location(0) colorDepth: vec4f,
  @location(1) velocity: vec2f,
  @builtin(frag_depth) depth: f32,
  @builtin(sample_mask) samples: u32,
}

/** How fast the field rises round a point, and which way. */
fn fieldRise(f: vec3f, e: f32) -> vec3f {
  let k = vec2f(1.0, -1.0);
  return (k.xyy * figureDistance(f + k.xyy * e) +
    k.yyx * figureDistance(f + k.yyx * e) +
    k.yxy * figureDistance(f + k.yxy * e) +
    k.xxx * figureDistance(f + k.xxx * e)) / (4.0 * e);
}

/** Which way the surface faces at a point. */
fn figureNormal(f: vec3f, blade: bool) -> vec3f {
  // The diagonal probes can reach through a leaf or petal and pick up the opposite
  // face. Short symmetric probes keep the normal centred on the lit face.
  if (blade) {
    let h = vec2f(figure.field.y * 0.73, 0.0);
    return normalize(vec3f(
      figureDistance(f + h.xyy) - figureDistance(f - h.xyy),
      figureDistance(f + h.yxy) - figureDistance(f - h.yxy),
      figureDistance(f + h.yyx) - figureDistance(f - h.yyx)));
  }
  return normalize(fieldRise(f, figure.field.y * 0.75));
}

/** How much of a light this wide a point of the figure sees past the rest of the figure. */
fn passSelf(f: vec3f, direction: vec3f, reach: f32, radius: f32) -> f32 {
  let span = crossBox(f, direction, figure.boxMin.xyz, figure.boxMax.xyz);
  let leave = min(span.y, reach);
  var seen = 1.0;
  var t = 0.004;
  for (var i = 0; i < SHADE_STEPS; i++) {
    let d = figureDistance(f + direction * t);
    seen = min(seen, d / (radius * t + 0.0025));
    if (seen < -1.0) { break; }
    t += clamp(d * 0.75, 0.16 / f32(SHADE_STEPS), 3.2 / f32(SHADE_STEPS));
    if (t > leave) { break; }
  }
  seen = clamp(seen, -1.0, 1.0);
  return 0.25 * (1.0 + seen) * (1.0 + seen) * (2.0 - seen);
}

/** What an eye ray meets: its light, how far along the ray in metres, and the samples of the pixel it covers. */
struct FigureSeen {
  color: vec3f,
  away: f32,
  samples: u32,
}

fn figureSeen(in: FigureVertex) -> FigureSeen {
  let height = figure.place.w;
  let eye = frame.cameraPos.xyz;
  let ray = normalize(in.world - eye);
  let origin = toFigure(eye);
  let direction = turnToFigure(ray);
  let span = crossBox(origin, direction, figure.boxMin.xyz + figure.field.y, figure.boxMax.xyz - figure.field.y);
  // A discard alone does not stop here: the rest would still be worked out and thrown away.
  if (span.y <= max(span.x, 0.0)) { discard; return FigureSeen(); }

  // The angle one pixel covers.
  let pixel = figure.field.z;
  // While it is between forms the field is steeper than a true distance, and is walked with more care.
  let care = mix(0.9, 0.55, figure.turn.z);
  var t = max(span.x, 0.0);
  var hit = false;
  // The nearest the ray came to the surface, as a share of a pixel, and where.
  var grazed = 1e3;
  var grazedAt = t;
  // How much of the stone is the second form, where the walk ends and where it came nearest.
  var second = 0.0;
  var grazedSecond = 0.0;
  for (var i = 0; i < MARCH_STEPS; i++) {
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
    if (t > span.y) { break; }
  }
  // A ray that only brushed past still covers part of its pixel, which softens the outline.
  var samples = 0xffffffffu;
  if (!hit) {
    var cover = clamp(1.0 - grazed, 0.0, 1.0);
    if (cover > 0.0 && figure.turn.z > 0.0) {
      // Between forms the field says where the stone is and too little of how far off, so how
      // near the ray came is worked out again from how fast the field rises there.
      let rising = length(fieldRise(origin + direction * grazedAt, figure.field.y * 0.75));
      cover = clamp(1.0 - grazed / max(rising, 0.05), 0.0, 1.0);
    }
    let count = u32(cover * f32(SAMPLES) + 0.5);
    if (count == 0u) { discard; return FigureSeen(); }
    samples = (1u << count) - 1u;
    t = grazedAt;
    second = grazedSecond;
  }

  let f = origin + direction * t;
  let p = eye + ray * (t * height);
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
  } else {
    flower = bloomPoint(f, roseStage());
  }

  // Work in the unfolded flower so the colour stays with the petals as they turn and fall.
  let stemToTip = flower - BUD_HIP;
  let radius = length(stemToTip);
  var tissue = 0.0;
  if (rose > 0.0 && radius < PETAL_REACH) {
    tissue = rose * flowering * smoothstep(0.075, 0.15, radius)
      * smoothstep(-0.085, -0.027, dot(stemToTip, BUD_FACE))
      * (1.0 - smoothstep(0.008, 0.024, shapeAt(PETALS, flower, false)));
  }
  // The leaves clear the stalk below the neck.
  let leaf = rose * (1.0 - tissue) * smoothstep(0.055, 0.145, length(f.xz))
    * smoothstep(0.075, 0.125, f.y) * (1.0 - smoothstep(0.53, 0.575, f.y));
  let blade = max(leaf, tissue);
  let facing = figureNormal(f, blade > 0.0);
  let n = turnFromFigure(facing);

  // Pale stone, clouded and a little worn.
  let cloud = fbm(f * 5.0 + 11.0);
  let grain = fbm(f * 34.0);
  let vein = 1.0 - smoothstep(0.0, 0.05, abs(fbm(f * 3.1 + 2.0 * cloud) - 0.5));
  var albedo = mix(vec3f(0.6, 0.56, 0.5), vec3f(0.76, 0.73, 0.68), cloud) * (0.86 + 0.28 * grain);
  albedo *= 1.0 - 0.16 * vein * (1.0 - blade);
  let rough = mix(mix(0.52, 0.27, wax), 0.55, blade);

  // How open the point is: the field a little way out along the normal, against how far out that is.
  var open = 1.0;
  for (var i = 1; i <= 4; i++) {
    let reach = 0.012 * f32(i) * f32(i);
    open -= max(reach - figureDistance(f + facing * reach), 0.0) / reach * 0.24;
  }
  open = clamp(open, 0.0, 1.0) * mix(0.45, 1.0, smoothstep(0.0, 0.07, f.y));

  let bloom = 1.0 - smoothstep(0.16, 0.34, length(flower - BLOOM_HEART));
  let blush = clamp(flowering * max(bloom * (1.0 - leaf), 0.73 * tissue), 0.0, 1.0);
  let stained = mix(vec3f(1.0), ROSE_LIGHT, 0.84 * blush);

  let depth = -2.0 * CELL - p.z;
  let officeSide = 1.0 - smoothstep(-WALL_THICKNESS, WALL_THICKNESS, depth);
  let roomPower = mix(frame.anteroom.x, 1.0, officeSide);
  let v = -ray;
  let nov = clamp(dot(n, v), 1e-3, 1.0);
  let f0 = vec3f(0.04);
  let home = vec2i(floor(p.xz / CELL));

  let ambient = diffuseBounce(p, n, roomPower * bounce(p.xz).rgb * (1.0 - 0.13 * n.y));
  // Petals and thin edges are lit from the far side too.
  let edge = 1.0 - nov;
  var color = albedo * ambient * open * mix(vec3f(1.0), stained, 0.6)
    + ambient * envBrdfApprox(f0, rough, nov) * open * (1.0 + blade * edge);

  let slot = home & vec2i(GRID_SIZE - 1);
  let listed = lightLists[slot.y * GRID_SIZE + slot.x];
  var cursor = listed >> 5u;
  for (var i = 0u; i < (listed & 31u); i++) {
    let head = lightLists[cursor];
    let walls = cursor + 1u;
    cursor = walls + ((head >> 8u) & 31u);
    let index = home + vec2i(i32(head & 15u), i32((head >> 4u) & 15u)) - 8;
    let cell = cellAt(index);
    if (cell.panel.w < 0.5) { continue; }
    let xz = (vec2f(index) + 0.5) * CELL;
    let q = vec3f(xz.x, cell.ambient.w - 0.008, xz.y);
    let d = length(p - q);
    let reach = max(7.2, q.y + 3.2);
    if (q.y <= p.y || d >= reach) { continue; }
    let strength = listedLight(p, q, home, walls, cursor);
    if (strength <= 0.0) { continue; }
    let light = RectLight(vec4f(q, 1), vec4f(PANEL_HALF_SIZE, 0, 0, 0), vec4f(0, 0, PANEL_HALF_SIZE, 0),
      vec4f(0, -1, 0, 0), cell.panel);
    let form = rectFormFactor(p, light);
    let ff = rectDiffuse(n, form);
    let incident = radiance(index, cell) * panelPower(cell, roomPower, roomPower) * strength
      * (1.0 - smoothstep(reach - 1.7, reach, d));
    let toward = (q - p) / d;
    // Only the panel that throws its shadow is worth walking to. The rest are taken as open sky is.
    var seen = open;
    if (figure.light.w > 0.0 && distance(figure.light.xz, q.xz) < 0.5) {
      seen = 0.0;
      if (dot(n, toward) > -0.25) {
        seen = passSelf(f + facing * 0.003, turnToFigure(toward), d / height, figure.light.w / d);
      }
    }
    color += albedo * incident * ff * seen * stained;
    color += incident * seen * rectSpecular(p, n, v, rough, f0, light, ff);
    let back = max(dot(-n, toward), 0.0) * 0.6 + 0.12;
    color += albedo * incident * stained * blade * back * 0.1 * open;
  }
  for (var i = 0; i < LAMPS; i++) {
    let lamp = frame.lamps[i];
    if (lamp.w <= 0.0) { break; }
    let e = lampLight(p, n, lamp.xyz, frame.lampAxes[i].xyz, frame.lampGlows[i].rgb) * lamp.w;
    if (e.r <= 0.0005) { continue; }
    color += albedo * e * wallsBetween(p, lamp.xyz, false, LAMP_WIDTH) * open * stained;
  }

  let away = t * height;
  color = mix(HALL_FOG * roomPower, color, rangeFade(away)) * frame.params.x;
  return FigureSeen(color, away, samples);
}

fn drawnFigure(in: FigureVertex, seen: FigureSeen) -> FigureOut {
  let p = frame.cameraPos.xyz + normalize(in.world - frame.cameraPos.xyz) * seen.away;
  let clip = frame.viewProj * vec4f(p, 1.0);
  var out: FigureOut;
  out.colorDepth = vec4f(seen.color, clip.w);
  out.velocity = motionVector(in.clip.xy, frame.previousViewProj * vec4f(p, 1.0));
  out.depth = clip.z / clip.w;
  out.samples = seen.samples;
  return out;
}

@fragment
fn fsFigure(in: FigureVertex) -> FigureOut {
  return drawnFigure(in, figureSeen(in));
}

// The figure takes so much working out that a pass with four samples a pixel has no room left
// for it. There it is worked out beforehand, once for each pixel, and what goes in with
// everything else is its box with that laid on it.

@group(1) @binding(10) var figureLaid: texture_2d<f32>;
/** How far along its ray each pixel of the figure is, in metres, and the samples it covers. */
@group(1) @binding(11) var figureShape: texture_2d<f32>;

struct FigureApart {
  @location(0) color: vec4f,
  @location(1) shape: vec4f,
}

@fragment
fn fsFigureApart(in: FigureVertex) -> FigureApart {
  let seen = figureSeen(in);
  return FigureApart(vec4f(seen.color, 1.0), vec4f(seen.away, f32(seen.samples & 0xfu), 0.0, 0.0));
}

@fragment
fn fsFigureLaid(in: FigureVertex) -> FigureOut {
  let pixel = vec2i(in.clip.xy);
  let shape = textureLoad(figureShape, pixel, 0);
  if (shape.y == 0.0) {
    discard;
    return FigureOut();
  }
  return drawnFigure(in, FigureSeen(textureLoad(figureLaid, pixel, 0).rgb, shape.x, u32(shape.y)));
}

// ---------------------------------------------------------------- its shadow

/** How far its shadow is looked for over the floor, in metres. */
const SHADOW_SPAN = 4.2;

struct ShadowVertex {
  @builtin(position) clip: vec4f,
  @location(0) world: vec3f,
}

@vertex
fn vsFigureShadow(@builtin(vertex_index) index: u32) -> ShadowVertex {
  let corner = vec2f(f32(index & 1u), f32(index >> 1u)) * 2.0 - 1.0;
  var out: ShadowVertex;
  out.world = vec3f(figure.place.x + corner.x * SHADOW_SPAN, 0.006, figure.place.z + corner.y * SHADOW_SPAN);
  out.clip = frame.viewProj * vec4f(out.world, 1.0);
  return out;
}

/**
 * The shadow it throws on the floor, which is not its own: it is of the form that comes next.
 * The result darkens what has been drawn already.
 */
@fragment
fn fsFigureShadow(in: ShadowVertex) -> @location(0) vec4f {
  let p = in.world;
  let q = figure.light.xyz;
  let d = distance(p, q);
  let toward = (q - p) / d;
  let origin = toFigure(p);
  let direction = turnToFigure(toward);
  let span = crossBox(origin, direction, figure.boxMin.xyz, figure.boxMax.xyz);
  if (span.y <= max(span.x, 0.0)) { discard; return vec4f(); }
  let walls = wallsBetween(p, q, false, PANEL_HALF_SIZE);
  if (walls <= 0.0) { discard; return vec4f(); }
  let radius = figure.light.w / d;
  var seen = 1.0;
  var t = max(span.x, 0.0) + 0.002;
  for (var i = 0; i < SHADE_STEPS; i++) {
    let near = figureDistanceWide(origin + direction * t, figure.turn.w);
    seen = min(seen, near / (radius * t + 0.004));
    if (seen < -1.0) { break; }
    t += clamp(near * 0.75, 0.3 / f32(SHADE_STEPS), 4.0 / f32(SHADE_STEPS));
    if (t > span.y) { break; }
  }
  seen = clamp(seen, -1.0, 1.0);
  let past = 0.25 * (1.0 + seen) * (1.0 + seen) * (2.0 - seen);
  let edge = 1.0 - smoothstep(0.75, 1.0, length(p.xz - figure.place.xz) / SHADOW_SPAN);
  return vec4f(0.0, 0.0, 0.0, 0.72 * (1.0 - past) * edge * walls);
}
