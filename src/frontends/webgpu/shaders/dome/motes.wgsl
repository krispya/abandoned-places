// Dust caught in the lamplight and the first slanting rays of the sun.

struct MoteVertex {
  @builtin(position) clip: vec4f,
  @location(0) corner: vec2f,
  @location(1) light: vec3f,
}

fn scatter(n: f32) -> vec3f {
  return fract(sin(vec3f(n * 12.9898, n * 78.233, n * 37.719)) * 43758.5453);
}

@vertex
fn moteVertex(@builtin(vertex_index) index: u32, @builtin(instance_index) instance: u32) -> MoteVertex {
  const CORNERS = array<vec2f, 6>(
    vec2f(-1, -1), vec2f(1, -1), vec2f(1, 1), vec2f(-1, -1), vec2f(1, 1), vec2f(-1, 1));
  let corner = CORNERS[index];
  let seed = f32(instance) + 1.0;
  let home = scatter(seed);
  let pace = scatter(seed + 0.37);
  let time = frame.eye.w;
  // Each mote keeps to its own part of the air, wandering a little and sinking very slowly.
  var p = MOTE_MIN + home * (MOTE_MAX - MOTE_MIN);
  p.y = MOTE_MIN.y + fract(home.y - time * (0.002 + 0.004 * pace.x)) * (MOTE_MAX.y - MOTE_MIN.y);
  p += vec3f(
    sin(time * (0.11 + 0.2 * pace.y) + seed),
    sin(time * (0.07 + 0.13 * pace.z) + seed * 1.7) * 0.5,
    cos(time * (0.09 + 0.17 * pace.x) + seed * 2.3)) * 0.22;

  var out: MoteVertex;
  let centre = frame.viewProjection * vec4f(p, 1.0);
  // A mote is far smaller than a pixel. It is drawn a pixel wide and dimmed to make up for it.
  let across = MOTE_SIZE / (max(centre.w, 0.05) * frame.viewport.z);
  let drawn = max(across, 1.1);
  out.clip = centre + vec4f(corner * drawn * 2.0 / frame.viewport.xy * centre.w, 0.0, 0.0);
  out.corner = corner;

  // Dust throws most of its light onwards. The lantern picks it out more
  // strongly than the broad glow coming in from the terrace.
  let eye = normalize(frame.eye.xyz - p);
  var light = vec3f(0);
  for (var i = 0; i < 2; i++) {
    let lamp = i == 0;
    let beam = beamAt(p, lamp);
    if (beam.light.r <= 0.0) {
      continue;
    }
    var seen = passHall(p, beam, lamp);
    if (!lamp) {
      seen *= throughArch(p) * 0.24;
    }
    if (seen > 0.002) {
      seen *= passFigureWalked(p, beam);
    }
    let onward = dot(eye, beam.direction) * 0.5 + 0.5;
    light += beam.light * seen * (0.25 + 0.75 * onward * onward);
  }
  out.light = light * (across * across) / (drawn * drawn) * (0.4 + pace.y);
  return out;
}

@fragment
fn moteFragment(in: MoteVertex) -> @location(0) vec4f {
  let soft = smoothstep(1.0, 0.2, length(in.corner));
  return vec4f(in.light * soft * MOTE_LIGHT * frame.look.x, 0.0);
}
