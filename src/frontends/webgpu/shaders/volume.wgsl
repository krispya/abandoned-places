// Cumulative in-scattering and transmittance along each view ray. Quadratic
// spacing spends the depth resolution on doorways close to the eye.
@group(0) @binding(10) var air: texture_storage_3d<rgba16float,write>;

// Dust catches a beam more than it catches the room's even light. These weigh each
// kind of beam against the ambient haze, and thicken the air as a whole.
const AIR_DENSITY = 1.0;
const PANEL_BEAM = 2.5;
const WINDOW_BEAM = 2.6;
const SUN_BEAM = 2.0;

// Fixed taps in light space, spread over a disk.
const AIR_TAPS = array<vec2f,8>(
  vec2f(0.00,0.00), vec2f(0.04,-0.39), vec2f(-0.52,-0.09), vec2f(-0.16,0.61),
  vec2f(0.69,0.25), vec2f(0.34,-0.73), vec2f(-0.75,-0.45), vec2f(-0.55,0.78)
);

// A sample of air stands for a volume far larger than a shadow map texel. Average the
// map over 'reach' metres around it, or a leaf's shadow turns into blocks in the beam.
fn airShadow(p: vec3f, light: ShadowView, reach: f32) -> f32 {
  if (light.tile.z == 0.0) { return 1.0; }
  let q = projectShadow(p,light.source);
  let uv = q.xy * (0.5/max(q.w,0.001)) + 0.5;
  if (any(abs(uv - 0.5) > vec2f(0.48))) { return 1.0; }
  // Metres to a fraction of this light's tile.
  var scale = 1.0 / WINDOW_SPAN;
  if (light.source.w == 0.0) {
    scale = 1.0 / SUN_SPAN;
  } else if (light.source.w >= 2.0) {
    scale = light.source.y / (PANEL_SPAN * max(q.z,0.3));
  }
  let radius = clamp(reach * scale, light.tile.w, 0.04);
  let size = vec2f(textureDimensions(propDepth));
  var lit = 0.0;
  for (var i = 0; i < 8; i++) {
    let at = clamp(uv + AIR_TAPS[i] * radius, vec2f(0.02), vec2f(0.98));
    let blocker = textureLoad(propDepth,vec2i((light.tile.xy + at*light.tile.z) * size),0) * DEPTH_SPAN;
    lit += 1.0-smoothstep(0.02,0.12,q.z-blocker);
  }
  return lit / 8.0;
}

