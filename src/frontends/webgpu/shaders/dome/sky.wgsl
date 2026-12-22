// The open sky beyond the nave, reflected in the terrace.

/** Most stars are close to white, with amber and blue at the extremes. */
fn starTint(heat: f32) -> vec3f {
  let white = vec3f(1.0, 0.91, 0.79);
  let warm = mix(vec3f(1.0, 0.42, 0.14), white, smoothstep(0.0, 0.45, heat));
  return mix(warm, vec3f(0.33, 0.6, 1.0), smoothstep(0.48, 1.0, heat));
}

/**
 * Before first light a bead gathers under the star. Its weight draws out a fine
 * thread which lets go at the top. All motion follows the carving, even in reverse.
 * The offset is measured across and down the sky, in radians. `swell` is how many times
 * wider than the star its drop grows. The thread stays as fine as the star was.
 */
fn starProfile(offset: vec2f, width: f32, swell: f32, t: f32, reach: f32, bend: f32, bright: bool) -> f32 {
  let pull = smoothstep(0.05, 0.49, t);
  let release = smoothstep(0.48, 0.79, t);
  let fall = reach * pow(t, 1.55);
  let tip = vec2f(bend * fall, fall);
  let stretch = pull * (1.0 - release);
  let plump = 1.0 + (swell - 1.0) * pull;
  let q = (offset - tip) / (width * plump * vec2f(1.0, 1.0 + 0.7 * stretch));
  let bead = dot(q, q);
  var light = exp(-bead) * (1.0 + 0.3 * pull);
  if (bright) {
    // A small hot core and the softer light around it.
    light += 0.57 * exp(-3.5 * bead) + 0.038 * exp(-0.094 * bead);
  }
  if (t > 0.0) {
    // The thread thins at the fixed end. After it parts, the loose end
    // follows the falling bead and the last glint at the root dies away.
    let top = smoothstep(0.47, 0.97, t);
    let u = clamp(offset.y / max(fall, 1e-6), top, 1.0);
    let trail = vec2f(tip.x * u * u, fall * u);
    let delta = (offset - trail) / width;
    // It runs out into the drop the way a tear does.
    let radius = mix(0.62 - 0.28 * release, 0.9 * plump, pow(u, 7.0));
    let thread = exp(-dot(delta, delta) / (radius * radius));
    let root = offset / (width * (1.0 - 0.35 * pull) * vec2f(0.9, 1.0 + 0.26 * stretch));
    let neck = 0.34 + 0.66 * smoothstep(0.0, 1.0, u);
    light += pull * (0.78 * (1.0 - release) * exp(-dot(root, root)) + 0.68 * thread * neck);
  }
  return light * (1.0 - smoothstep(0.82, 1.0, t));
}

/**
 * Stereographic coordinates put the hemisphere on a disc with no seam.
 * The horizon is the rim, so down is radially outwards. Each grid point
 * scatters a star into the surrounding four cells, with room for its drop. The fewer
 * the cells, the further a drop can run. `tier` is 0 for the fine stars, 1 for the
 * bright ones and 2 for the few great ones whose drops cross a good part of the sky.
 */
