// Light leaking into the cistern in strips between the runs of arches.
// The office light grid above ends at the slab.
fn waterworks(world: vec3f, n: vec3f, kind: f32) -> vec3f {
  let p = world - BREACH_ORIGIN;
  let t = frame.cameraPos.w;
  let v = frame.cameraPos.xyz - world;
  let up = abs(n.y) > 0.65;
  let uv = select(vec2f(select(p.z,p.x,abs(n.z)>abs(n.x)), p.y),p.xz,up);
  let dust = mottling(uv*97.0);
  let grain = mottling(uv*27.0);
  let shade = dot(n,vec3f(-0.35,0.76,-0.55));
  if (kind == 15.0 || kind == 16.0) {
    let aggregate = 0.45 + 0.48*dust + 0.36*grain;
    let rust = mix(vec3f(0.016,0.011,0.009),vec3f(0.12,0.046,0.019),grain*grain);
    let concrete = vec3f(0.37,0.33,0.26) * aggregate * (0.56+0.49*shade);
    return select(concrete,rust,kind==16.0) * (0.23+0.77*smoothstep(-0.38,0.03,p.y));
  }
  let patina = mottling(uv*vec2f(1.31,0.56));
  let beam = pow(max(0.0,cos(p.z*1.03+3.08+p.x*0.24+p.y*0.33)),4.0);
  let shaft = exp(-0.19*dot(p.xz,p.xz));
  let spill = exp(-0.16*dot(p.xz-vec2f(0,14),p.xz-vec2f(0,14)));
  let glow = vec3f(0.17,0.30,0.35)*(0.53+1.45*beam) +
    vec3f(0.9,0.82,0.55)*shaft + vec3f(1.8,1.37,0.79)*spill;
  let mist = vec3f(0.21,0.32,0.35);
  let fog = 1.0-exp(-0.0035*dot(v,v));
  var colour: vec3f;
  if (kind == 13.0) {
    let drift = select(p.xz,p.zx,p.y > -4.0);
    let stream = drift*vec2f(2.0,0.84)-vec2f(0,t*0.91);
    let swell = mottling(stream);
    let ripple = mottling(stream*vec2f(3.0,9.0)+vec2f(swell,1.43*t));
    let wake = mottling(stream*vec2f(7.0,3.0)+2.4*ripple);
    let sky = smoothstep(0.37,0.78,0.49*swell+0.51*ripple);
    let glint = pow(max(0.0,1.0-abs(0.42-ripple)*6.0),6.0)*wake;
    let foam = smoothstep(0.69,0.88,0.42*wake+0.58*swell);
    let fresnel = pow(1.0-abs(normalize(v).y),3.0);
    colour = vec3f(0.013,0.046,0.05) + glow*(0.32*sky + 0.36*fresnel + 0.7*foam+0.93*glint);
  } else if (kind == 14.0) {
    let sheet = vec2f(p.x,p.y+3.7*t);
    let spray = mottling(sheet*vec2f(21.0,1.43));
    let streak = mottling(sheet*vec2f(77.0,3.4)+spray*1.9);
    colour = (glow+vec3f(0.23,0.42,0.45))*(0.12+0.74*streak*streak+0.47*spray);
  } else {
    var course = uv*vec2f(1.24,2.56)+0.031*grain;
    course.x += 0.5*floor(course.y);
    let edge = abs(fract(course)-0.5);
    let joint = 0.54+0.46*(1.0-smoothstep(0.462,0.495,max(edge.x,edge.y)));
    let block = surfaceHash(floor(course));
    let stain = mottling(uv*vec2f(9.0,0.88));
    let damp = smoothstep(0.4,0.91,0.7*patina+0.3*stain);
    let stone = mix(vec3f(0.75,0.65,0.51),vec3f(0.18,0.27,0.21),damp);
    let relief = joint * (0.38+0.39*block+0.28*grain+0.17*dust);
    let bounce = mottling(uv*vec2f(4.0,9.0)+vec2f(t*0.53,0.72*sin(t+uv.x*4.0)));
    let pool = vec3f(0.022,0.083,0.096)*bounce*(1.0-smoothstep(-7.4,-4.1,p.y));
    colour = stone*relief*glow*(0.51+0.51*shade)+pool;
    if (kind == 17.0) {
      colour = (stone*0.79+0.19)*glow*(0.73+0.26*grain+0.13*dust)*(0.88+0.17*shade);
    }
    colour *= 0.47+0.53*smoothstep(-7.6,-7.04,p.y);
    if (n.y < -0.95 && p.y > -1.0) { colour *= 0.33; }
  }
  return mix(colour,mist,fog);
}
