override WING_SPAN: f32;

// The same patches cut across the paper, furniture and ceiling. Reflect the
// field about the centre of each wing so the two halves of a fold line up.
fn lostDetail(p: vec3f) -> f32 {
  let loss = frame.forgetting.x;
  if (loss < 0.001) { return 0.0; }
  let span = WING_SPAN * CELL;
  let q = abs(fract((p.xz - 0.5*CELL) / span + 0.5) - 0.5) * span;
  let wash = mottling(q * 0.39 + p.y * vec2f(0.09, -0.16));
  // Individual ceiling tiles and strips of paper go missing a little earlier.
  let tile = q / (0.25 * CELL);
  let block = floor(tile) + smoothstep(vec2f(0.93), vec2f(1.0), fract(tile));
  let edge = 0.76 * wash + 0.24 * mottling(block);
  let amount = 0.91 * loss - 0.32 * loss * loss;
  return smoothstep(edge - 0.21, edge + 0.07, amount) * smoothstep(0.0, 0.3, loss);
}

// A second office at the wrong angle, seen through whatever has lost its
// finish. Intersect the same planes from every surface to keep the parallax
// continuous across corners. The 3-4-5 rotation keeps whole wings in register.
fn otherFloor(ray: vec3f) -> vec3f {
  let turn = mat2x2f(0.8, 0.6, -0.6, 0.8);
  let pitch = 2.0 * CELL;
  let eye = turn * (frame.cameraPos.xz - 0.5 * CELL);
  let dir = turn * ray.xz;
  let up = ray.y > 0.0;
  let height = select(-0.8, 3.8, up);
  let t = min(54.0, abs(height - frame.cameraPos.y) / max(abs(ray.y), 0.001));
  let grid = abs(fract((eye + dir * t) / pitch) - 0.5) * pitch;
  let panel = 1.0 - smoothstep(0.43, 0.55 + 0.006*t, max(grid.x, grid.y));
  let pool = exp(-0.67 * dot(grid,grid));
  // The lower plane remembers the same fluorescent panels as the ceiling.
  let light = select(0.05 + 0.13 * pool + 0.46 * panel, 0.11 + 0.18 * pool + 1.7 * panel, up);
  let mist = vec3f(0.48, 0.39, 0.26);
  var result = mix(vec3f(1.0, 0.89, 0.68) * light, mist, smoothstep(4.0, 44.0, t));

  // Visit column rows along the dominant axis. A nearby column fades away
  // before the viewer walks through it. Only the real room blocks movement.
  let swap = abs(dir.y) > abs(dir.x);
  let origin = select(eye, eye.yx, swap);
  let d = select(dir, dir.yx, swap);
  let horizontal = max(length(d), 0.001);
  let stride = pitch / max(abs(d.x), 0.001);
  let first = fract(-origin.x * sign(d.x) / pitch);
  for (var i = 7; i >= 0; i--) {
    let row = (f32(i) + first) * stride;
    if (row > t + 0.5) { continue; }
    let x = (fract((origin.y + row*d.y)/pitch + 0.5) - 0.5) * pitch;
    let across = abs(x * d.x) / horizontal;
    let depth = row - x*d.y / (horizontal * horizontal);
    if (depth >= t) { continue; }
    let column = 1.0 - smoothstep(0.26, 0.29 + 0.004*depth, across);
    let shade = vec3f(0.08,0.067,0.049) * (0.55 + 2.0*across);
    let post = mix(shade, mist, smoothstep(4.0, 40.0, depth));
    result = mix(result, post, column * smoothstep(1.0, 3.2, depth));
  }
  return result;
}

fn overlap(color: vec3f, p: vec3f, ray: vec3f, loss: f32) -> vec3f {
  let memory = frame.forgetting;
  let amount = smoothstep(0.23, 0.82, memory.x) * 0.31 + 1.75 * memory.y;
  // Keep the floor line legible where the two buildings disagree.
  let strength = min(0.72, amount) * loss * (0.32 + 0.68 * smoothstep(0.08, 0.66, p.y));
  if (strength < 0.001) { return color; }
  return mix(color, otherFloor(ray), strength);
}

