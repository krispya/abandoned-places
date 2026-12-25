import { Global, R, Self, system } from 'koota';
import { vec3 } from 'math';
import { IMPACT, KNOCKS, rush } from '../../arrival/ride.ts';
import { Arrival } from '../../arrival/traits.ts';
import { IsActive, View } from '../../camera/traits.ts';
import { Dream } from '../../dream/traits.ts';
import { inHome } from '../../level/bedroom.ts';
import { flickerAt } from '../../level/flicker.ts';
import { centre } from '../../level/layout.ts';
import { CELL, cellAt } from '../../level/maze.ts';
import {
  Bedroom,
  DoorCycle,
  Flicker,
  FloorPlan,
  Outage,
  RectLight,
  Revelation,
} from '../../level/traits.ts';
import { Motion } from '../../physics/traits.ts';
import { Gait, IsPlayer } from '../../player/traits.ts';
import { Transform } from '../../spatial/traits.ts';
import { Time } from '../../time/traits.ts';
import { hearBedroom, leaveBedroom, loadRain } from './bedroom.ts';
import { announce } from './announcements.ts';
import { playImpact } from './arrival.ts';
import { roomSound } from './acoustics.ts';
import { hearCarts, type CartMotion } from './carts.ts';
import { playStep, selectFloor } from './footsteps.ts';
import { createHum, playStrike } from './rig.ts';
import { Audio } from './traits.ts';

const _forward = vec3.create();
const _up = vec3.create();

/** Puts the ears where the camera is, and brings the sound up as the player wakes. */
export const updateListener = system((world) => {
  const rig = world.get(Audio);
  if (rig?.context.state !== 'running') return;
  const view = world.queryFirst(View, IsActive)!.get(View)!;
  const { wake, forgetting } = world.get(Dream)!;

  const { listener, currentTime } = rig.context;
  vec3.transformQuat(_forward, [0, 0, -1], view.rotation);
  vec3.transformQuat(_up, [0, 1, 0], view.rotation);
  // Bedroom sounds are authored relative to the glass and the latch.
  const pose = world.get(FloorPlan)!.bedroom ? world.queryFirst(Bedroom)?.get(Bedroom) : undefined;
  const local = pose && inHome(pose, view.position[0], view.position[2]);
  if (pose) {
    vec3.rotateY(_forward, _forward, [0, 0, 0], -pose.yaw);
    vec3.rotateY(_up, _up, [0, 0, 0], -pose.yaw);
  }
  listener.positionX.value = local?.x ?? view.position[0];
  listener.positionY.value = view.position[1];
  listener.positionZ.value = local?.z ?? view.position[2];
  listener.forwardX.value = _forward[0];
  listener.forwardY.value = _forward[1];
  listener.forwardZ.value = _forward[2];
  listener.upX.value = _up[0];
  listener.upY.value = _up[1];
  listener.upZ.value = _up[2];
  // Closing the eyes on impact should muffle the room without muting the hit.
  const fall = world.get(Arrival);
  const hit = fall ? fall.age - IMPACT : -1;
  if (fall) {
    const before = fall.age - world.get(Time)!.delta;
    for (const { at, against, weight } of KNOCKS) {
      if (before < at && fall.age >= at) playImpact(rig, against, 0.6 * weight);
    }
    if (before < IMPACT && fall.age >= IMPACT) playImpact(rig, 'carpet');
  }
  rig.master.gain.setTargetAtTime(fall ? 0.9 : wake * 0.9, currentTime, 0.1);
  // The buzz above the fluorescent hum and the scuff of a shoe recede
  // first. The bass of the footfall stays to give the player their bearings.
  const muffled = hit > 0.03 ? Math.max(0, 1 - hit / 1.2) : 0;
  const cutoff = Math.min(
    rig.context.sampleRate / 2,
    22000 * 2 ** (-5.5 * Math.max(forgetting, muffled))
  );
  rig.lowpass.frequency.setTargetAtTime(cutoff, currentTime, 0.08);
});

/** Reuse a small pool of voices for nearby lights as chunks stream in and out. */
export const updateHums = system((world) => {
  const rig = world.get(Audio);
  if (rig?.context.state !== 'running') return;
  const { elapsed } = world.get(Time)!;
  const { power, locked } = world.get(DoorCycle)!;
  const outage = world.get(Outage)!;
  const [x, , z] = world.queryFirst(View, IsActive)!.get(View)!.position;
  const hums = (rig.hums ??= []);
  let count = 0;
  world.query(R(Transform, RectLight), Self).each((transform, light, entity) => {
    const p = transform.position;
    const distance = Math.hypot(p.$0 - x, p.$2 - z);
    if (distance >= 8) return;
    const seed = entity.get(Flicker)?.seed;
    const hum = (hums[count++] ??= createHum(rig, p.read(), seed !== undefined));
    const { positionX, positionY, positionZ } = hum.panner;
    if (positionX.value !== p.$0 || positionZ.value !== p.$2) {
      positionX.value = p.$0;
      positionY.value = p.$1;
      positionZ.value = p.$2;
      hum.level = 1;
    }
    hum.failing = seed !== undefined;
    const mains = locked ? power + (1 - power) * light.reserve : light.switched ? power : 1;
    const supply = light.circuit === outage.circuit ? mains * outage.power : mains;
    const level = supply * (seed === undefined ? 1 : flickerAt(seed, elapsed));
    // One strike a frame, even where the panel by the door is also the failing one.
    const restored = light.switched && hum.level === 0 && level > 0 && Math.floor(p.$2 / CELL) === -4;
    if (restored || (hum.failing && level - hum.level > 0.35)) playStrike(rig, hum);
    hum.level = level;
    hum.gain.gain.setTargetAtTime(
      Math.min(1, (8 - distance) / 2) * (hum.failing ? 0.25 * supply + level * 1.1 : level),
      rig.context.currentTime,
      0.012
    );
  });
  for (; count < hums.length; count++)
    hums[count]!.gain.gain.setTargetAtTime(0, rig.context.currentTime, 0.012);
});

