@group(0) @binding(13) var programme: texture_2d<f32>;

fn inTelevisionRoom(p: vec3f) -> bool {
  return frame.tv.w > 0.0 && all(p.xz >= frame.tvRoom.xy) && all(p.xz <= frame.tvRoom.zw);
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
  let reflected = ao * (0.045 * shadow / (1.0 + 0.32 * dot(delta,delta)) + 0.22 * lip);
  return frame.tvLight.rgb * (direct * 7.0 + (albedo + f0 * 0.45) * reflected);
}
