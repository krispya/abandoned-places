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
