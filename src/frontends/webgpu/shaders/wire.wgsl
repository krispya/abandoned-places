// Things made of wire, such as the shopping carts, lit at their vertices.
//
// A GPU shades pixels in blocks of two by two. A wire a pixel wide is drawn with several slivers
// of triangles, and each of them pays for whole blocks to keep a pixel or two. With the light
// worked out in `fs` a heap of carts took ten times as long to shade as a wall that filled the
// same screen, and drawing hidden wires first or last made no difference. Light changes little
// from one side of a wire to the other, so here a pixel only has the surface left to work out.
//
// Only what can light a bay is here: its panels, floor lamps and the bounce. There is no sun.

struct WireOut {
  @builtin(position) clip: vec4f,
  @location(0) worldPos: vec3f,
  @location(1) normal: vec3f,
  @location(2) uv: vec2f,
  @location(3) previousClip: vec4f,
  @location(4) diffuse: vec3f,
  @location(5) ambient: vec3f,
  @location(6) gloss: vec3f, // what a perfect mirror's worth of metal would reflect
};

// `fs` widens a highlight where one pixel sees a surface turn. A wire turns all the way round in
// a pixel or two, and comes out about this rough whatever it is made of.
const WIRE_ROUGHNESS = 0.47;

// What is left of the power in a room and on the office's own panels, as in `fs`.
fn wirePower(z: f32) -> vec2f {
  let depth = -2.0 * CELL - z;
  let officeSide = 1.0 - smoothstep(-WALL_THICKNESS, WALL_THICKNESS, depth);
  let spill = 1.0 - smoothstep(0.5 * WALL_THICKNESS, SPILL_REACH, depth);
  return vec2f(mix(frame.anteroom.x, 1.0, officeSide),
    mix(min(frame.anteroom.x, frame.anteroom.y), mix(frame.spill, 1.0, officeSide), spill * spill));
}

@vertex
fn vsWire(in: VertexIn, @builtin(instance_index) instance: u32) -> WireOut {
  let model = instances[instance].model;
  let world = model * vec4f(in.position, 1.0);
  var out: WireOut;
  out.clip = frame.viewProj * world;
  out.previousClip = frame.previousViewProj * (instances[instance].previousModel * vec4f(in.position, 1.0));
  out.worldPos = world.xyz;
  out.uv = in.uv;
  let n = normalize((model * vec4f(in.normal, 0.0)).xyz);
  out.normal = n;

  let p = world.xyz + n * 0.005;
  let v = normalize(frame.cameraPos.xyz - p);
  let power = wirePower(world.z);
  let roomPower = power.x;
  let indirectLight = bounce(p.xz);
  let distant = indirectLight.rgb * (1.0 - 0.13 * n.y);
  let ambient = cornerLight(p, n, luminance(material.average * material.tint.rgb))
    * diffuseBounce(p, n, roomPower * distant) * select(roomPower, 1.0, SURFACE_CACHE);

  let standing = floorLamps(p, n);
  var diffuse = standing.rgb;
  var unblocked = standing.w;
  // The panels as `fs` finds them. See there.
  let centre = vec2i(floor((frame.cameraPos.xz / CELL - 0.5) * 0.5 + 0.5));
  let nearest = vec2i(round((p.xz / CELL - 0.5) * 0.5)) * 2;
  let home = vec2i(floor(p.xz / CELL));
  let slot = home & vec2i(GRID_SIZE - 1);
  let listed = lightLists[slot.y * GRID_SIZE + slot.x];
  var cursor = listed >> 5u;
  for (var i = 0u; i < (listed & 31u); i++) {
    let head = lightLists[cursor];
    let walls = cursor + 1u;
    cursor = walls + ((head >> 8u) & 31u);
    let index = home + vec2i(i32(head & 15u), i32((head >> 4u) & 15u)) - 8;
    if (any(abs(index - nearest) > vec2i(2))) { continue; }
    let cell = cellAt(index);
    if (cell.panel.w < 0.5) { continue; }
    let xz = (vec2f(index) + 0.5) * CELL;
    let q = vec3f(xz.x, cell.ambient.w - 0.008, xz.y);
    let d = length(p - q);
    let reach = max(7.2, q.y + 3.2);
    if (q.y <= p.y || d >= reach) { continue; }
    let light = RectLight(vec4f(q,1), vec4f(PANEL_HALF_SIZE,0,0,0), vec4f(0,0,PANEL_HALF_SIZE,0),
      vec4f(0,-1,0,0), cell.panel);
    let ff = rectDiffuse(n, rectFormFactor(p, light));
    if (ff <= 0.0) { continue; }
    var strength = listedLight(p, q, home, walls, cursor);
    if (strength <= 0.0) { continue; }
    let incident = radiance(index, cell) * panelPower(cell, roomPower, power.y)
      * (1.0 - smoothstep(reach - 1.7, reach, d));
    unblocked += luminance(incident) * strength * ff;
    let tile = index / 2 - centre;
    if (all(abs(tile) <= vec2i(2))) {
      let offset = abs(q.xz - frame.cameraPos.xz);
      let fade = smoothstep(4.0 * CELL, 5.0 * CELL, max(offset.x, offset.y));
      strength *= mix(propVisibility(p, n, frame.lights[2 + (tile.y + 2) * 5 + tile.x + 2]), 1.0, fade);
    }
    diffuse += incident * strength * ff;
    out.gloss += incident * strength * rectSpecular(p, n, v, WIRE_ROUGHNESS, vec3f(1.0), light, ff);
  }
  let weak = 0.5 * luminance(ambient);
  let lit = max(unblocked + weak, 1e-6);
  out.diffuse = diffuse;
  out.ambient = ambient * mix(1.0, (luminance(diffuse) + weak) / lit, PROP_SHELTER);
  return out;
}

@fragment
fn fsWire(in: WireOut) -> SceneOutput {
  let dx = dpdx(in.uv) * frame.jitter.z;
  let dy = dpdy(in.uv) * frame.jitter.z;
  let painted = textureSampleGrad(colorTexture, surfaceSampler, in.uv, dx, dy).rgb;
  let surface = textureSampleGrad(roughTexture, surfaceSampler, in.uv, dx, dy);
  let dissolved = lostDetail(in.worldPos) * 0.64;
  let loss = dissolved * mix(0.22, 1.0, smoothstep(0.0, 0.3, in.worldPos.y));
  let color = mix(material.average, painted, material.detail.y) * material.tint.rgb;
  let base = mix(color, vec3f(0.59,0.535,0.45), loss);
  let rough = mix(clamp(dot(surface, material.roughMask) * material.params.x, 0.045, 1.0), 0.92, loss);
  let metallic = clamp(dot(surface, material.metalMask) + material.params.y, 0.0, 1.0) * (1.0 - loss);
  let f0 = mix(vec3f(0.04), base, metallic);
  let sight = in.worldPos - frame.cameraPos.xyz;
  let distance = length(sight);
  let nov = clamp(-dot(normalize(in.normal), sight) / distance, 1e-3, 1.0);
  var lit = base * (1.0 - metallic) * (in.diffuse + in.ambient);
  lit += in.gloss * f0 + in.ambient * envBrdfApprox(f0, max(rough, WIRE_ROUGHNESS), nov);
  lit = overlap(lit, in.worldPos, sight / distance, dissolved * 0.28);
  let seen = mix(HALL_FOG * wirePower(in.worldPos.z).x, lit, rangeFade(distance)) * frame.params.x;
  return SceneOutput(vec4f(seen, 1.0 / in.clip.w), motionVector(in.clip.xy, in.previousClip));
}