fn airLight(p: vec3f, ray: vec3f, footprint: f32, reach: f32) -> vec3f {
  if (inTelevisionRoom(p)) {
    let delta = p - frame.tv.xyz;
    return frame.tvLight.rgb * (0.012 + 0.22 * max(delta.z,0.0)) / (0.2 + dot(delta,delta));
  }
  let cell = cellAt(vec2i(floor(p.xz/CELL)));
  if (p.y > cell.ambient.w || p.y < frame.minFloor) { return vec3f(0); }
  let gain = mix(1.0,frame.anteroom.x,smoothstep(-0.1,0.1,-2.0*CELL-p.z));
  let probe = textureSampleLevel(probeLight,probeSampler,probeUv(p),0);
  let fill = probe.rgb + televisionBounce(probe.a);
  var energy = mix(indirect(vec2i(floor(p.xz/CELL))).rgb*0.05,fill,probeReach(p))*0.52;
  var settled = vec3f(0);
  if (SURFACE_CACHE) {
    settled = (probe.rgb + frame.tvLight.rgb * probe.a) * (0.52 * probeReach(p));
    energy = indirect(vec2i(floor(p.xz/CELL))).rgb * (0.026 * (1.0 - probeReach(p)));
  }
  // A local pool under each fluorescent diffuser. Fade it out before
  // crossing into the next fixture's footprint.
  let nearest = vec2i(round((p.xz / CELL - 0.5) * 0.5));
  let index = nearest * 2;
  let panel = cellAt(index);
  let center = (vec2f(index)+0.5)*CELL;
  let q = vec3f(center.x,panel.ambient.w-0.008,center.y);
  let delta = q-p;
  let radial = length(delta.xz);
  if (panel.panel.w > 0.5 && delta.y > 0.0 && radial < CELL) {
    let d2 = max(dot(delta,delta),0.01);
    let direction = delta * inverseSqrt(d2);
    let beam = 1.0-smoothstep(0.46,min(CELL,0.95 + 0.65 * delta.y),radial);
    let phase = 0.62 + 1.75*pow(max(0.0,dot(ray,direction)),4.0);
    var visibility = transmission(p,q,false);
    let slot = nearest - vec2i(floor((frame.cameraPos.xz / CELL - 0.5) * 0.5 + 0.5));
    if (all(abs(slot) <= vec2i(2))) {
      visibility *= airShadow(p,frame.lights[2+(slot.y+2)*5+slot.x+2],reach);
    }
    let area = 4.0 * PANEL_HALF_SIZE * PANEL_HALF_SIZE;
    let flux = area/(4.0*PI*d2 + 2.0*area);
    energy += radiance(index,panel) * (PANEL_BEAM*flux*phase*beam*visibility*supply(panel));
  }
  if (inOffice(p)) {
    let shafts = windowLight(p,footprint) * airShadow(p,frame.lights[1],reach);
    energy += shafts * (WINDOW_BEAM*(0.85+2.5*pow(max(0.0,dot(ray,windowDirection())),4.0)));
  }
  if (cell.edges.w > 0.0) {
    let sky = atmosphere();
    let top = p + sky.sun * (max(0.0,WALL_HEIGHT + 0.5 - p.y)/sky.sun.y);
    energy += sky.key * (SUN_BEAM * transmission(p,top,true) * airShadow(p,frame.lights[0],reach));
  }
  for (var i = 0; i < LAMPS; i++) {
    let lamp = frame.lamps[i];
    if (lamp.w <= 0.0) { break; }
    let d = lamp.xyz - p;
    if (dot(d,d) > 12.0) { continue; }
    // Air has no face to turn away, so take the light as it arrives.
    let e = lampLight(p, normalize(d), lamp.xyz, frame.lampAxes[i].xyz, frame.lampGlows[i].rgb) * lamp.w;
    var through = wallsBetween(p, lamp.xyz, false, LAMP_WIDTH);
    if (i < SHADOWED_LAMPS && frame.lampAxes[i].w > 0.0 && through > 0.0) {
      // Four looks across the sample of air, so a chair leg draws a line and not a row of blocks.
      let away = -d;
      let r = length(away);
      let side = normalize(cross(away, vec3f(0.3,1.0,0.2)));
      let other = cross(away / r, side);
      var clear = 0.0;
      for (var k = 0; k < 4; k++) {
        let at = AIR_TAPS[k + 1] * reach;
        clear += textureSampleCompareLevel(lampDepth, shadowSampler, away + side*at.x + other*at.y, i, (r - 0.05) / LAMP_SPAN);
      }
      through *= mix(1.0, clear * 0.25, frame.lampAxes[i].w);
    }
    settled += e * (0.5 * through);
  }
  return settled + energy * gain;
}

@compute @workgroup_size(8,8)
fn scatterLight(@builtin(global_invocation_id) id: vec3u) {
  let size = textureDimensions(air);
  if (any(id.xy >= size.xy)) { return; }
  let ndc = ((vec2f(id.xy) + 0.5)/vec2f(size.xy) - 0.5) * vec2f(2,-2);
  let rows = transpose(frame.viewProj);
  let x = rows[0].xyz;
  let y = rows[1].xyz;
  let ray = rows[3].xyz + x*(ndc.x/dot(x,x)) + y*(ndc.y/dot(y,y));
  let viewDir = normalize(ray);
  let extinction = AIR_DENSITY * frame.haze * (0.016 + 0.016*frame.params.z);
  var sum = vec3f(0);
  var through = 1.0;
  var start = 0.0;
  for (var i=0u; i<size.z; i++) {
    let t = f32(i)/f32(size.z-1u);
    let end = frame.fogRange * t*t;
    let ds = (end-start)*length(ray);
    let p = frame.cameraPos.xyz + ray * ((start+end)*0.5);
    let keep = exp(-extinction * ds);
    // Half the width of this sample of air, and a part of its length.
    let width = (start+end) / (length(y) * f32(size.y));
    let incident = airLight(p,viewDir,0.006+0.08*ds,width+0.2*ds);
    sum += through*(1.0-keep)*incident;
    through *= keep;
    // Keep the view through the doorway pitch black through the hidden swap.
    let cut = mix(1.0,min(frame.anteroom.x,1.0),smoothstep(-0.45,-0.05,-2.0*CELL-p.z));
    textureStore(air,vec3u(id.xy,i),vec4f(sum*frame.params.x*cut,through));
    start = end;
  }
}
