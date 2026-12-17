import type { World } from 'koota';
import { Dream } from '../../dream/traits.ts';
import { MoveInput } from '../../input/traits.ts';
import { FloorPlan, Passage } from '../../level/traits.ts';
import { CELL } from '../../level/maze.ts';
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
      /** Skips the slow fade in. */
      wake: () => world.set(Dream, { wake: 1 }),
      teleport: playerActions(world).teleport,
      move: (x: number, y: number, sprint = false) => world.set(MoveInput, { x, y, sprint }),
      /** The seed of this session's maze. */
      seed: world.get(FloorPlan)!.seed,
      passage: () => world.get(Passage),
      plan: (number: number) => world.get(FloorPlan)!.wing(0, 1 - number).anchor,
      wing: (x: number, z: number) => world.get(FloorPlan)!.wing(x, z).rooms,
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
