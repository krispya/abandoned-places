// The only source in the shaft is the opening below. Dirt catches the grazing
// light on the walls, but the undersides of each collar get it almost head on.
fn shaftLight(p: vec3f, n: vec3f, uv: vec2f) -> vec3f {
  let warm = vec3f(1.0,0.82,0.47);
  let h = p.y - SHAFT_BOTTOM;
  if (h < 0.0) {
    // Continue the lining beyond the thickness of the real wall. Trace from
    // the eye so the inside of the shaft moves in parallax past the rim.
    let extent = vec2f(SHAFT_OPENING.x,0.5 * (SHAFT_OPENING.z - SHAFT_OPENING.y));
    let local = p.xy - vec2f(CELL * 0.5,SHAFT_OPENING.y + extent.y);
    let ray = p - frame.cameraPos.xyz;
    let side = select(-extent,extent,ray.xy >= vec2f(0.0));
    let t = abs(side - local) / max(abs(ray.xy),vec2f(0.00001));
    let hit = p + ray * select(0.0,min(t.x,t.y),n.z < -0.5);
    let depth = max(0.0,hit.z - (CELL - 0.5 * WALL_THICKNESS));
    let across = select(hit.x,hit.y,t.x < t.y);
    let surface = vec2f(across,depth);
    let seam = abs(fract((depth - 0.34) / 0.66 + 0.5) - 0.5);
    let joint = 0.15 + 0.85 * smoothstep(0.02,0.055,seam);
    let grain = 0.43 + 0.45 * mottling(surface * 16.0) + 0.28 * mottling(surface * 78.0);
    return warm * vec3f(0.76,0.84,1.05) * grain * joint * 0.22 * exp(-3.6 * depth);
  }
  if (h < 0.001 && n.y > 0.5) {
    let offset = p.xz - 0.5 * CELL;
    let glow = 1.0 - dot(offset,offset);
    return warm * (3.7 + 8.0 * glow);
  }

  let seams = abs(fract((h - 1.36) / 2.48 + 0.5) - 0.5) * 2.48;
  let side = select(p.x,p.z,abs(n.x) > 0.5);
  let wear = mottling(uv * 5.3) * 0.48 + mottling(uv * 18.0) * 0.33 + mottling(uv * 94.0) * 0.19;
  let stains = smoothstep(0.3,0.83,mottling(vec2f(23.0 * side,h * 0.77)));
  let finish = 0.55 + 0.9 * wear - 0.32 * stains;
  let joint = 0.33 + 0.67 * smoothstep(0.0,0.21,seams);
  let face = select(joint, 0.06 + 0.87 * max(-n.y,0.0), abs(n.y)>0.5);
  let sky = vec3f(0.0036,0.0041,0.0046);
  let light = warm * (0.55 + 1.3 * max(-n.y,0.0)) / (1.0 + h*h*0.19);
  let v = normalize(p - frame.cameraPos.xyz);
  let dust = warm * 0.028 * pow(max(0.0,-v.y), 19.0);
  return (sky + light) * finish * face + dust;
}
