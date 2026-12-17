// The sky and the light it casts follow the same gradual changes in Dream.depth.
struct Atmosphere {
  sun: vec3f,
  zenith: vec3f,
  horizon: vec3f,
  fill: vec3f,
  key: vec3f,
  dusk: f32,
  night: f32,
};

fn atmosphere() -> Atmosphere {
  let depth = frame.params.z;
  let dusk = smoothstep(0.08, 0.58, depth);
  let night = smoothstep(0.56, 0.98, depth);
  let sun = normalize(vec3f(-0.59 + 0.34 * depth, 1.1 - 0.73 * dusk + 0.065 * night, -0.85));
  let zenith = mix(mix(vec3f(0.032,0.169,0.53), vec3f(0.041,0.056,0.168), dusk),
    vec3f(0.002,0.005,0.026), night);
  let horizon = mix(mix(vec3f(1.01,1.13,1.15), vec3f(1.28,0.42,0.175), dusk),
    vec3f(0.27,0.128,0.185), night);
  let fill = mix(mix(vec3f(0.53,0.72,0.91), vec3f(0.52,0.321,0.32), dusk),
    vec3f(0.09,0.137,0.243), night);
  let key = mix(mix(vec3f(1.75,1.46,1.07), vec3f(1.5,0.53,0.145), dusk),
    vec3f(0.295,0.34,0.52), night);
  return Atmosphere(sun,zenith,horizon,fill,key,dusk,night);
}

// A clear depth sample can also be the far end of an indoor corridor.
// Only reveal the sky past the roofline.
const HALL_FOG = vec3f(0.016, 0.012, 0.008);

fn rangeFade(distance: f32) -> f32 {
  return 1.0 - smoothstep(15.0, 40.0, distance);
}

override GARDEN_HEIGHT: f32;

fn outdoors(ray: vec3f) -> f32 {
  let roof = (GARDEN_HEIGHT - frame.cameraPos.y) / max(ray.y, 0.00001);
  if (roof <= 0.0 || roof >= 40.0) { return 0.0; }
  // Only the garden has a missing panel. The mesh defines its exact edges.
  let tile = (frame.cameraPos.xz + roof * ray.xz) / CELL;
  return select(0.0, rangeFade(roof), cellAt(vec2i(floor(tile))).panel.w < 0.0);
}

struct SkyVertex {
  @builtin(position) clip: vec4f,
  @location(0) ray: vec3f,
  @location(1) previous: vec4f,
};

@vertex
fn vsSky(@builtin(vertex_index) vertex: u32) -> SkyVertex {
  let corner = vec2f(f32((vertex << 1u) & 2u), f32(vertex & 2u)) * 2.0 - 1.0;
  let rows = transpose(frame.viewProj);
  // Take the jitter back out of the projection, and aim through the sample it moved.
  let shift = vec2f(-2.0, 2.0) * frame.jitter.xy / frame.history.zw;
  let right = rows[0].xyz - shift.x * rows[3].xyz;
  let up = rows[1].xyz - shift.y * rows[3].xyz;
  let aim = corner - shift;
  // Invert perspective on the three vertices. Zero homogeneous weight keeps
  // both the sky and its motion vectors independent of camera translation.
  let ray = rows[3].xyz + right * (aim.x / dot(right,right)) + up * (aim.y / dot(up,up));
  return SkyVertex(vec4f(corner,1,1), ray, frame.previousViewProj * vec4f(ray,0));
}

fn stars(p: vec2f, pixel: f32) -> vec3f {
  let cell = floor(p);
  let seed = surfaceHash(cell);
  let centre = vec2f(surfaceHash(cell + 17.7),surfaceHash(cell - 93.5)) * 0.68 + 0.16;
  let delta = fract(p) - centre;
  let bright = smoothstep(0.925, 1.0, seed);
  let radius = 0.013 + 0.026 * bright * bright;
  let variance = radius * radius + 0.28 * pixel * pixel;
  let point = exp(-dot(delta,delta) / variance) * radius * radius / variance;
  let tint = mix(vec3f(0.62,0.85,1.0),vec3f(1.0,0.76,0.49),centre.x);
  return tint * point * bright * 4.0;
}