/** Plays every footfall the walk cycle has counted since the last frame. */
export const playFootsteps = system((world) => {
  world.query(R(Gait), Global(Audio), IsPlayer).each((gait, rig) => {
    if (rig.steps === undefined || rig.context.state !== 'running' || gait.steps - rig.steps > 2) {
      // Nothing to catch up on after a pause
      rig.steps = gait.steps;
      return;
    }
    while (rig.steps < gait.steps) {
      rig.steps++;
      playStep(rig, gait.amount, rig.steps % 2 === 0);
    }
  });
});

/** The carts are the only things loose enough to be knocked about. */
export const playCarts = system((world) => {
  const rig = world.get(Audio);
  const { delta } = world.get(Time)!;
  if (rig?.context.state !== 'running' || delta <= 0) return;
  const moving: CartMotion[] = [];
  world.query(R(Transform, Motion)).each(({ position }, { velocity, spin, knock, support }) => {
    const [x, y, z] = position.read();
    const speed = Math.hypot(velocity.$0, velocity.$1, velocity.$2);
    moving.push({ x, y, z, speed, spin, knock, support });
  });
  hearCarts(rig, moving, delta);
});

/** The station that can be heard once the place has begun to forget. */
export const playAnnouncements = system((world) => {
  const rig = world.get(Audio);
  if (rig?.context.state !== 'running') return;
  const { position } = world.queryFirst(View, IsActive)!.get(View)!;
  announce(rig, world.get(Time)!.elapsed, world.get(FloorPlan)!.forgets, position);
});

/** Use the floor under the player, even when the camera lags behind on a stair or threshold. */
export const updateRoom = system((world) => {
  const rig = world.get(Audio);
  if (rig?.context.state !== 'running') return;
  const plan = world.get(FloorPlan)!;
  if (plan.bedroom) {
    hearBedroom(rig, world.get(Revelation)!.since, world.get(Time)!.delta);
    return;
  }
  if (rig.home) leaveBedroom(rig);
  if (plan.finalRoom) rig.rain ??= loadRain(rig.context);
  const now = rig.context.currentTime;
  const { breath } = world.get(Dream)!;
  world.query(R(Transform), IsPlayer).each(({ position }) => {
    const x = position.$0,
      z = position.$2;
    const col = Math.floor(x / CELL),
      row = Math.floor(z / CELL);
    const site = plan.at(col, row);
    // An anteroom swap replaces its sites even if the player has not moved.
    if (site !== rig.site) {
      rig.site = site;
      const cell = cellAt(plan, col, row);
      if (cell.floor === 'linoleum' || cell.floor === 'carpet') void selectFloor(rig, cell.floor);
      else rig.footsteps.floor = undefined;
      const sound = roomSound(site.room, cell);
      rig.room.near.gain.setTargetAtTime(sound.near, now, 0.09);
      rig.room.far.gain.setTargetAtTime(sound.far, now, 0.09);
      rig.room.damping.frequency.setTargetAtTime(sound.cutoff, now, 0.12);
      rig.duct.frequency.setTargetAtTime(sound.air, now, 0.65);
    }
    const { room } = site;
    let wind = 0;
    if (room.kind === 'garden') {
      const dx = x - (centre(room.x, room.width) + 0.5) * CELL;
      const dz = z - (centre(room.z, room.length) + 0.5) * CELL;
      wind = 0.09 * Math.max(0, 1 - Math.hypot(dx, dz) / 5) * breath;
    }
    const age = world.get(Arrival)?.age;
    // The air is already going past in the dark, and rises with the speed.
    const air = age === undefined || age >= IMPACT ? 0 : 0.25 + 0.75 * rush(age);
    rig.wind.gain.setTargetAtTime(wind + 1.1 * air, now, age === undefined ? 0.65 : 0.046);
    rig.draft.gain.setTargetAtTime(
      0.075 + (age === undefined ? (breath - 1) * 0.38 : 0.5 * air),
      now,
      age === undefined ? 0.45 : 0.12
    );
  });
});
