// The lantern turns on its chain. Work the metal and glass in its own
// coordinates so the marks stay put while the reflections cross them.
fn onLantern(material: u32) -> bool {
  return material == M_BRONZE || material == M_BRASS || material == M_GLASS;
}

fn lanternAxes() -> mat3x3f {
  let up = normalize(frame.lampAnchor.xyz - frame.lamp.xyz);
  let side = normalize(cross(up, vec3f(0, 0, 1)));
  let front = cross(side, up);
  let c = cos(frame.lampAnchor.w);
  let s = sin(frame.lampAnchor.w);
  return mat3x3f(side * c - front * s, up, side * s + front * c);
}

// The flame bends at its tip. A short integral along the view ray gives
// it a pale centre and an amber envelope from any side of the lantern.
fn wickLight(p: vec3f, ray: vec3f, time: f32) -> vec3f {
  let sway = sin(5.7 * time) + 0.42 * sin(12.3 * time + 1.8);
  let height = 0.175 + 0.013 * sin(time * 8.4) + 0.007 * sin(time * 16.1);
  let middle = dot(vec3f(0, 0.003, 0) - p, ray);
  var heart = 0.0;
  var veil = 0.0;
  for (var i = 0; i < 12; i++) {
    let q = p + ray * (middle + 0.019 * (f32(i) - 5.5));
    let t = clamp((q.y + 0.07) / height, 0.0, 1.0);
    let bend = vec2f(0.022 * sway, 0.013 * sin(time * 6.8)) * t * t;
    let r = q.xz - bend;
    let width = 0.003 + 0.047 * sqrt(t) * (1.0 - t) * (1.65 - 0.62 * t);
    let flame = smoothstep(0.0, 0.17, t) * (1.0 - smoothstep(0.88, 1.0, t));
    let distance = dot(r, r) / (width * width);
    heart += flame * exp(-distance * 1.25);
    veil += flame * exp(-distance * 0.16);
  }
  return heart * vec3f(11.0, 6.9, 2.85) + veil * vec3f(0.64, 0.24, 0.038);
}

// Project the oil cup and wick through the same curved glass as the flame.
// In scaled coordinates the silhouette is the closest pass by a unit sphere.
fn burner(p: vec3f, ray: vec3f, y: f32, width: f32, height: f32) -> f32 {
  let scale = vec3f(width, height, width);
  let q = (p - vec3f(0, y, 0)) / scale;
  let d = normalize(ray / scale);
  let nearest = q - d * min(0.0, dot(q, d));
  return 1.0 - smoothstep(0.82, 1.14, dot(nearest, nearest));
}

fn lanternGlass(p: vec3f, n: vec3f, v: vec3f, axes: mat3x3f, strength: f32) -> vec3f {
  if (p.y > 0.15) {
    return vec3f(1.73, 0.48, 0.084) * strength * (1.0 - 0.6 * smoothstep(0.164, 0.19, p.y));
  }
  let view = transpose(axes) * v;
  let facing = clamp(dot(view, n), 0.0, 1.0);
  let ray = normalize(mix(-view, refract(-view, n, 0.69), 0.12));
  let behind = p + ray * max(0.0, -2.0 * dot(p, ray));
  let thickness = 1.0 - facing;
  let time = frame.eye.w;
  let wick = wickLight(p, ray, time);
  let dist = length(cross(p, ray));
  let heat = exp(-72.0 * dist * dist);
  // Uneven amber glass thins towards the centre. The far ribs show dimly through it.
  let grain = noise(p * 104.0) - 0.5;
  let folds = cos(18.0 * atan2(p.x, p.z) + 0.14 * sin(38.0 * p.y));
  let angle = atan2(behind.x, behind.z);
  let bow = cos(clamp(behind.y * 10.4, -PI * 0.5, PI * 0.5));
  var rib = 0.0;
  for (var i = 0u; i < BAR_COUNT; i++) {
    let turn = angle - BARS[i].x;
    let off = abs(turn - 2.0 * PI * round(turn / (2.0 * PI)));
    let wire = abs(off - 0.7 * BARS[i].y * bow * bow);
    rib = max(rib, 1.0 - smoothstep(0.0, 0.21, wire));
  }
  let cup = burner(p, ray, -0.132, 0.084, 0.045);
  let rim = burner(p, ray, -0.092, 0.044, 0.006);
  let stem = burner(p, ray, -0.081, 0.013, 0.023);
  var amber = vec3f(1.15, 0.39, 0.078) * (0.32 + 1.14 * heat) * (1.0 - 0.46 * rib);
  amber *= 1.0 - 0.8 * max(stem, cup);
  let across = abs(p.x * ray.z - p.z * ray.x);
  amber += cup * vec3f(0.48, 0.16, 0.054) * smoothstep(0.038, 0.082, across);
  amber += rim * vec3f(1.32, 0.54, 0.12) * (0.3 + 0.7 * smoothstep(0.025, 0.045, across));
  let film = (1.0 - 0.8 * thickness) * (0.93 + 0.12 * folds + 0.19 * grain);
  let edge = 1.0 - smoothstep(0.11, 0.155, abs(p.y));
  var color = (amber + wick) * film * (0.45 + 0.55 * edge) * strength;
  let wave = vec3f(n.z, 0, -n.x) * folds * 0.055 + vec3f(0, 0.05 * grain, 0);
  let r = reflect(-v, axes * normalize(n + wave));
  color += interiorReflection(r, 0.065) * (0.083 + 0.65 * pow(thickness, 3.0));
  return color;
}

