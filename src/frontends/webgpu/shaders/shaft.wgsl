// The passage the walk begins in: a corridor stood on its end, cut through every wall in its way.
// The only light is what comes up through the hole in the corner of the office. It has a program
// of its own. As one more branch of the scene's, it slowed down everything else in the game.

// Fine marks average out before they get smaller than a pixel. On the way past they
// would crawl and flicker otherwise.
fn shaftMarks(p: vec2f, footprint: f32) -> f32 {
  return mix(mottling(p), 0.5, smoothstep(0.35, 0.95, footprint));
}

// Stains with no grain to them. Each finer layer is turned, or the squares of the noise line up.
fn shaftDamp(p: vec2f, footprint: f32) -> f32 {
  let q = vec2f(0.8 * p.x - 0.6 * p.y, 0.6 * p.x + 0.8 * p.y);
  let r = vec2f(0.28 * p.x - 0.96 * p.y, 0.96 * p.x + 0.28 * p.y);
  return 0.5 * mottling(p * 2.3) + 0.31 * shaftMarks(q * 6.1, footprint * 6.1)
    + 0.19 * shaftMarks(r * 19.0, footprint * 19.0);
}

// The office's own print. The boards behind it have bowed, so the stripes wander
// a little, and never by more than their own width.
fn shaftPrint(uv: vec2f, swell: f32) -> f32 {
  let warp = 0.05 * sin(uv.y * 2.1 + 1.3 * uv.x) + 0.055 * (swell - 0.5);
  return wallpaperPattern(uv + vec2f(warp, 0.02 * sin(uv.x * 4.2)));
}

fn shaftPaper(uv: vec2f, footprint: f32, scan: vec3f, swell: f32, print: f32) -> vec3f {
  let streaks = shaftMarks(uv * vec2f(28.0, 1.8), footprint * 28.0);
  let blotch = shaftMarks(uv * 6.0, footprint * 6.0);
  let stain = smoothstep(0.47, 0.88, 0.5 * swell + 0.25 * streaks + 0.25 * blotch);
  let fresh = material.average.rgb * vec3f(1.04, 1.075, 1.24);
  let worn = mix(fresh, scan, 0.35) * material.tint.rgb;
  return worn * (1.0 + (print - 1.0) * 1.15) * mix(vec3f(1.0), vec3f(0.5, 0.39, 0.27), stain);
}

