// How a floor lamp falls over by itself: it teeters on the edge of its foot, goes, bounces on
// the rim of its shade and rolls. The shade is wider than the foot, so a lamp on its side is a
// long cone and rolls in an arc about the point where its sides would meet.

import { quat, vec3, type Quat } from 'math';

type State = {
  /** Where it stood, and which way it was turned. */
  x: number;
  z: number;
  yaw: number;
  /** The way it falls. */
  heading: number;
  /** Which way it rolls from there: 1 or -1. */
  way: number;
  /** Seconds since it began, or below zero while it stands. */
  time: number;
  /** How far over it is, in radians, and how fast it is going. */
  angle: number;
  speed: number;
  /** How far it has turned about its own axis, and how fast. */
  spin: number;
  spinSpeed: number;
  landed: boolean;
};

// In metres. Keep in step with scripts/floor-lamp.py.
const FOOT = 0.137;
const RIM = 0.178;
/** How high the lower rim of the shade is. */
const RIM_HEIGHT = 1.221;

/** Half the angle of the cone it makes. */
const TAPER = Math.atan2(RIM - FOOT, RIM_HEIGHT);
const LYING = Math.PI / 2 - TAPER;
/** From the point it rolls about to its foot, along the floor. */
const REACH = FOOT / Math.sin(TAPER);

const TEETER = 1.7;
/** How far over it leans the last time, just past where it balances. */
const TOO_FAR = 0.16;
const BALANCE = 0.13;

/** Moves it on by `delta` seconds. Returns false once it lies still. */
export function stepTopple(lamp: State, delta: number): boolean {
  const steps = Math.max(1, Math.ceil(delta * 240));
  const dt = delta / steps;
  let moving = false;
  for (let i = 0; i < steps; i++) {
    lamp.time += dt;
    if (lamp.time < TEETER) {
      // Each lean goes further than the last. It is at the end of one when it goes.
      const t = lamp.time / TEETER;
      const lean = Math.sin(t * Math.PI * 2.5) ** 2;
      lamp.angle = (0.02 + (TOO_FAR - 0.02) * t * t) * lean;
      moving = true;
      continue;
    }
    if (lamp.angle < LYING || lamp.speed !== 0) {
      lamp.speed += 8.5 * Math.sin(lamp.angle - BALANCE) * dt;
      lamp.angle += lamp.speed * dt;
      if (lamp.angle >= LYING) {
        lamp.angle = LYING;
        lamp.speed = lamp.speed > 0.5 ? -0.26 * lamp.speed : 0;
        if (!lamp.landed) lamp.spinSpeed = lamp.way * 10.5;
        lamp.landed = true;
      }
      moving = true;
    }
    if (lamp.landed && (Math.abs(lamp.spinSpeed) > 0.004 || Math.abs(Math.sin(lamp.spin)) > 0.004)) {
      // The switch and its chain are heavier on one side, so it rocks before it comes to rest.
      lamp.spinSpeed -= (0.62 * lamp.spinSpeed + 3 * Math.sin(lamp.spin)) * dt;
      lamp.spin += lamp.spinSpeed * dt;
      moving = true;
    }
  }
  return moving;
}

/** Which way it points along the floor after rolling this far. */
const bearing = (lamp: State) => lamp.heading - lamp.spin * Math.sin(TAPER);

/** Puts the lamp's foot and its turn in `position` and `rotation`. */
export function poseTopple(lamp: State, position: [number, number, number], rotation: Quat) {
  const { heading, angle } = lamp;
  const turn = bearing(lamp);
  // The point of the floor it bears on, carried round the point it rolls about.
  const footX = lamp.x + FOOT * Math.sin(heading) + REACH * (Math.sin(turn) - Math.sin(heading));
  const footZ = lamp.z + FOOT * Math.cos(heading) + REACH * (Math.cos(turn) - Math.cos(heading));
  position[0] = footX - FOOT * Math.cos(angle) * Math.sin(turn);
  position[1] = FOOT * Math.sin(angle);
  position[2] = footZ - FOOT * Math.cos(angle) * Math.cos(turn);
  quat.setAxisAngle(rotation, [0, 1, 0], turn);
  quat.rotateX(rotation, rotation, angle);
  quat.rotateY(rotation, rotation, lamp.spin + lamp.yaw - heading);
}