// Each cell owns its motes. Only the set of cells we draw follows the viewer.
override MOTE_GRID: u32;

struct Mote {
  @builtin(position) clip: vec4f,
  @location(0) corner: vec2f,
  @location(1) center: vec3f,
  @location(2) strength: f32,
};

@vertex
fn vsMote(@builtin(vertex_index) vertex: u32, @builtin(instance_index) id: u32) -> Mote {
  let halfGrid = i32(MOTE_GRID / 2u);
  let offset = vec2i(i32(id % MOTE_GRID), i32(id / MOTE_GRID % MOTE_GRID)) - halfGrid;
  let index = vec2i(floor(frame.cameraPos.xz / CELL)) + offset;
  let slot = id / (MOTE_GRID * MOTE_GRID);
  let seed = pcg(pcg(pcg(slot) + bitcast<u32>(index.x)) + bitcast<u32>(index.y));
  let origin = unpack4x8unorm(seed);
  let drift = unpack4x8unorm(pcg(seed));
  let cell = cellAt(index);
  let local = 0.05 + 0.9 * origin.xy;
  let floorY = groundHeight(cell, local);
  let height = clamp(cell.ambient.w - floorY, 0.1, 4.0);
  let t = frame.cameraPos.w;
  let rise = fract(origin.z + t * mix(0.065, 0.16, drift.x) / height);
  let sway = 0.036 * sin(t * vec2f(0.82, 1.13) + 2.0 * PI * drift.yz);
  let xz = (vec2f(index) + local) * CELL + sway;
  let p = vec3f(xz.x, floorY + rise * height, xz.y);
  let clip = frame.viewProj * vec4f(p, 1.0);
  let reach = f32(halfGrid) * CELL;
  let distance = length(p - frame.cameraPos.xyz);
  var out: Mote;
  out.clip = vec4f(0.0, 0.0, 2.0, 1.0);
  if (distance >= reach || any(abs(clip.xy) > vec2f(1.08 * clip.w))) { return out; }

  // More specks lift where the surfaces are losing their finish. Stagger their
  // arrival and let the last few disappear as the slower memory catches up.
  let memory = frame.forgetting;
  let pulse = smoothstep(0.02, 0.21, memory.y) * smoothstep(0.2, 0.46, memory.x);
  let start = 0.75 * drift.w;
  let presence = smoothstep(start, start + 0.23, pulse * mix(0.4, 1.0, lostDetail(p)));
  let fade = smoothstep(0.5, 1.25, distance) * (1.0 - smoothstep(reach * 0.68, reach, distance));
  let strength = presence * fade * smoothstep(0.0, 0.1, min(rise, 1.0 - rise));
  if (strength < 0.001) { return out; }

  // Keep a soft footprint at low render resolutions so the smallest flecks
  // don't wink in and out as they drift across the pixel grid.
  let scale = length(transpose(frame.viewProj)[1].xyz);
  let radius = mix(0.008, 0.021, origin.w) * scale;
  let pixels = max(1.9, radius * frame.history.w / (2.0 * max(clip.w, 0.5)));
  out.corner = vec2f(f32(vertex & 1u), f32(vertex >> 1u)) * 2.0 - 1.0;
  out.clip = clip + vec4f(out.corner * pixels * 2.0 * clip.w / frame.history.zw, 0.0, 0.0);
  out.center = p;
  out.strength = strength;
  return out;
}

@fragment
fn fsMote(in: Mote) -> @location(0) vec4f {
  // Scatter the same light as the surrounding air, including shadows and power cuts.
  let ray = normalize(in.center - frame.cameraPos.xyz);
  var light: vec3f;
  if (frame.gi > 0.0 || frame.haze > 0.0) {
    light = airLight(in.center, ray, 0.01, 0.02);
  } else {
    light = bounce(in.center.xz).rgb;
  }
  let scatter = light / (0.19 + luminance(light));
  let shape = exp(-4.5 * dot(in.corner, in.corner));
  return vec4f(scatter * (0.42 * shape * in.strength * frame.params.x), 0.0);
}