fn shaftAlbedo(kind: i32, uv: vec2f, footprint: f32, scan: vec3f, swell: f32, print: f32) -> vec3f {
  if (kind == 0) { return shaftPaper(uv, footprint, scan, swell, print); }
  if (kind == 7) {
    // Papered down to the skirting, which casts a line of shadow on the floor and under its lip.
    let paper = shaftPaper(uv, footprint, scan, swell, print);
    let blur = 0.002 + footprint;
    let lip = 1.0 - smoothstep(0.0, 0.006 + blur, abs(uv.y - 0.094));
    let trim = vec3f(0.27, 0.205, 0.14) * (0.8 + 0.5 * smoothstep(0.075, 0.088, uv.y));
    return mix(trim, paper, smoothstep(0.09 - blur, 0.09 + blur, uv.y)) * (1.0 - 0.45 * lip);
  }
  let grit = shaftMarks(uv * 170.0, footprint * 170.0);
  let lump = shaftMarks(uv * 38.0, footprint * 38.0);
  switch kind {
    case 1: {
      // Where the print tore away, a grey-brown ply with paler scuffs along the tear.
      let ply = shaftMarks(uv * vec2f(9.0, 60.0), footprint * 60.0);
      return mix(vec3f(0.36, 0.27, 0.17), vec3f(0.62, 0.52, 0.37), 0.55 * ply + 0.45 * lump) * (0.82 + 0.3 * grit);
    }
    case 2: {
      // The core of a plasterboard: chalk that breaks in crumbs, between two brown faces.
      let face = 1.0 - smoothstep(0.0015, 0.0025 + footprint, min(uv.y, 0.028 - uv.y));
      let chalk = vec3f(0.76, 0.73, 0.66) * (0.66 + 0.26 * lump + 0.22 * grit);
      return mix(chalk, vec3f(0.33, 0.24, 0.15), 0.8 * face * min(1.0, 0.0025 / max(footprint, 0.0025)));
    }
    case 3: {
      // Softwood. The end grain has its own stretch of the axis, below zero.
      if (uv.x < -4.0) {
        let ring = shaftMarks(vec2f(length(uv + vec2f(9.03, 0.05)) * 170.0, 1.0), footprint * 170.0);
        return mix(vec3f(0.56, 0.37, 0.18), vec3f(0.3, 0.17, 0.075), ring) * (0.85 + 0.3 * grit);
      }
      let bend = 0.01 * mottling(uv * vec2f(4.0, 1.1));
      let grain = shaftMarks(vec2f((uv.x + bend) * 150.0, uv.y * 3.0), footprint * 150.0);
      let board = shaftMarks(uv * vec2f(12.0, 0.8), footprint * 12.0);
      return mix(vec3f(0.58, 0.39, 0.2), vec3f(0.33, 0.19, 0.085), 0.6 * grain + 0.4 * board);
    }
    case 4: {
      // Mineral wool, gone brown where the air has been getting in.
      let tuft = shaftMarks(uv * vec2f(24.0, 90.0), footprint * 90.0);
      let clump = shaftMarks(uv * 13.0, footprint * 13.0);
      return mix(vec3f(0.24, 0.15, 0.05), vec3f(0.66, 0.46, 0.16), 0.5 * tuft + 0.5 * clump) * (0.7 + 0.4 * lump);
    }
    case 5: {
      // Poured concrete, with the stones showing where it broke.
      let stone = smoothstep(0.52, 0.72, lump);
      return mix(vec3f(0.3, 0.285, 0.255), vec3f(0.47, 0.44, 0.39), stone) * (0.7 + 0.5 * grit);
    }
    case 8: {
      // The office carpet, scuffed down the middle where a corridor is walked.
      let soil = shaftDamp(uv, footprint);
      let track = exp(-14.0 * uv.y * uv.y);
      let worn = mix(vec3f(0.56, 0.44, 0.25), vec3f(0.35, 0.26, 0.14), smoothstep(0.35, 0.8, soil + 0.09 * track));
      return worn * (0.72 + 0.34 * grit + 0.22 * lump);
    }
    case 9: {
      // Ceiling tiles in their grid, and every so often a light that no longer works.
      let tile = vec2f(uv.x / 0.6, uv.y / 0.6 + 0.5);
      let edge = min(abs(fract(tile.x + 0.5) - 0.5), abs(fract(tile.y + 0.5) - 0.5)) * 0.6;
      let bar = 1.0 - smoothstep(0.011, 0.013 + footprint, edge);
      let groove = 1.0 - smoothstep(0.0, 0.004 + footprint, abs(edge - 0.014));
      let row = floor(tile.x);
      let lamp = select(0.0, 1.0, fract(row * 0.25) < 0.2 && floor(tile.y) == 0.0);
      let fleck = smoothstep(0.66, 0.84, shaftMarks(uv * vec2f(130.0, 190.0), footprint * 190.0));
      let age = 0.82 + 0.18 * surfaceHash(floor(tile));
      let damp = smoothstep(0.46, 0.82, shaftDamp(uv + 7.0, footprint));
      let panel = vec3f(0.6, 0.55, 0.43) * age * (1.0 - 0.3 * fleck) * mix(vec3f(1.0), vec3f(0.55, 0.42, 0.28), damp);
      let tubes = vec3f(0.13, 0.135, 0.13) * (0.75 + 0.5 * cos(uv.y * 40.0) * cos(uv.y * 40.0));
      return mix(mix(panel, tubes, lamp), vec3f(0.62, 0.59, 0.51), bar) * (1.0 - 0.5 * groove);
    }
    default: {
      // The unpainted face of a plasterboard, water-marked.
      let damp = smoothstep(0.4, 0.68, shaftDamp(uv, footprint));
      return mix(vec3f(0.42, 0.35, 0.26), vec3f(0.2, 0.145, 0.09), damp) * (0.88 + 0.2 * grit);
    }
  }
}

