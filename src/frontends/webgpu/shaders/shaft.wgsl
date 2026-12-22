// From the floor the passage continues off the plan, diagonally through
// both surfaces. Trace the ray into the bend so the lining slides past
// the broken edge as the viewer moves beneath it.
fn intoBend(p: vec3f) -> vec2f {
  let local = p - vec3f(0.5 * CELL,SHAFT_CEILING - 0.36,CELL - 0.42);
  let axis = vec3f(0.0,0.7071,0.7071);
  let up = vec3f(0.0,0.7071,-0.7071);
  let ray = p - frame.cameraPos.xyz;
  let stepIn = ray / max(0.01,dot(ray,axis));
  let plane = local - stepIn * dot(local,axis);
  let radius = vec2f(0.81,0.51);
  let origin = vec2f(plane.x,dot(plane,up)) / radius;
  let dir = (vec2f(stepIn.x,dot(stepIn,up)) - vec2f(0.18,-0.13)) / radius;
  let a = max(0.0001,dot(dir,dir));
  let b = dot(origin,dir);
  let c = dot(origin,origin) - 1.0;
  let depth = clamp((sqrt(max(0.0,b*b - a*c)) - b) / a,0.0,3.0);
  let side = origin + dir * depth;
  return vec2f(0.66 * atan2(side.y,side.x),depth);
}

// The office print follows each bend. Its stripes pull apart across the
// damp paper and bunch together where it has slipped on the backing.
fn shaftLight(p: vec3f, n: vec3f, metres: vec2f, scan: vec3f) -> vec3f {
  let inside = frame.cameraPos.y >= SHAFT_CEILING - 0.1;
  var uv = metres;
  if (!inside) { uv = intoBend(p); }
  let swell = mottling(uv * vec2f(1.3,0.84));
  let warp = 0.093 * sin(uv.y * 2.7 + 5.3 * uv.x) + 0.16 * (swell - 0.5);
  let pulled = uv + vec2f(warp,0.12 * sin(uv.x * 4.2 + uv.y * 1.6));
  let print = wallpaperPattern(pulled);
  let streaks = mottling(pulled * vec2f(28.0,1.8));
  let stain = smoothstep(0.34,0.86,0.5 * swell + 0.25 * streaks + 0.25 * mottling(uv * 6.0));
  let worn = mix(material.average.rgb, scan, 0.57) * material.tint.rgb;
  let paper = worn * (1.0 + (print - 1.0) * 2.1) * mix(vec3f(1.0),vec3f(0.35,0.24,0.14),stain);
  if (metres.x < -0.5) {
    let fibre = mottling(p.xy * 104.0 + p.z * 130.0);
    return vec3f(0.48,0.33,0.15) * (0.35 + 0.65 * fibre) * exp(23.0 * min(0.0,metres.x + 1.0));
  }
  if (!inside) {
    return paper * vec3f(1.0,0.89,0.62) * 0.36 * exp(-4.3 * uv.y);
  }
  // The light below catches the slope and the ripples in the paper.
  let facing = clamp(0.63 - n.y,0.15,1.0);
  let h = max(0.0,p.y - SHAFT_CEILING);
  let spill = facing * (0.58 + 0.47 * swell) * exp(-1.58 * h);
  let dark = 0.021 + 0.13 / (1.0 + 0.13 * h*h);
  let dust = pow(max(0.0,-normalize(p - frame.cameraPos.xyz).y),32.0) * 0.032;
  return paper * (spill + dark) + vec3f(1.0,0.84,0.54) * dust;
}
