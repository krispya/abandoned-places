// Cool light from the window grazes the casing and spreads onto white carpet.
fn blueSpill(p: vec3f) -> vec3f {
  let d = abs(p.xz - frame.home.xy);
  let edge = max(d.x-0.44, 0.0);
  let pool = exp(-3.1*edge*edge/(1.0+d.y) - 0.75*d.y*d.y - 2.5*p.y);
  let jamb = exp(-3.5*edge - 2.7*d.y - 3.0*max(0.0,p.y-2.0));
  let bounce = exp(-0.9*dot(d,d) - 0.6*abs(p.y-1.0));
  return vec3f(0.028,0.17,0.63) * (pool+0.82*jamb+0.42*bounce) * frame.home.z;
}

// Stationary beads and larger raindrops that gather, run, then leave a trail.
fn bead(uv: vec2f, t: f32, slide: bool) -> vec3f {
  let cell = floor(uv);
  let seed = surfaceHash(cell);
  let time = t*(0.17+seed*0.19)+seed*13.0;
  let age = fract(time);
  let centre = vec2f(0.17+0.66*surfaceHash(cell+floor(time)), 0.17+0.66*seed);
  var offset = fract(uv)-centre;
  var trail = 0.0;
  if (slide) {
    let drop = 0.45 - 0.9*smoothstep(0.18,0.98,age);
    offset.y = (fract(uv.y) - 0.5 - drop)*5.5;
    offset.x += 0.043*sin(uv.y*14.0 + seed*20.0);
    trail = exp(-1050.0*offset.x*offset.x)*smoothstep(0.08,0.2,offset.y)*
            (1.0-smoothstep(0.22,1.86,offset.y)) * (1.0-age);
  }
  let r = (0.063+0.10*seed)*smoothstep(0.0,0.06,age)*(1.0-smoothstep(0.83,1.0,age));
  let dome = 1.0-smoothstep(0.5*r, r+0.012, length(offset));
  return vec3f(offset*dome/(r+0.002),dome+0.7*trail);
}

// Short, slanting streaks outside the pane move much faster than water on it.
fn shower(uv: vec2f, t: f32) -> f32 {
  let q = vec2f((uv.x+0.118*uv.y)*108.0,uv.y*3.3+t*9.6);
  let seed = surfaceHash(floor(q));
  let d = fract(q)-vec2f(0.15+0.7*seed,0.5);
  return smoothstep(0.69,0.98,seed)*exp(-98.0*d.x*d.x-33.0*d.y*d.y);
}

fn rainyWindow(p: vec3f, eye: vec3f) -> vec3f {
  let t=frame.cameraPos.w;
  let uv = vec2f(select(p.x,p.z,p.x < -5.0),p.y);
  let rain = bead(uv*vec2f(10,1.95),t,true)+bead(uv*31.0,t,false)+bead(uv*68.0,t*0.7,false)*0.56;
  let ray = -normalize(eye);
  let sight = vec2f(select(ray.x,ray.z,p.x < -5.0),ray.y)+rain.xy*0.16;
  let cloud = mottling(sight*vec2f(6,9)+vec2f(t*0.016,0));
  let sky = mix(vec3f(0.009,0.022,0.055),vec3f(0.066,0.147,0.278),cloud);
  // Out of focus trees across the street, with a handful of lights behind them.
  let crown = 0.04 + 0.31*mottling(sight*vec2f(6,2)) + 0.084*mottling(sight*24.0);
  let trees = vec3f(0.002,0.009,0.017)*(0.8+0.52*cloud);
  var colour = mix(trees,sky,smoothstep(crown-0.08,crown+0.09,sight.y));
  let lamps = fract(sight*vec2f(8,13))-0.5;
  let light = smoothstep(0.61,0.94,surfaceHash(floor(sight*vec2f(8,13))));
  colour += vec3f(0.96,0.38,0.09)*exp(-38.0*dot(lamps,lamps))*light*(1.0-smoothstep(0.0,0.18,sight.y));
  colour += vec3f(0.07,0.12,0.18)*shower(uv+sight*0.38,t);
  let silver = pow(max(0.0,1.0-2.0*length(rain.xy-vec2f(-0.29,0.36))),4.0);
  return colour*(1.0-0.39*min(rain.z,1.0)) + vec3f(0.7,0.82,0.99)*(silver*1.2+0.085*rain.z);
}

// The bright office is visible right down the landing. Warm reflected
// light falls off along the runner and climbs the end walls.
fn landingLight(p: vec3f, c: vec3f) -> vec3f {
  let d = p.xz-frame.homeDoors.zw;
  let edge = max(0.0, abs(d.y)-0.46);
  let glow = exp(-0.93*abs(d.x)-2.6*edge-1.9*max(0.0,p.y-2.0));
  let streak = exp(-0.53*abs(d.x)-3.8*edge-6.0*p.y);
  return c + vec3f(0.92,0.54,0.115) * (0.52*glow + 0.44*streak) * (0.32+0.9*c);
}

fn homeVector(v: vec3f) -> vec3f {
  let c = frame.homePose.z;
  let s = frame.homePose.w;
  return vec3f(c*v.x-s*v.z,v.y,c*v.z+s*v.x);
}

fn homeSurface(world: vec3f, normal: vec3f, base: vec3f, kind: f32) -> vec3f {
  let p = homeVector(world-vec3f(frame.homePose.x,0.0,frame.homePose.y));
  let n = homeVector(normal);
  let eye = homeVector(frame.cameraPos.xyz-world);
  let entry = frame.homeDoors.xy;
  let landing = frame.homeDoors.zw;
  // The maze supplies the jambs. Keep the baked back wall intact for
  // when the player turns around, and reveal only the room facing the copies.
  if (frame.home.w < 0.0) {
    if (p.x < -2.49 || p.z > entry.y + 0.06) { discard; }
    if (p.z > entry.y-0.21 && abs(p.x-entry.x)<DOOR_WIDTH*0.5+0.02 && p.y<DOOR_HEIGHT+0.02 && p.y>0.005) { discard; }
  }
  if (p.x < landing.x+0.15 && abs(p.z-landing.y)<0.58 && p.y<2.39 && p.y>0.005) { discard; }
  let open = frame.home.z;
  var c = base;
  if (kind == 14.0) {
    c = rainyWindow(p,eye);
  } else if (kind == 15.0) {
    let cool = smoothstep(-2.53,-2.30,p.x);
    let glow = mix(vec3f(0.35,0.18,0.075),vec3f(0.043,0.066,0.125),cool);
    let key = normalize(vec3f(0.42,0.71,-0.52));
    let spec = pow(max(0.0,dot(reflect(-normalize(eye),n),key)),18.0);
    c = base * glow * (0.61+0.4*dot(n,key)) + (0.015+0.14*base.x)*spec;
  } else {
    let path = max(0.0,p.x+2.37);
    let footprint = exp(-1.67*path*path-2.72*(p.z-1.58)*(p.z-1.58));
    // The warm strip under the closed door widens as the hall is revealed.
    if(p.x > -2.37) {
      c *= 1.0-(1.0-open)*0.48*footprint;
      c += vec3f(0.25,0.108,0.029)*footprint*exp(-2.1*p.y)*(open+0.53*exp(-15.0*path));
    }
  }
  if (p.x < -2.35) { c = landingLight(p,c); }
  return c;
}
