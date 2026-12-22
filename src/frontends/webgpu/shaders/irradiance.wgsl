// One bounce of diffuse transport in a world-aligned lattice. The two
// textures hold the colour and the luminance-weighted direction of arrival.
@group(0) @binding(5) var probeLight: texture_3d<f32>;
@group(0) @binding(6) var probeDirection: texture_3d<f32>;
@group(0) @binding(7) var probeSampler: sampler;
@group(0) @binding(8) var lightOutput: texture_storage_3d<rgba16float, write>;
@group(0) @binding(9) var directionOutput: texture_storage_3d<rgba16float, write>;

const LAYER_HEIGHT = 1.12;
const FIRST_LAYER = -0.82;

fn probeReach(p: vec3f) -> f32 {
  let d = abs(p.xz - frame.cameraPos.xz);
  return 1.0 - smoothstep(10.0,15.0,max(d.x,d.y));
}

// Restrict interpolation to the lit side of the wall, allowing light to
// cross a doorway only inside its opening.
fn probeUv(p: vec3f) -> vec3f {
  let grid = p.xz / CELL;
  let index = vec2i(floor(grid));
  let local = fract(grid);
  let owner = index - select(vec2i(0),vec2i(1),local < vec2f(0.5));
  let walls = vec2f(cellAt(vec2i(owner.x,index.y)).edges.x,cellAt(vec2i(index.x,owner.y)).edges.y);
  let gap = abs(local.yx - 0.5) * CELL;
  // Ease the interpolation back onto this side at the jamb. A binary
  // switch leaves a rectangular patch on the carpet under a bright door.
  let door = (walls == vec2f(2)) & vec2<bool>(p.y < DOOR_HEIGHT);
  let gapWeight = smoothstep(vec2f(0),vec2f(0.18),vec2f(0.5 * DOOR_WIDTH) - gap);
  let weight = select(vec2f(walls == vec2f(0)),gapWeight,door);
  let adjusted = mix(clamp(local,vec2f(0.25),vec2f(0.75)),local,weight);
  let count = vec3f(textureDimensions(probeLight));
  let xz = (vec2f(index) + adjusted - frame.probeOrigin) * 2.0;
  return vec3f(xz, (p.y - FIRST_LAYER)/LAYER_HEIGHT + 0.5) / count;
}

fn diffuseBounce(p: vec3f, normal: vec3f, distant: vec3f) -> vec3f {
  let weight = frame.gi * probeReach(p);
  if (weight <= 0.0) { return distant; }
  let uv = probeUv(p);
  let light = textureSampleLevel(probeLight,probeSampler,uv,0);
  let mean = light.rgb;
  let moment = textureSampleLevel(probeDirection,probeSampler,uv,0).xyz;
  let cosine = clamp(1.0 + 2.0 * dot(normal,moment) / max(0.001,luminance(mean)),0.18,2.2);
  // The cache has followed every bounce already.
  if (SURFACE_CACHE) { return mix(distant,mean * cosine + frame.tvLight.rgb * light.a,weight); }
  // The old diffuse flood supplies the low-energy tail of subsequent bounces.
  let tv = televisionBounce(light.a);
  return mix(distant,mean * cosine + 0.22 * distant + tv,weight);
}

// Same profile as the floor mesh, including corner runs that meet diagonally.
fn groundHeight(cell: Cell, local: vec2f) -> f32 {
  let grade = cell.grade;
  if (grade.z == 0.0) { return 0.0; }
  let ramp = select(vec2f(1),0.5 + grade.xy * (local - 0.5),grade.xy != vec2f(0));
  let t = clamp(min(ramp.x,ramp.y),0.0,1.0);
  if (grade.w > 0.0) { return -grade.z * min(1.0, floor(7.0 * t + 0.5) / grade.w); }
  let sill = 0.15 / CELL;
  return -grade.z * clamp((t-sill)/(max(0.75,grade.z/0.96)-sill),0.0,1.0);
}

struct SurfaceHit {
  p: vec3f,
  normal: vec3f,
  albedo: vec3f,
};

// Traverse the same grid as direct shadows, but stop at the first reflecting
// surface. Each cell has a different floor profile and suspended ceiling.
// How many cells a ray can cross.
override RAY_CELLS: i32 = 6;

