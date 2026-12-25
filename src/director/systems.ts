import { Global, R, Self, system, type World } from 'koota';
import { LAST } from '../level/config.ts';
import { BULB_HEIGHT } from '../level/lamps.ts';
import { CELL, cellKey } from '../level/layout.ts';
import { alongTopple } from '../level/topple.ts';
import { CartPile, DoorCycle, FloorPlan, Outage, Passage, Topple } from '../level/traits.ts';
import { IsPlayer } from '../player/traits.ts';
import { Transform } from '../spatial/traits.ts';
import { Time } from '../time/traits.ts';
import { Direction, Director, type Place } from './traits.ts';

function follow(value: number, target: number, delta: number, rise: number, fall: number) {
  const goal = Number.isFinite(target) ? Math.max(0, Math.min(1, target)) : 0;
  return value + (goal - value) * (1 - Math.exp(-delta / (goal > value ? rise : fall)));
}

/** Seconds until a lamp or a heap of carts has done the best of its falling. */
const FALL = 6;

/** The nearest thing coming down around here, by the part of it worth watching. */
function happening(world: World, here: Pick<Place, 'x' | 'z'>) {
  let nearest: Place | undefined;
  let least = 14;
  function consider(place: Place) {
    const d = Math.hypot(place.x - here.x, place.z - here.z);
    if (d >= least) return;
    least = d;
    nearest = place;
  }
  world.query(R(CartPile)).each(({ x, z, time }) => {
    // From the top of the heap down to the floor.
    if (time >= 0 && time < FALL) consider({ x, y: 1 + 1.6 * Math.exp(-time), z });
  });
  world.query(R(Topple), Self).each(({ time }, entity) => {
    if (time < 0 || time >= FALL) return;
    const { position, rotation } = entity.get(Transform)!;
    const [x, y, z] = alongTopple(position, rotation, BULB_HEIGHT);
    consider({ x, y, z });
  });
  return nearest;
}

/** A cut is sudden and takes time to shake off. A new room holds attention for a few seconds.
 * The further from the familiar, the more of the scene is left unexplained. */
export const updateDirection = system((world) => {
  world
    .query(
      Global(Direction, Director),
      R(Transform, Global(Time, FloorPlan, DoorCycle, Outage, Passage)),
      IsPlayer
    )
    .each((direction, director, { position }, { elapsed, delta }, plan, cycle, outage, passage) => {
      const { room } = plan.at(Math.floor(position.$0 / CELL), Math.floor(position.$2 / CELL));
      const key = cellKey(room.x, room.z);
      if (director.room !== key) {
        director.room = key;
        director.arrived = elapsed;
      }
      const cue = elapsed < director.until ? director.cue : undefined;
      const cut = 1 - Math.min(1, cycle.power, outage.power);
      const newness = Math.exp(-(elapsed - director.arrived) / 6);
      const unusual =
        (room.crossings === 0 && room.kind !== 'office') ||
        room.kind === 'television' ||
        room.kind === 'chroma' ||
        room.cartWall !== undefined;
      const attempt = plan.revealed || plan.bedroom ? 0 : (room.attempt ?? 0);
      const desperation = Math.min(1, (attempt / LAST) ** 1.6);
      // An abrupt cut can startle. Staying in the same stripped room is worse.
      const repeats =
        plan.finalRoom && !plan.bedroom
          ? Math.hypot(
              position.$0 / CELL - plan.finalRoom.x - 1.5,
              position.$2 / CELL - plan.finalRoom.z - 1.5
            ) / 4
          : 0;
      const fear = Math.max(cut * 0.62, attempt >= LAST ? 0.4 + 0.48 * repeats : 0);
      const tension = desperation * 0.88 + 0.08 + passage.depth * 0.28 + cut * 0.92;
      const point = cue?.point ?? happening(world, { x: position.$0, z: position.$2 });
      const interest = point ? 1 : desperation * 0.18 + 0.38 + newness * 0.35 + (unusual ? 0.27 : 0);
      const mystery =
        desperation * 0.4 +
        0.24 +
        passage.depth * 0.45 +
        passage.forgetting +
        (!plan.bedroom && (room.attempt !== undefined || unusual) ? 0.3 : 0);
      direction.point = point;
      direction.tension = follow(direction.tension, cue?.tension ?? tension, delta, 0.12, 3.5);
      direction.fear = follow(direction.fear, cue?.fear ?? fear, delta, 0.24, 1.15);
      direction.interest = follow(direction.interest, cue?.interest ?? interest, delta, 0.55, 2);
      direction.mystery = follow(direction.mystery, cue?.mystery ?? mystery, delta, 1.4, 3);
    });
});
