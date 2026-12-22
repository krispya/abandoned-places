@group(0) @binding(13) var programme: texture_2d<f32>;

fn inTelevisionRoom(p: vec3f) -> bool {
  return frame.tv.w > 0.0 && all(p.xz >= frame.tvRoom.xy) && all(p.xz <= frame.tvRoom.zw);
}

// A doorway sees the lit carpet and walls even if the glass faces away.
// Weight the front of the set more strongly than the dark wall behind it.
fn televisionReturn(p: vec3f) -> f32 {
  let d = p - frame.tv.xyz;
  return (0.45 + 0.55 * smoothstep(-0.8,3.0,d.z)) / (1.0 + 0.008 * dot(d,d));
}

// The alpha channel holds the part of a probe's view that looks into the room.
fn televisionBounce(share: f32) -> vec3f {
  return frame.tvLight.rgb * (0.15 * share);
}

// The probes carry the broad bounce. Resolve the much narrower pool at
// the sill here, using the floor plan's opening rather than the room bounds.
// x is the light reaching the surface, y blends the two sides of the sill.
fn televisionDoor(p: vec3f, n: vec3f) -> vec2f {
  let centre = (frame.tvRoom.xy + frame.tvRoom.zw) * 0.5;
  let edge = abs(p.xz - centre) - (frame.tvRoom.zw - frame.tvRoom.xy) * 0.5;
  let depth = max(edge.x,edge.y);
  if (depth < -1.25 || depth > 4.5 || min(edge.x,edge.y) > 0.0) { return vec2f(0); }
  let side = edge.x > edge.y;
  let axis = select(vec2f(0,1),vec2f(1,0),side);
  let outward = axis * sign(p.xz - centre);
  let wall = p.xz - outward * depth;
  let owner = vec2i(floor(wall / CELL - 0.5 * axis));
  let edges = cellAt(owner).edges;
  if (select(edges.y,edges.x,side) != 2.0) { return vec2f(0); }

  let door = (vec2f(owner) + 0.5 + 0.5 * axis) * CELL;
  let off = length(door - wall);
  let width = min(0.5*CELL,0.5*DOOR_WIDTH + 0.22 + 0.55 * abs(depth));
  // The brighter centre of the pool continues the line from the set
  // through the opening. Light scattered by the room fills in either side.
  let ray = normalize(door - frame.tv.xz);
  let drift = (ray - outward * dot(ray,outward)) * clamp(depth,0.0,2.0) * 0.38;
  let mouth = (1.0 - smoothstep(0.31,width,length(wall - door - drift)))
    * (1.0 - smoothstep(0.37*CELL,0.5*CELL,off));
  let blend = pow(smoothstep(-1.25,0.0,depth),2.5) * (1.0 - smoothstep(0.5*DOOR_WIDTH,width,off))
    * (1.0 - smoothstep(DOOR_HEIGHT,DOOR_HEIGHT+WALL_THICKNESS,p.y));
  if (mouth <= 0.0) { return vec2f(0); }
  // A soft emitter just inside the opening. A partition across a narrow
  // hall can shadow its far side, just as it can shadow a ceiling panel.
  let source = door - 1.45 * outward;
  let q = vec3f(source.x,0.5*DOOR_HEIGHT,source.y);
  let d = q - p;
  let d2 = max(0.01,dot(d,d));
  let area = DOOR_WIDTH * DOOR_HEIGHT;
  let form = area * max(0.0,dot(n,d)) * (depth + 1.45) / (d2 * (PI*d2 + area));
  var light = mouth * form * televisionReturn(q) * (1.0-smoothstep(2.4,4.5,depth));
  light *= smoothstep(-0.65,1.2,depth);
  if (depth > CELL && light > 0.0) { light *= transmission(p,q,false); }
  return vec2f(light,blend);
}

// Use the curved tube of the original set. The phosphor stops just inside the lip of the bezel.
fn televisionLight(p: vec3f, geometric: vec3f, n: vec3f, v: vec3f, albedo: vec3f,
                   ao: f32, roughness: f32, f0: vec3f, distance: f32) -> vec3f {
  let delta = p - frame.tv.xyz;
  let local = delta / frame.tv.w;
  let halfSize = vec2f(0.153,0.113);
  let xy = local.xy / halfSize;
  let corner = max(abs(xy) - vec2f(0.90,0.865),vec2f(0)) * vec2f(1,0.75);
  if (local.z > -0.043 && local.z < 0.003 && geometric.z > 0.45 && length(corner) < 0.1) {
    let radius = dot(xy,xy);
    let uv = 0.5 + xy * vec2f(0.48,-0.48) * (1.0 + 0.02 * radius);
    let signal = textureSampleLevel(programme,probeSampler,uv,0.0).rgb;
    let lines = 1.0 - 0.08 * (1.0 - smoothstep(0.4,0.9,distance)) * cos(uv.y * 360.0 * PI);
    let glass = vec3f(0.008,0.014,0.021) + signal * vec3f(1.05,1.28,1.48) * lines;
    return glass * (1.0 - 0.14 * radius) * (1.0 - smoothstep(0.078,0.10,length(corner)));
  }

  // Only the front of the glass emits. The cabinet and the wall behind it
  // pick up a little of what comes back off the carpet and the opposite wall.
  let size = halfSize * frame.tv.w;
  let tube = RectLight(vec4f(frame.tv.xyz,1),vec4f(size.x,0,0,0),vec4f(0,size.y,0,0),
                       vec4f(0,0,1,0),vec4f(0));
  let ff = rectDiffuse(n,rectFormFactor(p,tube));
  var direct = albedo * ff;
  if (ff > 0.0) {
    direct += rectSpecular(p,n,v,roughness,f0,tube,ff);
  }
  let below = max(abs(delta.x) - 0.32,abs(delta.z + 0.30) - 0.26);
  let shadow = mix(0.15,1.0,smoothstep(-0.08,0.22,below + p.y));
  // A narrow lip catches light from the curved edges of the tube.
  let lip = (1.0 - smoothstep(0.10,0.20,length(corner))) * (1.0 - smoothstep(0.02,0.07,abs(local.z)));
  let returned = select(0.045 * shadow / (1.0 + 0.32 * dot(delta,delta)), 0.0, SURFACE_CACHE);
  let reflected = ao * (returned + 0.22 * lip);
  return frame.tvLight.rgb * (direct * 7.0 + (albedo + f0 * 0.45) * reflected);
}
