// Reduces the shadow atlas to a small map of the least depth near each place in it.
// A surface nearer its light than that has nothing in between, and the scene shader
// can tell so from one lookup in place of a search.
@group(0) @binding(0) var source: texture_depth_2d;

@vertex
fn vs(@builtin(vertex_index) index: u32) -> @builtin(position) vec4f {
  return vec4f(f32(index & 1u) * 4.0 - 1.0, f32(index >> 1u) * 4.0 - 1.0, 0.0, 1.0);
}

// The least of each block of four by four.
@fragment
fn fsShrink(@builtin(position) at: vec4f) -> @builtin(frag_depth) f32 {
  let corner = vec2i(at.xy) * 4;
  var least = 1.0;
  for (var j = 0; j < 4; j++) {
    for (var i = 0; i < 4; i++) {
      least = min(least, textureLoad(source, corner + vec2i(i, j), 0));
    }
  }
  return least;
}

// The least within two blocks either way, which is further than a search reaches.
@fragment
fn fsSpread(@builtin(position) at: vec4f) -> @builtin(frag_depth) f32 {
  let last = vec2i(textureDimensions(source)) - 1;
  var least = 1.0;
  for (var j = -2; j <= 2; j++) {
    for (var i = -2; i <= 2; i++) {
      least = min(least, textureLoad(source, clamp(vec2i(at.xy) + vec2i(i, j), vec2i(0), last), 0));
    }
  }
  return least;
}