// Light from one part of the hole in the office, taken as a disc of the same area that looks
// along `out`: what falls on a surface turned to n, and what passes this point at all.
// Up close it is the nearest part that counts, not the middle.
fn shaftOpening(p: vec3f, n: vec3f, centre: vec3f, half: vec3f, out: vec3f, area: f32) -> vec2f {
  let d = mix(centre, clamp(p, centre - half, centre + half), 0.7) - p;
  let d2 = dot(d, d);
  let l = d * inverseSqrt(max(d2, 0.0001));
  let share = max(0.0, -dot(l, out)) * area / (PI * d2 + area);
  return vec2f(clamp(0.15 + 0.85 * dot(n, l), 0.0, 1.0) * share, share);
}

fn shaftLight(p: vec3f, normal: vec3f, metres: vec2f, scan: vec3f) -> vec3f {
  let band = round(metres.x / SHAFT_BAND);
  let uv = metres - vec2f(band * SHAFT_BAND, 0.0);
  let steps = fwidth(metres);
  let footprint = max(steps.x, steps.y);
  // The print measures its own derivatives, so it has to be drawn before the ways part.
  let swell = mottling(uv * vec2f(1.3, 0.84));
  let print = shaftPrint(uv, swell);
  let albedo = shaftAlbedo(i32(band), uv, footprint, scan, swell, print);

  // The length of a normal is how open the surface is to the shaft. See shaft.ts.
  let open = length(normal);
  let n = normal / max(open, 0.001);
  // The hole has two parts, one through the ceiling and one through the wall under it.
  let lit = shaftOpening(p, n, vec3f(SHAFT_CENTER, SHAFT_CEILING, 1.79), vec3f(0.66, 0.0, 0.47), vec3f(0.0, 1.0, 0.0), 1.24)
    + shaftOpening(p, n, vec3f(SHAFT_CENTER, SHAFT_CEILING - 0.44, 2.32), vec3f(0.66, 0.42, 0.0), vec3f(0.0, 0.0, 1.0), 1.11);
  // Light goes back and forth between the sides on its way up, and thins out.
  let climbed = max(0.0, p.y - SHAFT_CEILING);
  let passed = 0.16 / (1.0 + 0.008 * climbed * min(climbed, 10.0)) * (0.7 - 0.3 * n.y);
  let light = lit.x / (1.0 + 0.7 * lit.y) + 0.25 * lit.y + passed;
  // The air is full of plaster dust, brighter towards the light.
  let far = length(p - frame.cameraPos.xyz);
  let climb = max(0.0, 0.5 * (p.y + frame.cameraPos.y) - SHAFT_CEILING);
  let dust = (1.0 - exp(-0.05 * far)) * 0.02 / (1.0 + 0.12 * climb * climb);
  // From far up there is only the speck of light. The sides come out of the dark on the way to it.
  let near = 1.0 - smoothstep(6.0, 19.0, frame.cameraPos.y - SHAFT_CEILING);
  return near * vec3f(1.0, 0.8, 0.47) * (albedo * light * open * 1.5 * exp(-0.075 * far) + dust);
}

@fragment
fn fsShaft(in: VertexOut) -> SceneOutput {
  let scan = textureSampleGrad(colorTexture, surfaceSampler, in.uv,
    dpdx(in.uv) * frame.jitter.z, dpdy(in.uv) * frame.jitter.z).rgb;
  return sceneOutput(in, shaftLight(in.worldPos, in.normal, in.uv * material.detail.z, scan));
}
