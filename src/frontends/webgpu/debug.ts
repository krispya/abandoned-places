import type { World } from 'koota';
import { directorActions } from '../../director/actions.ts';
import { Direction } from '../../director/traits.ts';
import { Dome } from '../../dome/traits.ts';
import { Dream } from '../../dream/traits.ts';
import { Figure, Stand } from '../../figure/traits.ts';
import { MoveInput } from '../../input/traits.ts';
import { FloorPlan, Passage, Revelation } from '../../level/traits.ts';
import { domeIn, LAST_DOOR } from '../../level/domes.ts';
import { pieceIn } from '../../level/stands.ts';
import { lampsOf } from '../../level/lamps.ts';
import { CELL, cellAt } from '../../level/maze.ts';
import { attemptRow } from '../../level/config.ts';
import { centre } from '../../level/layout.ts';
import { levelActions } from '../../level/actions.ts';
import { playerActions } from '../../player/actions.ts';
import type { RendererContext } from './renderer.ts';

/** Puts handles on window.game for poking at the running game from the console. Development only. */
export function exposeDebug(world: World, renderer: RendererContext) {
  Object.assign(window, {
    game: {
      world,
      renderer,
      direct: directorActions(world).direct,
      direction: () => world.get(Direction),
      /** Skips the slow fade in. */
      wake: () => world.set(Dream, { wake: 1 }),
      teleport: playerActions(world).teleport,
      move: (x: number, y: number, sprint = false) => world.set(MoveInput, { x, y, sprint }),
      /** The seed of this session's maze. */
      seed: world.get(FloorPlan)!.seed,
      passage: () => world.get(Passage),
      plan: (number: number) => world.get(FloorPlan)!.wing(0, 1 - number).anchor,
      wing: (x: number, z: number) => world.get(FloorPlan)!.wing(x, z).rooms,
      /** Stands in the doorway of the first room whose lamp falls over, facing it. */
      topple: () => {
        const plan = world.get(FloorPlan)!;
        for (let number = 1; number < 40; number++) {
          for (const room of plan.wing(0, 1 - number).rooms) {
            const [lamp] = lampsOf(plan, room, cellAt(plan, room.x, room.z).wear);
            if (!lamp?.tips) continue;
            const x = (lamp.col + 0.5) * CELL + lamp.x;
            const z = (lamp.row + 0.5) * CELL + lamp.z;
            const wide = room.width > room.length;
            const px = wide ? room.x * CELL + 1 : x + 0.6;
            const pz = wide ? z + 0.6 : (room.z + room.length) * CELL - 1;
            levelActions(world).loadAround(px, pz, 1);
            world.set(Dream, { wake: 1 });
            playerActions(world).teleport([px, 0, pz], Math.atan2(px - x, pz - z));
            return number;
          }
        }
        return undefined;
      },
      forget: () => levelActions(world).forget(world.get(FloorPlan)!.at(0, LAST_DOOR + 2).room),
      dome: () => world.get(Dome),
      /** Stands in front of a dome or a stand, by where it is on the plan. */
      go: (x: number, z: number, tx: number, tz: number) => {
        levelActions(world).loadAround(x, z, 2);
        playerActions(world).teleport([x, 0, z], Math.atan2(x - tx, z - tz));
      },
      piece: (sx: number, sz: number) => pieceIn(world.get(FloorPlan)!, sx, sz),
      domeIn: (sx: number, sz: number) => {
        const plan = world.get(FloorPlan)!;
        return domeIn(plan, sx, sz, plan.remembered);
      },
      revelation: () => world.get(Revelation),
      stands: () => Array.from(world.query(Stand)).map((entity) => [...entity.get(Stand)!.position]),
      figure: () => world.get(Figure),
      /** Stands in the door of an attempt to remember the office, facing in. */
      attempt: (number: number) => {
        const row = attemptRow(number);
        const px = CELL / 2;
        const pz = row * CELL + 0.3;
        levelActions(world).loadAround(px, pz, 1);
        world.set(Dream, { wake: 1 });
        playerActions(world).teleport([px, 0, pz], Math.PI);
        return world.get(FloorPlan)!.at(0, row).room;
      },
      /** Inspect one example of a landmark. Play has no preferred heading. */
      room: (number: number, branch = 0) => {
        const room = world.get(FloorPlan)!.wing(0, 1 - number).anchor;
        const x =
          room.kind === 'tunnel'
            ? room.x + (room.variant % 2 === 0 ? 0 : 6)
            : centre(room.x, room.width);
        const z = room.z + (branch === 0 ? room.length - 1 : 0);
        const px = (x + 0.5) * CELL,
          pz = (z + 0.5) * CELL;
        levelActions(world).loadAround(px, pz, 1);
        world.set(Dream, { wake: 1 });
        playerActions(world).teleport([px, 0, pz], branch === 0 ? 0 : Math.PI);
      },
    },
  });
}