/** How far it turns along the floor before it rests, to either side. */
const SWEEP = 0.62;

type Bounds = { minX: number; maxX: number; minZ: number; maxZ: number };

/**
 * A way to fall that keeps all of it inside the room, off whoever is watching and off the obstacles. It goes across
 * their view if it can, and rolls towards them. The light leaves both ends of the shade, so a
 * fall that turns one of them on an obstacle in view, and throws its shadow up a wall, is better.
 */
export function chooseFall(
  x: number,
  z: number,
  room: Bounds,
  watcherX: number,
  watcherZ: number,
  obstacles: readonly { x: number; z: number }[] = []
) {
  const toward = Math.atan2(watcherX - x, watcherZ - z);
  const inView = (px: number, pz: number) => {
    const ahead = -(px - watcherX) * Math.sin(toward) - (pz - watcherZ) * Math.cos(toward);
    return ahead > 0.8 * Math.hypot(px - watcherX, pz - watcherZ);
  };
  let best: { heading: number; way: number } | undefined;
  let least = Infinity;
  for (let i = 0; i < 24; i++) {
    const heading = (i * Math.PI) / 12;
    for (const way of [1, -1]) {
      let clear = true;
      let shadows = 0;
      for (let k = 0; k <= 8 && clear; k++) {
        const turn = heading - (way * SWEEP * k) / 8;
        for (const along of [0, 0.4, 0.8, 1.2, 1.6]) {
          const reach = REACH + along;
          const px = x + (FOOT - REACH) * Math.sin(heading) + reach * Math.sin(turn);
          const pz = z + (FOOT - REACH) * Math.cos(heading) + reach * Math.cos(turn);
          clear &&= px > room.minX && px < room.maxX && pz > room.minZ && pz < room.maxZ;
          clear &&= Math.hypot(px - watcherX, pz - watcherZ) > 1;
          clear &&= obstacles.every((o) => Math.hypot(px - o.x, pz - o.z) > 0.55);
        }
      }
      if (!clear) continue;
      // Over the end of the roll, where it slows down and stays.
      for (let k = 3; k <= 6; k++) {
        const turn = heading - (way * SWEEP * k) / 8;
        const [dx, dz] = [Math.sin(turn), Math.cos(turn)];
        const bulbX = x + (FOOT - REACH) * Math.sin(heading) + (REACH + 1.3) * dx;
        const bulbZ = z + (FOOT - REACH) * Math.cos(heading) + (REACH + 1.3) * dz;
        let shown = 0;
        for (const o of obstacles) {
          const [ox, oz] = [o.x - bulbX, o.z - bulbZ];
          const away = Math.hypot(ox, oz);
          // Both it and where its shadow falls behind it have to be in view.
          if (!inView(o.x, o.z) || !inView(o.x + (1.8 * ox) / away, o.z + (1.8 * oz) / away))
            continue;
          const end = (ox * dx + oz * dz) / away;
          // The top of the shade is narrow. The bottom is wide, but the foot is in the middle.
          const lit = end > 0.9 || (end < -0.55 && end > -0.96);
          if (lit) shown = Math.max(shown, Math.min(1, 2.2 / away));
        }
        shadows += shown / 4;
      }
      const off = Math.atan2(Math.sin(heading - toward), Math.cos(heading - toward));
      // A quarter turn from the watcher, then closing on them.
      const cost = Math.abs(Math.abs(off) - 1.45) + (off * way > 0 ? 0 : 0.8) - 2 * shadows;
      if (cost < least) {
        least = cost;
        best = { heading, way };
      }
    }
  }
  return best;
}

/** Where a point on its axis is, this far up from its foot. */
export function alongTopple(position: ArrayLike<number>, rotation: Quat, height: number) {
  const up = vec3.transformQuat(vec3.create(), [0, height, 0], rotation);
  return [position[0]! + up[0], position[1]! + up[1], position[2]! + up[2]] as const;
}
