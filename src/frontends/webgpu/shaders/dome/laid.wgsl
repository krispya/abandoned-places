// The hall and the figure take so much working out that a pass with four samples a pixel has no
// room left for it. There they are worked out beforehand, once for each pixel, and what goes in
// with everything else are the same shapes with that laid on them.

/** The hall with nothing in front of it, and how far off it is. */
@group(1) @binding(0) var hallLaid: texture_2d<f32>;
@group(1) @binding(1) var figureLaid: texture_2d<f32>;
/** How far along its ray each pixel of the figure is, in metres, and the samples it covers. */
@group(1) @binding(2) var figureShape: texture_2d<f32>;

/** Which way what was laid down there faces. */
@group(1) @binding(3) var facingLaid: texture_2d<f32>;

/**
 * What was laid down for a surface. At an edge it may be one pixel over, so the one that is as
 * far off and faces the same way is taken.
 */
fn laidAt(pixel: vec2i, away: f32, facing: vec3f) -> vec3f {
  const ROUND = array<vec2i, 5>(vec2i(0), vec2i(1, 0), vec2i(-1, 0), vec2i(0, 1), vec2i(0, -1));
  let last = vec2i(textureDimensions(hallLaid)) - 1;
  var best = vec3f(0.0);
  var least = 1e9;
  for (var i = 0; i < 5; i++) {
    let at = clamp(pixel + ROUND[i], vec2i(0), last);
    let laid = textureLoad(hallLaid, at, 0);
    let turned = 1.0 - dot(facing, textureLoad(facingLaid, at, 0).xyz * 2.0 - 1.0);
    let off = 100.0 * abs(laid.a - away) / away + 4.0 * max(turned, 0.0);
    if (off < least) {
      least = off;
      best = laid.rgb;
    }
    if (i == 0 && off < 0.4) {
      break;
    }
  }
  return best;
}

struct HallLaid {
  @location(0) colorDepth: vec4f,
  @location(1) facing: vec4f,
}

@fragment
fn hallApartFragment(in: HallVertex) -> HallLaid {
  return HallLaid(hallSeen(in).colorDepth, vec4f(normalize(in.normal) * 0.5 + 0.5, 1.0));
}

@fragment
fn hallLaidFragment(in: HallVertex) -> Drawn {
  if (in.fading > 0u && goneAt(in) > FIRST_GONE) {
    discard;
    return Drawn();
  }
  return drawnHall(in, laidAt(vec2i(in.clip.xy), 1.0 / in.clip.w, normalize(in.normal)));
}

struct FigureLaid {
  @location(0) color: vec4f,
  @location(1) shape: vec4f,
  /** How far off it is where it fills the pixel, and as far as can be where it does not. */
  @builtin(frag_depth) depth: f32,
}

@fragment
fn figureApartFragment(in: FigureVertex) -> FigureLaid {
  let seen = figureSeen(in);
  // The hall is worked out after this, and only where this leaves it in sight. At the
  // figure's edge some of a pixel is still the hall's.
  let whole = (1u << u32(frame.viewport.w)) - 1u;
  let p = frame.eye.xyz + normalize(in.world - frame.eye.xyz) * seen.away;
  let clip = frame.viewProjection * vec4f(p, 1.0);
  let depth = select(1.0, clip.z / clip.w, (seen.samples & whole) == whole);
  return FigureLaid(vec4f(seen.color, 1.0), vec4f(seen.away, f32(seen.samples & 0xfu), 0.0, 0.0), depth);
}

@fragment
fn figureLaidFragment(in: FigureVertex) -> FigureOut {
  let pixel = vec2i(in.clip.xy);
  let shape = textureLoad(figureShape, pixel, 0);
  if (shape.y == 0.0) {
    discard;
    return FigureOut();
  }
  return drawnFigure(in, FigureSeen(textureLoad(figureLaid, pixel, 0).rgb, shape.x, u32(shape.y)));
}