fn starField(d: vec3f, pixel: f32, tier: u32) -> vec3f {
  const CELLS = array<f32, 3>(94.0, 16.0, 7.0);
  const SHARE = array<f32, 3>(0.128, 0.185, 0.15);
  // The drop is wider than the star and no dimmer, so it catches the eye as it runs.
  const SWELL = array<f32, 3>(1.3, 1.9, 2.3);
  let cells = CELLS[tier];
  let bright = tier > 0u;
  let grid = d.xz * (cells / (1.0 + d.y));
  var light = vec3f(0);
  for (var i = 0u; i < 4u; i++) {
    let cell = floor(grid) + vec2f(f32(i & 1u), f32(i >> 1u));
    let seed = vec3f(cell, cells);
    let jitter = vec2f(hash3(seed), hash3(seed + 14.7)) - 0.5;
    // The midpoint moves at most 0.47 cells on each axis, leaving 0.53
    // cells for the star and its path before the lookup changes neighbours.
    let mid = cell + 0.94 * jitter;
    let delta = grid - mid;
    let r2 = dot(delta, delta);
    if (r2 > 0.28) {
      continue;
    }
    let radial = length(mid);
    let down = mid / max(radial, 1e-6);
    let halfFall = select(0.2, 0.38, bright) * smoothstep(0.0, 0.16, radial / cells);
    let uv = (mid - down * halfFall) / cells;
    let scale = 2.0 / (1.0 + dot(uv, uv));
    let at = vec3f(uv.x * scale, scale - 1.0, uv.y * scale);
    // Compensate for the smaller solid angle near the horizon.
    let density = SHARE[tier] * scale * scale;
    let band = milkyWay(at);
    var share = density * (1.0 + 1.55 * band);
    if (!bright) {
      share *= 0.35 + 1.5 * noise(at * 19.0);
    }
    let rank = hash3(seed + 39.1) / min(share, 1.0);
    if (rank > 1.0 || at.y <= 0.0) {
      continue;
    }

    // The low stars soften first. The largest hold a little longer.
    let size = rank * rank * rank;
    let delay = hash3(seed + 75.3);
    let start = 0.19 * at.y + 0.26 * delay + select(0.0, 0.065 * size, bright);
    let duration = select(0.31, 0.42, tier == 2u) + select(0.17, 0.12, tier == 2u) * hash3(seed + 27.4);
    let t = clamp((frame.starMelt - start) / duration, 0.0, 1.0);
    if (t >= 1.0) {
      continue;
    }

    let local = vec2f(dot(delta, vec2f(down.y, -down.x)), dot(delta, down) + halfFall);
    let angle = scale / cells;
    var radius = select(0.00017 + 0.00057 * size, 0.00077 + 0.0011 * size, bright);
    if (tier == 2u) {
      radius = 0.0016 + 0.0006 * size;
    }
    // Spread unresolved stars over a pixel and keep their integrated light.
    let width = sqrt(radius * radius + pixel * pixel);
    let travel = (select(0.58, 1.3, tier == 2u) + select(1.4, 0.68, tier == 2u) * hash3(seed + 51.2)) * halfFall * angle;
    let value = starProfile(local * angle, width, SWELL[tier], t, travel, 0.38 * jitter.y, bright);
    var flux = select(0.028 + 0.42 * size * size, 0.65 + 17.5 * size * size, bright);
    if (tier == 2u) {
      flux = 7.0 + 9.0 * size;
    }
    let flicker = 1.0 + 0.13 * sin(frame.eye.w * (2.1 + jitter.x) + delay * 45.0);
    let tint = starTint(hash3(seed + 1.7));
    let edge = 1.0 - smoothstep(0.2, 0.28, r2);
    light += tint * (value * flux * flicker * edge * 1e-6 / (width * width));
  }
  return light;
}

/** How far into the band of the Milky Way a direction is. */
fn milkyWay(d: vec3f) -> f32 {
  let across = dot(d, MILKY_WAY);
  return exp(-across * across / 0.05);
}

/** First the horizon warms, then the blue climbs into the sky above it, then the day clears it. */
fn morning(d: vec3f, discLight: f32) -> vec3f {
  let dawn = frame.sun.w;
  let rise = smoothstep(0.25, 1.0, dawn);
  let day = frame.day;
  let high = mix(
    mix(vec3f(0.008, 0.009, 0.064), vec3f(0.055, 0.18, 0.4), rise), vec3f(0.12, 0.36, 0.82), day);
  let low = mix(
    mix(vec3f(0.95, 0.17, 0.09), vec3f(1.12, 0.52, 0.38), rise), vec3f(1.05, 0.93, 0.84), day);
  let horizon = exp(-d.y * 6.0);
  let facing = max(dot(d, frame.sun.xyz), 0.0);
  let blush = exp(-4.0 * (1.0 - facing));
  var color = mix(high, low, horizon);
  color += mix(vec3f(0.75, 0.189, 0.064), vec3f(0.57, 0.27, 0.12), rise) * blush;

  // Long streaks of high cloud, thin enough to show the first light through them. They
  // come over with the morning, as fast as it does.
  let at = d.xz / (0.15 + d.y) + vec2f(1.5, 0.35) * (0.45 * dawn + day);
  let wisps = fbm(vec3f(at * vec2f(1.65, 4.5), 2.5 + 0.16 * dawn));
  let cloud = smoothstep(0.49, 0.78, wisps) * smoothstep(0.025, 0.3, d.y);
  let silver = mix(
    mix(vec3f(1.14, 0.33, 0.205), vec3f(1.42, 0.69, 0.53), rise), vec3f(1.7, 1.5, 1.32), day);
  color += silver * cloud * (0.3 + 0.45 * blush);

  // The halo clears the horizon before the disc does.
  let gap = length(d - frame.sun.xyz);
  let edge = max(frame.viewport.z, 0.001);
  let disc = 1.0 - smoothstep(SUN_RADIUS - edge, SUN_RADIUS + edge, gap);
  let gold = mix(vec3f(1.0, 0.35, 0.08), vec3f(1.0, 0.64, 0.29), rise);
  let halo = 0.008 / (0.0018 + gap * gap);
  return color + gold * (disc * discLight * 48.0 + halo) * (1.0 - 0.7 * cloud);
}