fn lantern(material: u32, world: vec3f, normal: vec3f, v: vec3f, dx: vec3f, dy: vec3f) -> vec3f {
  let axes = lanternAxes();
  let local = transpose(axes);
  let p = local * (world - frame.lamp.xyz);
  let n = local * normal;
  let strength = sqrt(frame.lampColor.r / 44.0);
  if (material == M_GLASS) {
    return lanternGlass(p, n, v, axes, strength);
  }

  // The bowl and cap have chased scallops following the flutes. Recesses
  // hold more oxide. A rubbed line of bare metal borders each scallop.
  let pixel = max(length(dx), length(dy));
  let h = abs(p.y);
  let bowl = p.y < 0.0;
  let shell = select(smoothstep(0.21, 0.22, h) * (1.0 - smoothstep(0.29, 0.31, h)),
                     smoothstep(0.17, 0.18, h) * (1.0 - smoothstep(0.219, 0.236, h)), bowl);
  let reed = cos(12.0 * atan2(p.z, p.x));
  let scallop = select(0.235 + 0.012 * reed, 0.196 + 0.008 * reed, bowl);
  let distance = abs(h - scallop);
  let chased = shell * (1.0 - smoothstep(0.0, 0.0025 + pixel, distance))
                     * (1.0 - smoothstep(0.002, 0.011, pixel));
  let worn = max(select(0.0, 1.0, material == M_BRASS), chased);

  // Fine casting pits and uneven hammer marks break up the highlights.
  // Only the turned rims have concentric tool marks.
  let scale = 3.6;
  let pits = stoneAt(S_GRANITE, p * scale, n, local * dx * scale, local * dy * scale);
  let detail = 1.0 - smoothstep(0.001, 0.006, pixel);
  let patina = fbm(p * 31.0 + 8.7) + 0.12 * (noise(p * 270.0) - 0.5) * detail;
  let cut = select(0.0, sin(2120.0 * p.y + 2.0 * patina) * detail, h > 0.13 && h < 0.21);
  let valley = 0.5 * shell * (1.0 - reed);
  let oxide = smoothstep(0.52, 0.74, patina + 0.13 * valley + 0.25 * (pits.roughness - 0.5));
  let polish = (0.63 + worn * 0.35) * (1.0 - 0.68 * oxide);
  let rough = clamp(0.72 - 0.51 * polish + 0.16 * (pits.roughness - 0.5), 0.18, 0.76);
  let alloy = mix(vec3f(0.43, 0.23, 0.089), vec3f(0.91, 0.56, 0.2), worn);
  let metal = mix(alloy, vec3f(0.048, 0.152, 0.116), oxide * (1.0 - 0.55 * worn));
  let tint = metal * (0.34 + 0.66 * toneOf(pits) + 0.055 * cut) * (1.0 - 0.44 * valley);
  let dents = vec3f(noise(p * 93.0), noise(p * 110.0 + 5.1), noise(p * 99.0 - 3.2)) - 0.5;
  let relief = pits.lean * 0.47 + dents * 0.23 * detail + vec3f(0, 0.013 * cut, 0);
  let facing = axes * normalize(n + relief * (1.0 - 0.57 * worn));
  let r = reflect(-v, facing);
  let fresnel = pow(1.0 - clamp(dot(v, facing), 0.0, 1.0), 5.0);
  let env = interiorReflection(r, rough);
  var color = env * mix(tint, vec3f(0.8), 0.52 * fresnel) * (0.35 + 0.6 * polish);

  // Warm light grazes the turned rims and the inner faces of the wires.
  let toward = -normalize(p);
  let near = 1.0 - smoothstep(0.14, 0.36, h);
  let wrap = smoothstep(-0.62, 0.93, dot(n, toward));
  let glint = pow(max(dot(r, axes * toward), 0.0), 7.0);
  // The vent shields the underside of the overhanging cap.
  let overhang = p.y > 0.19 && n.y < -0.55;
  let shield = select(1.0, 0.07, overhang);
  if (overhang) {
    color *= 0.18 + 0.68 * smoothstep(0.132, 0.18, length(p.xz));
  }
  let light = vec3f(1.0, 0.59, 0.24) * strength * near * shield;
  color += light * (tint * (0.08 + 1.52 * wrap) + 1.53 * glint * polish);

  // Contact shadows below the hood and between the rolled edges.
  let vent = smoothstep(0.148, 0.157, p.y) * (1.0 - smoothstep(0.191, 0.194, p.y));
  let seam = smoothstep(0.127, 0.142, h) * (1.0 - smoothstep(0.155, 0.17, h));
  return color * (1.0 - 0.48 * vent) * (1.0 - 0.56 * seam * (1.0 - worn));
}