// Sample the moving cloud deck on a shallow dome. Smaller eddies drift
// at a different speed, and low clouds go translucent in the horizon haze.
fn cloudMass(p: vec2f) -> f32 {
  let turn = mat2x2f(1.66,1.24,-1.24,1.66);
  var q = p;
  var cloud = 0.0;
  var weight = 0.52;
  for (var i=0; i<6; i++) {
    cloud += weight * mottling(q);
    q = turn * q + vec2f(12.0, 19.0);
    weight *= 0.5;
  }
  return cloud;
}

@fragment
fn fsSky(in: SkyVertex) -> SceneOutput {
  let sky = atmosphere();
  let ray = normalize(in.ray);
  let y = max(0.0,ray.y);
  let time = frame.cameraPos.w;
  let sunDistance = length(ray - sky.sun);
  let width = max(0.00035, fwidth(sunDistance));
  let air = exp(-y * (4.1 + 1.9 * sky.dusk));
  let horizon = sky.horizon;
  var color = mix(sky.zenith, horizon, air);
  let glow = exp(-sunDistance * 4.0);
  let scatter = mix(0.0045, 0.012, sky.dusk);
  color += sky.key * (glow * (0.35 + 0.35 * sky.dusk) + scatter / (0.004 + sunDistance * sunDistance));

  // Stereographic coordinates have no longitude seam or pole at the zenith.
  let sphere = ray.xz / (1.0 + y);
  let footprint = max(length(dpdx(sphere)),length(dpdy(sphere)));
  if (sky.night > 0.0) {
    let starlight = stars(sphere * 61.0,footprint * 61.0)
      + stars(sphere * 132.0,footprint * 132.0) * 0.26;
    // A dusty band on a great circle, behind the moving cloud layer.
    let dust = cloudMass(sphere * 9.0 + vec2f(3.5, 8.0));
    let latitude = dot(ray, normalize(vec3f(0.46,0.28,0.84))) + 0.13 * (dust - 0.5);
    let band = exp(-latitude * latitude * 62.0) * smoothstep(0.29,0.77,dust);
    let veil = mix(vec3f(0.02,0.03,0.074),vec3f(0.088,0.039,0.064),dust) * band;
    color += (starlight * (0.83 + band * 1.8) + veil) * sky.night * smoothstep(0.09,0.48,y);
  }

  // A dark body crosses the growing sun until only a hot ring is left.
  let radius = mix(0.018,0.069,sky.dusk) + 0.035 * sky.night;
  let disc = 1.0 - smoothstep(radius-width,radius+width,sunDistance);
  let rim = abs(sunDistance-radius);
  let fire = mix(vec3f(1,0.71,0.39),vec3f(1,0.39,0.15),sky.dusk);
  color += fire * (disc * 14.0 + 2.0 * exp(-rim * 80.0));
  let moon = normalize(sky.sun + vec3f(0.25,0.042,0) * (1.0 - sky.night));
  let occult = 1.0 - smoothstep(radius*0.951-width,radius*0.951+width,length(ray-moon));
  color = mix(color, sky.zenith * 0.52 + 0.006, occult * smoothstep(0.58,0.72,frame.params.z));

  let wind = vec2f(0.006,-0.002) * time;
  let q = ray.xz * (2.65 / (y + 0.16)) + wind + vec2f(15,23);
  let high = cloudMass(q * vec2f(0.85,2.0) - wind * 0.65);
  let mass = cloudMass(q + high * 0.32);
  let shade = cloudMass(q + high * 0.32 + sky.sun.xz * 0.13);
  let cover = smoothstep(0.47,0.71,mass) * smoothstep(0.01,0.21,y);
  let silver = clamp(0.58 + (mass - shade) * 3.3 - (mass - 0.46) * 1.9,0.0,1.0);
  let base = sky.fill * (0.68 - 0.46 * sky.night);
  let lit = sky.key * (0.8 + glow * 3.0) * (1.0 - 0.79 * sky.night);
  let clouds = base + lit * silver + horizon * air * 0.55;
  color = mix(color,clouds,cover * (1.0 - 0.64 * glow));
  color = mix(color, horizon, 1.0 - smoothstep(0.0,0.09,y));
  color = mix(HALL_FOG, color, outdoors(ray));
  return SceneOutput(vec4f(color * frame.params.x, 100.0), motionVector(in.clip.xy, in.previous));
}
