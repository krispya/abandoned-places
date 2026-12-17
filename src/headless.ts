// The game with no frontend: the maze, the physics and the player, walking forward.

import { MoveInput } from './input/traits.ts';
import { createPhysics } from './physics/context.ts';
import { Dream } from './dream/traits.ts';
import { Chunk } from './level/traits.ts';
import { RigidBody } from './physics/traits.ts';
import { Gait, Head, IsPlayer } from './player/traits.ts';
import { runSchedule } from './schedule.ts';
import { createWorld } from './world.ts';

const world = createWorld(await createPhysics());
world.set(MoveInput, { y: 1 });

let frame = 0;
setInterval(() => {
  runSchedule(world, performance.now());
  if (frame++ % 30 !== 0) return;
  world.query(Head, Gait, IsPlayer).each((head, gait) => {
    const [x, y, z] = head.position.read();
    const chunks = world.query(Chunk).length;
    const bodies = world.query(RigidBody).length;
    const depth = world.get(Dream)!.depth.toFixed(2);
    console.log(
      `eyes ${x.toFixed(2)} ${y.toFixed(2)} ${z.toFixed(2)}  steps ${gait.steps}  depth ${depth}  chunks ${chunks}  bodies ${bodies}`
    );
  });
}, 1000 / 60);
