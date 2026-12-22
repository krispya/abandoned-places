// Shared by the scene and bake shaders: rectangle lights and the BRDF pieces.

const PI = 3.14159265359;
const MAX_LIGHTS = 8;

struct RectLight {
  center: vec4f,
  // Half edges of the rectangle, so the corners are center +- axisU +- axisV
  axisU: vec4f,
  axisV: vec4f,
  // The side the light shines from
  normal: vec4f,
  radiance: vec4f,
};

struct Lights {
  count: vec4u,
  items: array<RectLight, MAX_LIGHTS>,
};

// A floor lamp's bulb, already warmed by its shade.
const LAMP_COLOR = vec3f(1.0, 0.6, 0.27);
// Half the width of the light as a wall sees it.
const LAMP_WIDTH = 0.06;

// Irradiance over pi from a floor lamp with its bulb at q and its top towards 'up'. Most of the light leaves through
// the open ends of the shade, the wider one below. The shade lets through
// a glow of its own colour all round.
fn lampLight(p: vec3f, n: vec3f, q: vec3f, up: vec3f, glow: vec3f) -> vec3f {
  let d = q - p;
  let d2 = max(dot(d, d), 0.03);
  if (d2 > 64.0) { return vec3f(0); }
  let along = d * inverseSqrt(d2);
  let facing = dot(n, along);
  if (facing <= 0.0) { return vec3f(0); }
  let end = dot(along, up);
  let ends = 5.2 * smoothstep(0.4, 0.6, end) + 5.0 * smoothstep(0.82, 0.94, -end);
  let fade = 1.0 - smoothstep(5.0, 8.0, sqrt(d2));
  return (LAMP_COLOR * ends + glow) * (facing * fade / (PI * d2));
}

fn luminance(c: vec3f) -> f32 {
  return dot(c, vec3f(0.2126, 0.7152, 0.0722));
}

fn edgeIntegral(a: vec3f, b: vec3f) -> vec3f {
  let c = cross(a, b);
  let theta = acos(clamp(dot(a, b), -1.0, 1.0));
  return c * (theta / max(length(c), 1e-6));
}

// The vector form factor of a rectangle seen from p. Its length is the form factor for a
// surface that faces the light head on, and it points at the light. Zero behind the light.
fn rectFormFactor(p: vec3f, light: RectLight) -> vec3f {
  let c = light.center.xyz - p;
  if (dot(c, light.normal.xyz) >= 0.0) {
    return vec3f(0.0);
  }
  let u = light.axisU.xyz;
  let v = light.axisV.xyz;
  let v0 = normalize(c - u - v);
  let v1 = normalize(c + u - v);
  let v2 = normalize(c + u + v);
  let v3 = normalize(c - u + v);
  var f = edgeIntegral(v0, v1) + edgeIntegral(v1, v2) + edgeIntegral(v2, v3) + edgeIntegral(v3, v0);
  f = f / (2.0 * PI);
  if (dot(f, c) < 0.0) {
    f = -f;
  }
  return f;
}

// Clips a light that dips below the horizon of the surface, treating it as a sphere
fn horizonWrap(nol: f32, sinAlphaSqr: f32) -> f32 {
  let sinAlpha = sqrt(sinAlphaSqr);
  var result = nol;
  if (nol < sinAlpha) {
    let clamped = max(nol, -sinAlpha);
    result = (sinAlpha + clamped) * (sinAlpha + clamped) / (4.0 * sinAlpha);
  }
  return result;
}

// Irradiance over pi from a rectangle of unit radiance, for a surface with normal n
fn rectDiffuse(n: vec3f, f: vec3f) -> f32 {
  let len = length(f);
  if (len < 1e-6) {
    return 0.0;
  }
  return len * horizonWrap(dot(n, f) / len, clamp(len, 1e-4, 1.0));
}

// The point of the rectangle nearest to the reflected ray, relative to p
fn rectRepresentativePoint(p: vec3f, r: vec3f, light: RectLight) -> vec3f {
  let c = light.center.xyz - p;
  let ln = light.normal.xyz;
  let denom = dot(r, ln);
  var hit = r * max(dot(c, r), 0.0);
  if (denom < -1e-4) {
    hit = r * (dot(c, ln) / denom);
  }
  let d = hit - c;
  let u = light.axisU.xyz;
  let v = light.axisV.xyz;
  let s = clamp(dot(d, u) / dot(u, u), -1.0, 1.0);
  let t = clamp(dot(d, v) / dot(v, v), -1.0, 1.0);
  return c + u * s + v * t;
}

fn fresnelSchlick(f0: vec3f, voh: f32) -> vec3f {
  let f = pow(1.0 - voh, 5.0);
  return f0 + (vec3f(1.0) - f0) * f;
}

// Specular response to a rectangle of unit radiance. ff is rectDiffuse for the same normal.
fn rectSpecular(p: vec3f, n: vec3f, v: vec3f, roughness: f32, f0: vec3f, light: RectLight, ff: f32) -> vec3f {
  if (ff <= 0.0) {
    return vec3f(0.0);
  }
  let r = reflect(-v, n);
  let q = rectRepresentativePoint(p, r, light);
  let dist = max(length(q), 1e-3);
  let l = q / dist;
  let h = normalize(l + v);
  let nol = clamp(dot(n, l), 1e-3, 1.0);
  let nov = clamp(dot(n, v), 1e-3, 1.0);
  let noh = clamp(dot(n, h), 0.0, 1.0);
  let voh = clamp(dot(v, h), 0.0, 1.0);
  let alpha = max(roughness * roughness, 0.002);
  // GGX already normalizes the widened lobe. Scaling its energy again
  // would erase reflections on smooth materials as roughness tends to zero.
  let radius = sqrt(length(light.axisU.xyz) * length(light.axisV.xyz));
  let alphaWide = clamp(alpha + radius / (2.0 * dist), 0.0, 1.0);
  let a2 = alphaWide * alphaWide;
  let dd = noh * noh * (a2 - 1.0) + 1.0;
  let ndf = a2 / (PI * dd * dd);
  let vis = 0.5 / (nol * sqrt(nov * nov * (1.0 - a2) + a2) + nov * sqrt(nol * nol * (1.0 - a2) + a2));
  let spec = fresnelSchlick(f0, voh) * (ndf * vis * PI * ff);
  return min(spec, vec3f(1.0));
}

fn envBrdfApprox(f0: vec3f, roughness: f32, nov: f32) -> vec3f {
  let c0 = vec4f(-1.0, -0.0275, -0.572, 0.022);
  let c1 = vec4f(1.0, 0.0425, 1.04, -0.04);
  let r = roughness * c0 + c1;
  let a004 = min(r.x * r.x, exp2(-9.28 * nov)) * r.x + r.y;
  let ab = vec2f(-1.04, 1.04) * a004 + r.zw;
  return f0 * ab.x + vec3f(ab.y);
}