fn firstSurface(origin: vec3f, ray: vec3f) -> SurfaceHit {
  var index = vec2i(floor(origin.xz/CELL));
  let dir = select(vec2i(-1),vec2i(1),ray.xz >= vec2f(0));
  let dt = CELL / max(abs(ray.xz),vec2f(0.00001));
  let local = fract(origin.xz / CELL);
  var t = dt * select(local,1.0-local,dir > vec2i(0));
  var start = 0.0;
  for (var i=0; i<RAY_CELLS; i++) {
    let room = cellAt(index);
    let end = min(t.x,t.y);
    let edge = origin + ray * end;
    let roof = room.ambient.w;
    if (ray.y > 0.0 && edge.y >= roof) {
      let p = origin + ray * ((roof-origin.y)/ray.y);
      if (room.panel.w < 0.0 && all(abs(fract(p.xz/CELL)-0.5)*CELL < vec2f(PANEL_HALF_SIZE))) {
        return SurfaceHit(p,vec3f(0),atmosphere().fill);
      }
      return SurfaceHit(p,vec3f(0,-1,0),unpack4x8unorm(room.finishes.z).rgb);
    }
    if (min(origin.y+ray.y*start,edge.y) <= 0.0) {
      var hit = max(start, -origin.y/min(-0.00001,ray.y));
      if (room.grade.z > 0.0) {
        // Refine the surface intersection on stairs and sloping carpet.
        hit = end + 1.0;
        for (var j=1; j<=8; j++) {
          let d = mix(start,end,f32(j)*0.125);
          let samplePoint = origin + ray*d;
          if (samplePoint.y <= groundHeight(room, samplePoint.xz/CELL - vec2f(index))) {
            hit = d;
            break;
          }
        }
      }
      if (hit <= end) {
        return SurfaceHit(origin + ray*hit,vec3f(0,1,0),unpack4x8unorm(room.finishes.x).rgb);
      }
    }
    let alongX = t.x < t.y;
    let jump = select(vec2i(0,dir.y),vec2i(dir.x,0),alongX);
    let owner = min(index,index+jump);
    let side = cellAt(owner);
    let wall = select(side.edges.y,side.edges.x,alongX);
    let along = select(edge.x,edge.z,alongX) - f32(select(owner.x,owner.y,alongX))*CELL;
    let post = cellAt(owner-select(vec2i(1,0),vec2i(0,1),alongX)).edges.z;
    let jamb = wall == 2.0 && abs(along - CELL*0.5) < DOOR_WIDTH*0.5 && edge.y < DOOR_HEIGHT;
    if ((wall > 0.0 && !jamb) || along < post || CELL-along < side.edges.z ||
        edge.y > cellAt(index+jump).ambient.w) {
      let normal = -vec3f(f32(jump.x),0.0,f32(jump.y));
      return SurfaceHit(edge + normal * WALL_THICKNESS * 0.5,normal,unpack4x8unorm(side.finishes.y).rgb);
    }
    index += jump;
    t += select(vec2f(0),dt,jump!=vec2i(0));
    start = end;
  }
  return SurfaceHit(origin,vec3f(0),vec3f(0));
}

// Evaluate the light reflected toward a probe. A solid-angle approximation
// keeps the four panel tests per hit cheaper than the full specular BRDF.
fn reflectedLight(hit: SurfaceHit) -> vec3f {
  let n = hit.normal;
  if (n.y < 0.0) {
    // Downlights never illuminate the ceiling directly. Estimate its
    // return from the local flood, including the tile's reflectance.
    let light = indirect(vec2i(floor(hit.p.xz / CELL))).rgb;
    return hit.albedo * light * vec3f(0.082,0.069,0.048);
  }
  if (all(n == vec3f(0))) { return hit.albedo; }
  let p = hit.p + n * 0.025;
  let base = vec2i(floor((p.xz/CELL - 0.5)*0.5))*2;
  var energy = vec3f(0);
  for (var i = 0; i<4; i++) {
    let index = base + vec2i(i%2,i/2)*2;
    let cell = cellAt(index);
    if (cell.panel.w < 0.5) { continue; }
    let center = (vec2f(index)+0.5)*CELL;
    let q = vec3f(center.x,cell.ambient.w-0.008,center.y);
    let v = q-p;
    let d2 = dot(v,v);
    let cosines = dot(n,v)*v.y;
    if (cosines <= 0.0 || v.y <= 0.0 || d2 > 100.0) { continue; }
    let area = 4.0 * PANEL_HALF_SIZE * PANEL_HALF_SIZE;
    let form = (cosines / d2) * area / (PI*d2 + area);
    let steady = select(1.0,0.45,failing(cell));
    energy += recoloured(cell.panel.rgb, cell.circuit.w) * (form * transmission(p,q,false) * supply(cell) * steady);
  }
  if (inOffice(p)) {
    energy += windowLight(p,0.055) * max(0.0,dot(n,windowDirection()));
  }
  return hit.albedo * energy;
}

@compute @workgroup_size(4,4,1)
fn traceProbes(@builtin(global_invocation_id) id: vec3u) {
  let xz = (frame.probeOrigin + (vec2f(id.xy)+0.5)*0.5)*CELL;
  let cell = cellAt(vec2i(floor(xz/CELL)));
  let y = FIRST_LAYER + f32(id.z)*LAYER_HEIGHT;
  let floorY = groundHeight(cell,fract(xz/CELL));
  let p = vec3f(xz.x,clamp(y,floorY+0.16,cell.ambient.w-0.16),xz.y);
  var sum = vec3f(0);
  var moment = vec3f(0);
  var tv = 0.0;
  if (y <= cell.ambient.w + LAYER_HEIGHT && cell.ambient.w > 0.0) {
    // A fixed spherical Fibonacci set makes the solution independent of time
    // and camera motion. The surface shader convolves it with a cosine lobe.
    const RAYS = 32;
    for (var i=0; i<RAYS; i++) {
      let h = (f32(i)+0.5) * (2.0/f32(RAYS)) - 1.0;
      let a = f32(i)*2.39996323;
      let radius = sqrt(1.0 - h*h);
      let dir = vec3f(radius*cos(a),h,radius*sin(a));
      let hit = firstSurface(p,dir);
      // Cache the share of this probe's view filled by surfaces in the
      // dark room. A new film frame changes only the colour of that light.
      if (inTelevisionRoom(hit.p) && any(hit.normal != vec3f(0))) {
        tv += televisionReturn(hit.p) / f32(RAYS);
        continue;
      }
      let incoming = reflectedLight(hit);
      sum += incoming / f32(RAYS);
      moment += dir * (luminance(incoming)/f32(RAYS));
    }
  }
  textureStore(lightOutput,id,vec4f(sum,tv));
  textureStore(directionOutput,id,vec4f(moment,1));
}