/** The far edge of the terrace and the floor mirror the same sky. */
fn skyColor(direction: vec3f, spread: f32) -> vec3f {
  let d = vec3f(direction.x, abs(direction.y), direction.z);
  let dawn = frame.sun.w;
  let low = exp(-d.y * 5.0);
  var sky = vec3f(0);
  if (dawn < 0.55) {
    sky = mix(SKY_HIGH, SKY_LOW, low);
    let band = milkyWay(d);
    if (band > 0.02) {
      let cloud = fbm(d * 5.0 + 3.0) * fbm(d * 18.0);
      let dust = smoothstep(0.13, 0.54, cloud);
      let hue = mix(MILKY_LIGHT, vec3f(0.0025, 0.0014, 0.002), dust);
      sky += hue * band * (1.0 + 9.0 * dust * dust);
    }
    sky *= 1.0 - smoothstep(0.0, 0.55, dawn + 0.08 * low * dawn);
  }
  if (frame.starMelt < 1.0) {
    let pixel = max(frame.viewport.z * spread * 0.83, 1e-5);
    let stars = starField(d, pixel, 0u) + starField(d, pixel, 1u) + starField(d, pixel, 2u);
    sky += stars * (1.0 - 0.82 * low);
  }
  if (dawn > 0.0) {
    // The haze hides the lower limb as it rises. Below the horizon only
    // the glow carries across the terrace, with softer glints in the tiles.
    let discLight = smoothstep(0.0, SUN_RADIUS, direction.y) / (spread * spread);
    sky += morning(d, discLight) * (dawn * dawn * (1.0 - 0.48 * dawn));
  }
  return sky;
}

struct SkyVertex {
  @builtin(position) clip: vec4f,
  @location(0) ray: vec3f,
}

/** A box round the eye, pushed out to the far end of what is drawn. */
@vertex
fn skyVertex(@builtin(vertex_index) index: u32) -> SkyVertex {
  const CORNERS = array<u32, 36>(
    0, 2, 1, 1, 2, 3, 4, 5, 6, 5, 7, 6,
    0, 1, 4, 1, 5, 4, 2, 6, 3, 3, 6, 7,
    0, 4, 2, 2, 4, 6, 1, 3, 5, 3, 7, 5);
  let corner = CORNERS[index];
  var out: SkyVertex;
  out.ray = vec3f(f32(corner & 1u), f32((corner >> 1u) & 1u), f32((corner >> 2u) & 1u)) * 2.0 - 1.0;
  let clip = frame.viewProjection * vec4f(frame.eye.xyz + out.ray * 8.0, 1.0);
  out.clip = vec4f(clip.xy, clip.w, clip.w);
  return out;
}

@fragment
fn skyFragment(in: SkyVertex) -> Drawn {
  let ray = normalize(in.ray);
  // The lamp's haze lies in front of the sky as it does in front of the stone.
  let color = skyColor(ray, 0.9) + airLight(frame.eye.xyz, ray, SKY_REACH);
  return Drawn(vec4f(color * frame.look.x, 100.0), moved(in.clip.xy, frame.previousViewProjection * vec4f(ray, 0.0)));
}
