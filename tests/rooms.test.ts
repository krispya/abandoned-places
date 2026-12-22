/// <reference types="node" />
import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { IsActive, View } from '../src/camera/traits.ts';
import { Dream } from '../src/dream/traits.ts';
import { Activity, MoveInput } from '../src/input/traits.ts';
import { levelActions } from '../src/level/actions.ts';
import { MAX_DROP } from '../src/level/floors.ts';
import { anterooms, centre, Edge, SPAN, type Layout } from '../src/level/layout.ts';
import { CELL, cellAt, CHUNK_CELLS, createMaze, SIDES } from '../src/level/maze.ts';
import { Chunk, ChunkCells, DoorCycle, FloorPlan, Outage, Passage } from '../src/level/traits.ts';
import { createPhysics } from '../src/physics/context.ts';
import { RigidBody } from '../src/physics/traits.ts';
import { playerActions } from '../src/player/actions.ts';
import { IsPlayer, Look, Velocity } from '../src/player/traits.ts';
import { runSchedule } from '../src/schedule.ts';
import { Transform } from '../src/spatial/traits.ts';
import { createWorld } from '../src/world.ts';

type Point = [number, number];
function flood(layout: Layout, sx: number, sz: number, start: Point, bypass?: 'office' | 'tunnel') {
  const queue = [start];
  const paths = new Map<string, Point[]>([[start.join(), [start]]]);
  const exits = new Set<number>();
  for (let i = 0; i < queue.length; i++) {
    const [x, z] = queue[i]!;
    for (const [side, [dx, dz]] of SIDES.entries()) {
      const nx = x + dx,
        nz = z + dz;
      const owner = layout.at(Math.min(x, nx), Math.min(z, nz));
      if ((dx ? owner.east : owner.north) === Edge.wall) continue;
      if (
        nx < (sx - 0.5) * SPAN ||
        nx >= (sx + 0.5) * SPAN ||
        nz < (sz - 0.5) * SPAN ||
        nz >= (sz + 0.5) * SPAN
      ) {
        exits.add(side);
        continue;
      }
      const site = layout.at(nx, nz);
      if (site.room.kind === bypass) continue;
      if (site.void) assert.fail('A gap leads outside the playable floor');
      const next: Point = [nx, nz];
      if (paths.has(next.join())) continue;
      paths.set(next.join(), [...paths.get([x, z].join())!, next]);
      queue.push(next);
    }
  }
  return { paths, exits };
}

await test('every generated room connects, with a loop around the office and routes in all four directions', () => {
  const patterns = new Set<string>();
  for (let seed = 0; seed < 48; seed++) {
    const layout = createMaze(seed);
    for (let i = 0; i < 8; i++) {
      const sx = i % 2 === 0 ? 0 : i,
        sz = sx ? 0 : -i;
      const { anchor } = layout.wing(sx, sz);
      // The fold is a shortcut. The rest of the wing must also be reachable on foot.
      const { paths, exits } = flood(
        layout,
        sx,
        sz,
        [(sx - 0.5) * SPAN, (sz - 0.5) * SPAN],
        'tunnel'
      );
      assert.equal(exits.size, 4);
      const bypassed = anchor.kind === 'tunnel' ? anchor.width * anchor.length : 0;
      assert.equal(paths.size, SPAN * SPAN - bypassed);
    }
    const loop = flood(layout, 0, 0, [0, -3], 'office');
    assert.equal(loop.paths.size, SPAN * SPAN - 9);
    patterns.add(JSON.stringify(['0,1', '-9,9', '8,-8'].map((key) => loop.paths.get(key))));
  }
  assert.equal(patterns.size, 48);
});

await test('a wing is stable across eviction and different exploration orders', () => {
  const plan = createMaze(23);
  const a = plan.wing(-2, 5);
  const snapshot = (wing: typeof a) =>
    Array.from({ length: SPAN * SPAN }, (_, i) =>
      wing.at(-50 + (i % SPAN), 90 + Math.floor(i / SPAN))
    );
  for (let i = 1; i <= 40; i++) plan.wing(i, 0);
  const b = plan.wing(-2, 5);
  assert.notEqual(a, b);
  assert.deepEqual(snapshot(a), snapshot(b));
});

await test('only the garden loses a single ceiling panel across the seven landmarks', () => {
  for (let seed = 0; seed < 16; seed++) {
    const plan = createMaze(seed);
    for (let stage = 0; stage < 7; stage++) {
      const room = plan.wing(0, -stage).anchor;
      let missing = 0;
      for (let x = room.x; x < room.x + room.width; x++) {
        for (let z = room.z; z < room.z + room.length; z++) {
          const cell = cellAt(plan, x, z);
          assert.ok(cell.height > 0);
          if (cell.light < 0) missing++;
          for (const prop of cell.props) {
            if (prop.drift) assert.ok(prop.y! + prop.drift < cell.height);
          }
        }
      }
      assert.equal(missing, room.kind === 'garden' ? 1 : 0);
    }
  }
});

async function walkTest(seed: number) {
  const world = createWorld(await createPhysics(), seed);
  // Keep control while standing still to observe room changes.
  world.set(Activity, { held: true });
  const player = world.queryFirst(IsPlayer)!;
  let frame = 0;
  const step = (dx: number, dz: number) => {
    const { yaw } = player.get(Look)!;
    world.set(MoveInput, {
      x: dx * Math.cos(yaw) - dz * Math.sin(yaw),
      y: -dx * Math.sin(yaw) - dz * Math.cos(yaw),
    });
    runSchedule(world, (frame++ * 1000) / 30);
  };
  const position = () => player.get(Transform)!.position;
  function walk(col: number, row: number) {
    for (let i = 0; i < 350; i++) {
      const [x, , z] = position();
      const dx = (col + 0.5) * CELL - x;
      const dz = (row + 0.5) * CELL - z;
      if (Math.hypot(dx, dz) < 0.07) return;
      step(dx * 2, dz * 2);
    }
    assert.fail(`Stopped at ${position().join()} walking to ${col},${row}`);
  }
  step(0, 0);
  return { world, player, position, step, walk, plan: world.get(FloorPlan)! };
}

await test('rebuilding the level keeps the visit and replaces loaded chunks and colliders once', async () => {
  const { world, plan, player, position, walk, step } = await walkTest(47);
  try {
    const level = levelActions(world);
    level.cycleAnteroom();
    for (let z = 0; z >= -3; z--) walk(0, z);
    for (let i = 0; i < 80; i++) step(0, 0);
    const cycle = world.get(DoorCycle)!;
    assert.ok(cycle.locked);
    assert.notEqual(plan.anteroom, 'empty');
    const before = Array.from(position());
    const snapshot = () =>
      Array.from(world.query(Chunk), (entity) => entity.get(Chunk)!)
        .map(({ x, z }) => x + ',' + z)
        .sort();
    const loaded = snapshot();
    const bodies = Array.from(world.query(RigidBody)).length;
    for (let pass = 0; pass < 2; pass++) {
      const previous = world.get(FloorPlan)!;
      level.rebuildRooms();
      const current = world.get(FloorPlan)!;
      assert.notEqual(current, previous);
      assert.equal(current.seed, plan.seed);
      assert.equal(current.anteroom, plan.anteroom);
      assert.deepEqual(snapshot(), loaded);
      assert.deepEqual(world.get(DoorCycle), cycle);
      assert.equal(world.queryFirst(IsPlayer), player);
      assert.deepEqual(Array.from(position()), before);
    }
    step(0, 0);
    assert.equal(Array.from(world.query(RigidBody)).length, bodies);
    assert.ok(before.every((value, i) => Math.abs(position()[i]! - value) < 0.001));
  } finally {
    world.destroy();
  }
});

await test('the office and the next two rooms stay clean, including shortcuts into another wing', () => {
  for (let seed = 0; seed < 24; seed++) {
    const plan = createMaze(seed);
    for (const room of plan.wing(0, 0).rooms) {
      const { wear } = cellAt(plan, room.x, room.z);
      if (room.crossings <= 2) assert.equal(wear, 0);
      else assert.ok(wear > 0);
    }
  }
  const plan = createMaze(0);
  assert.equal(plan.at(0, -10).room.kind, 'anteroom');
  assert.equal(plan.at(0, -11).north, Edge.open);
  assert.equal(plan.at(0, -11).room.stage, 1);
  assert.equal(cellAt(plan, 0, -11).wear, 0);
});

await test('scuffs stay light for several rooms and develop gradually across wing boundaries', () => {
  const plan = createMaze(47);
  // Follow one path from the first clean bay into the next two wings.
  const route: Point[] = [
    [2, -3],
    [5, -2],
    [4, 2],
    [1, 2],
    [1, 4],
    [0, 10],
    [1, 14],
    [-1, 18],
    [1, 19],
    [-2, 26],
    [-2, 30],
    [-5, 36],
  ];
  const wear = route.map(([x, z]) => cellAt(plan, x, z).wear);
  assert.equal(wear[0], 0);
  assert.ok(wear[1]! > 0);
  assert.ok(wear[4]! < 0.3);
  for (let i = 2; i < wear.length; i++) {
    const increase = wear[i]! - wear[i - 1]!;
    assert.ok(increase > 0 && increase < 0.08);
  }
  assert.ok(wear.at(-1)! > 0.6);

  // A second clean bay opens straight into the next wing.
  assert.equal(plan.at(9, -6).room.crossings, 2);
  assert.equal(cellAt(plan, 9, -6).wear, 0);
  assert.equal(plan.at(9, -6).east, Edge.open);
  assert.equal(cellAt(plan, 10, -6).wear, wear[1]);
  assert.ok(cellAt(plan, 0, -80).wear > wear.at(-1)!);
});

await test('the office tree repeats exactly twice in one sunken pot under a single light', () => {
  const office = cellAt(createMaze(9), -1, -1);
  const original = office.props.find((p) => p.name === 'tree')!;
  const pot = office.props.find((p) => p.name === 'pot')!;
  assert.ok(!office.breeze);
  assert.equal(office.props.filter((p) => p.name === 'tree').length, 1);
  assert.equal(pot.y, 0);
  assert.equal(pot.roll ?? 0, 0);
  assert.deepEqual([pot.x, pot.z], [original.x, original.z]);
  assert.ok(original.y! > 0 && original.y! < 0.36);
  let seen = 0;
  for (let seed = 0; seed < 48; seed++) {
    const plan = createMaze(seed);
    const rooms = plan.wing(0, 0).rooms.filter((r) => r.kind === 'planter');
    assert.ok(rooms.length <= 1);
    const room = rooms[0];
    if (!room) continue;
    seen++;
    assert.ok(room.crossings >= 3);
    let lights = 0;
    let pots = 0;
    for (let x = room.x; x < room.x + room.width; x++) {
      for (let z = room.z; z < room.z + room.length; z++) {
        const cell = cellAt(plan, x, z);
        assert.equal(cell.descent, undefined);
        // The roots can land on opposite sides of a cell or chunk boundary.
        assert.equal(cell.breeze, true);
        if (cell.light > 0) lights++;
        if (!cell.props.length) continue;
        assert.deepEqual(cell.props.map((p) => p.name).sort(), ['pot', 'tree', 'tree']);
        const vessel = cell.props.find((p) => p.name === 'pot')!;
        pots++;
        assert.equal(x + 0.5 + vessel.x / CELL, room.x + room.width / 2);
        assert.equal(z + 0.5 + vessel.z / CELL, room.z + room.length / 2);
        // The saucer's lip crosses the carpet, leaving a crescent visible.
        const lip = vessel.y! + 0.048 * vessel.scale! * Math.cos(vessel.roll!);
        assert.ok(vessel.y! < 0 && Math.abs(lip) < 0.178 * vessel.scale! * Math.sin(vessel.roll!));
        const trees = cell.props.filter((p) => p.name === 'tree');
        assert.notEqual(trees[0]!.x, trees[1]!.x);
        for (const tree of trees) {
          assert.equal(tree.scale, trees[0]!.scale);
          assert.equal(tree.yaw, original.yaw);
          assert.equal(tree.roll, original.roll);
          assert.ok(tree.scale! > original.scale!);
          assert.ok(Math.hypot(tree.x - vessel.x, tree.z - vessel.z) < 0.2 * vessel.scale!);
          // The tallest leaf of the unscaled Pachira is 1.887 metres up.
          const gap = cell.height - tree.y! - 1.887 * tree.scale!;
          assert.ok(gap > 0 && gap < 0.2);
        }
      }
    }
    assert.equal(pots, 1);
    assert.equal(lights, 1);
  }
  assert.ok(seen > 0);
});

await test('a player can reach the small plant room and walk around both sides of the pot', async () => {
  const { world, plan, walk } = await walkTest(9);
  try {
    assert.equal(plan.at(3, -5).room.kind, 'planter');
    for (const [col, row] of [
      [0, -2],
      [0, -3],
      [1, -3],
      [1, -4],
      [2, -4],
      [3, -4],
      [3, -5],
      [3, -6],
      [2, -6],
      [2, -5],
      [3, -5],
      [3, -4],
    ])
      walk(col, row);
  } finally {
    world.destroy();
  }
});

await test('inverted waiting areas stay clear of lamps, doorways and the walking path', () => {
  let rows = 0;
  for (let seed = 0; seed < 24; seed++) {
    const plan = createMaze(seed);
    for (const room of plan.wing(0, 0).rooms) {
      const cell = cellAt(plan, centre(room.x, room.width), room.z + room.length - 1);
      const chairs = cell.props.filter((prop) => prop.name === 'chair' && prop.roll === Math.PI);
      if (!chairs.length) continue;
      rows++;
      assert.equal(chairs.length, 3);
      assert.equal(room.crossings, 4);
      assert.equal(cell.light, 0);
      assert.equal(cell.north, Edge.wall);
      for (const chair of chairs) {
        assert.equal(chair.solid, false);
        assert.equal(chair.y, cell.height);
        assert.ok(chair.y! - 1.01 * chair.scale! > 1.8);
      }
    }
  }
  assert.ok(rows > 0);
});

await test('a shallow slope, short steps and a deep stair flight can be walked both ways', async () => {
  const { world, plan, walk, position } = await walkTest(47);
  try {
    // Start on the level rim of an alcove in each of the first three wings.
    for (const [x, z, direction, steps, depth] of [
      [-5, -6, 1, 0, 0.18],
      [6, -25, 1, 3, 0.48],
      [8, -31, -1, 7, MAX_DROP],
    ] as const) {
      const run = plan.at(x, z + direction).descent!;
      assert.equal(run.steps, steps);
      assert.equal(run.depth, depth);
      const px = (x + 0.5) * CELL,
        pz = (z + 0.5) * CELL;
      levelActions(world).loadAround(px, pz, 1);
      playerActions(world).teleport([px, 0, pz], 0);
      walk(x, z + 2 * direction);
      assert.ok(Math.abs(position()[1] + run.depth) < 0.01);
      walk(x, z);
      assert.ok(Math.abs(position()[1]) < 0.01);
    }
  } finally {
    world.destroy();
  }
});

await test('all doorway variants start flat and ease into slopes before the first steps', () => {
  for (let seed = 0; seed < 48; seed++) {
    const plan = createMaze(seed);
    for (const variant of anterooms) {
      assert.equal(plan.anteroom, variant);
      const wing = plan.wing(0, 0);
      for (let x = -SPAN / 2; x < SPAN / 2; x++) {
        for (let z = -SPAN / 2; z < SPAN / 2; z++) {
          const { room, descent } = wing.at(x, z);
          if (room.crossings <= 2) assert.equal(descent, undefined);
          if (!descent) continue;
          assert.ok(descent.steps <= 3);
          if (room.crossings < 5) {
            assert.equal(descent.steps, 0);
            assert.ok(descent.depth <= 0.18);
          }
        }
      }
      plan.cycleAnteroom();
    }
  }
});

await test('every anteroom keeps the only office exit and the routes around the office open', () => {
  for (let seed = 0; seed < 48; seed++) {
    const plan = createMaze(seed);
    const office = cellAt(plan, 0, -2);
    assert.equal(office.reserve, 1);
    assert.equal(cellAt(plan, 0, 0).reserve, 1);
    for (const variant of anterooms) {
      assert.equal(plan.anteroom, variant);
      for (let x = -1; x <= 1; x++) {
        assert.equal(plan.at(x, -3).north, x === 0 ? Edge.doorway : Edge.wall);
        assert.equal(plan.at(x, 0).north, Edge.wall);
      }
      for (let z = -2; z <= 0; z++) {
        assert.equal(plan.at(-2, z).east, Edge.wall);
        assert.equal(plan.at(1, z).east, Edge.wall);
      }
      assert.deepEqual(cellAt(plan, 0, -2), office);
      const room = plan.at(0, -3).room;
      let sideLights = 0;
      for (let row = -4; row >= room.z; row -= 2) {
        const panel = cellAt(plan, 0, row);
        // The hall's last panel before the window wall is failing, on the same circuit.
        const failing = variant === 'hall' && row === ((room.z + 2) & ~1);
        assert.equal(panel.light, failing ? 4 : 3);
        if (variant === 'hall') assert.equal(panel.intensity, failing ? 0.4 : 1.35);
        assert.equal(!!panel.reserve, row === -6, 'one reserve panel beyond the partition');
        for (const x of [-2, 2]) {
          const side = cellAt(plan, x, row);
          if (!side.reserve) continue;
          assert.ok(side.light > 0 && side.reserve < 0.2);
          assert.notEqual(plan.at(x === 2 ? 1 : -2, row).east, Edge.wall);
          sideLights++;
        }
      }
      assert.ok(sideLights <= 1);
      const { paths, exits } = flood(plan, 0, 0, [0, -3], 'office');
      assert.equal(paths.size, SPAN * SPAN - 9);
      assert.equal(exits.size, 4);
      plan.cycleAnteroom();
    }
  }
});

await test('each room flashes once before a black swap, and entering keeps it through a reload', async () => {
  const { world, plan, step, walk } = await walkTest(47);
  try {
    const entryCell = () => {
      const chunk = [...world.query(Chunk, ChunkCells)].find((entity) => {
        const { x, z } = entity.get(Chunk)!;
        return x === 0 && z === -1;
      });
      return chunk?.get(ChunkCells)!.cells[(CHUNK_CELLS - 4) * CHUNK_CELLS];
    };
    const seen = new Set<string>();
    let flashes = 0;
    for (let i = 0; i < 600; i++) {
      const before = plan.anteroom;
      const { power, spill } = world.get(DoorCycle)!;
      step(0, 0);
      const next = world.get(DoorCycle)!;
      if (power <= 1 && next.power > 1) {
        assert.equal(power, 1);
        flashes++;
      }
      if (before === plan.anteroom) continue;
      assert.equal(flashes, 1);
      flashes = 0;
      assert.equal(power, 0);
      assert.equal(spill, 0);
      assert.equal(next.power, 0);
      assert.equal(next.spill, 0);
      assert.deepEqual(entryCell(), cellAt(plan, 0, -4));
      if (seen.size === anterooms.length) break;
      seen.add(plan.anteroom);
    }
    assert.equal(seen.size, anterooms.length);
    assert.equal(plan.anteroom, 'records');
    playerActions(world).teleport([CELL / 2, 0, -2 * CELL + 0.55], 0);
    walk(0, -3);
    assert.ok(world.get(DoorCycle)!.locked);
    const chosen = entryCell();
    assert.ok(chosen?.props.some((prop) => prop.name === 'shelves'));
    walk(0, -2);
    for (let i = 0; i < 300; i++) step(0, 0);
    assert.equal(plan.anteroom, 'records');
    assert.equal(world.get(DoorCycle)!.power, 1);
    playerActions(world).teleport([180, 0, 180], 0);
    step(0, 0);
    assert.equal(entryCell(), undefined);
    for (let i = 1; i < 40; i++) plan.wing(i, 0);
    playerActions(world).teleport([CELL / 2, 0, -1.5 * CELL], 0);
    for (let i = 0; i < 10; i++) step(0, 0);
    assert.deepEqual(entryCell(), chosen);
  } finally {
    world.destroy();
  }
});

await test('entering during the flash stops the surge and keeps the visible room', async () => {
  const { world, plan, step } = await walkTest(47);
  try {
    world.set(DoorCycle, { remaining: 0.39 });
    step(0, 0);
    assert.ok(world.get(DoorCycle)!.power > 1);
    playerActions(world).teleport([CELL / 2, 0, -2 * CELL - 0.05], 0);
    for (let i = 0; i < 40; i++) {
      step(0, 0);
      const { locked, power, spill } = world.get(DoorCycle)!;
      assert.ok(locked);
      assert.ok(power > 0 && power <= 1);
      assert.equal(spill, 1);
      assert.equal(plan.anteroom, 'empty');
    }
    assert.equal(world.get(DoorCycle)!.power, 1);
  } finally {
    world.destroy();
  }
});

await test('crossing during the blackout keeps the last visible room and restores power', async () => {
  const { world, plan, step, walk } = await walkTest(22);
  try {
    playerActions(world).teleport([CELL / 2, 0, -2 * CELL + 0.05], 0);
    world.set(DoorCycle, { remaining: 0.21 });
    step(0, 0);
    assert.equal(world.get(DoorCycle)!.power, 0);
    assert.ok(world.get(DoorCycle)!.spill > 0);
    walk(0, -3);
    assert.ok(world.get(DoorCycle)!.locked);
    assert.equal(world.get(DoorCycle)!.power, 1);
    assert.equal(world.get(DoorCycle)!.spill, 1);
    assert.equal(plan.anteroom, 'empty');
  } finally {
    world.destroy();
  }
});

await test('the fixed anteroom keeps one dip then waits longer before another', async () => {
  const { world, plan, step, walk } = await walkTest(47);
  try {
    // Approach at walking pace so the first change can finish before entry.
    for (let row = 0; row >= -3; row--) walk(0, row);
    assert.ok(world.get(DoorCycle)!.locked);
    const chosen = plan.anteroom;
    const chunk = [...world.query(Chunk, ChunkCells)].find((entity) => {
      const { x, z } = entity.get(Chunk)!;
      return x === 0 && z === -1;
    })!;
    const original = chunk.get(ChunkCells)!;
    const reserve = original.reserveBounce;
    assert.ok(reserve);
    // This chunk straddles the office wall. The light coming through the
    // doorway fades both behind the jamb and further into the room.
    const row = CHUNK_CELLS * 4;
    const entry = (CHUNK_CELLS - 3) * row;
    for (let rgb = 0; rgb < 3; rgb++) {
      const at = entry + rgb;
      assert.ok(reserve[at + row]! > reserve[at]!);
      assert.ok(reserve[at]! > reserve[at + 4]!);
      assert.ok(reserve[at]! > reserve[at - row]!);
    }
    assert.ok(reserve.subarray(0, entry).every((value, i) => value <= original.ambient[i]! * 0.2));
    let dim = false;
    let recoveries = 0;
    for (let i = 0; i < 900; i++) {
      step(0, 0);
      const { power } = world.get(DoorCycle)!;
      assert.ok(power > 0 && power <= 1);
      if (power < 0.001) dim = true;
      if (dim && power === 1) {
        recoveries++;
        dim = false;
      }
      assert.equal(plan.anteroom, chosen);
      assert.equal(chunk.get(ChunkCells), original);
      if (i === 359) assert.equal(recoveries, 1);
    }
    assert.ok(recoveries >= 2);
  } finally {
    world.destroy();
  }
});

await test('occasional circuits span the maze without changing the opening sequence', () => {
  for (let stage = 0; stage < 7; stage++) {
    let eligible = 0;
    let intermittent = 0;
    for (let seed = 0; seed < 16; seed++) {
      const plan = createMaze(seed);
      for (const room of plan.wing(0, -stage).rooms) {
        if (room.kind === 'office' || room.kind === 'anteroom') {
          assert.equal(room.circuit, 0);
          continue;
        }
        eligible++;
        if (room.circuit) intermittent++;
      }
    }
    assert.ok(intermittent / eligible > 0.15 && intermittent / eligible < 0.35);
  }
});

await test('a power cut stays on its circuit across chunks and cannot be retriggered by backtracking', async () => {
  const { world, plan, step } = await walkTest(47);
  try {
    const visit = (x: number, z: number) => {
      playerActions(world).teleport([(x + 0.5) * CELL, 0, (z + 0.5) * CELL], 0);
      step(0, 0);
    };
    const outage = () => world.get(Outage)!;
    const circuit = plan.at(2, -3).room.circuit;
    assert.ok(circuit);
    visit(2, -3);
    const first = outage().next;
    assert.equal(outage().circuit, circuit);
    for (let i = 0; i < 30; i++) step(0, 0);
    visit(8, -3);
    assert.equal(outage().next, first);
    assert.equal(outage().power, 1);

    let panels = 0;
    let spill = false;
    for (const chunk of world.query(ChunkCells)) {
      const data = chunk.get(ChunkCells)!;
      const lost = data.circuits?.get(circuit);
      if (!lost) continue;
      data.cells.forEach((cell, i) => {
        const own = cell.circuit === circuit;
        assert.equal(lost[4 * i + 3], Number(own));
        if (own) panels++;
        if (!own && cell.light > 0 && lost[4 * i]! > 0) {
          assert.ok(lost[4 * i]! < data.ambient[4 * i]!);
          spill = true;
        }
      });
    }
    assert.equal(panels, 4);
    assert.ok(spill, 'a neighbouring panel keeps its light but loses the spill');
    for (let i = 0; i < 90 && outage().power > 0; i++) step(0, 0);
    assert.equal(outage().power, 0);
    visit(5, -2);
    assert.equal(outage().circuit, circuit);
    for (let i = 0; i < 40; i++) step(0, 0);
    assert.equal(outage().power, 1);
    assert.equal(outage().circuit, 0);
    visit(2, -3);
    for (let i = 0; i < 150; i++) {
      step(0, 0);
      assert.equal(outage().power, 1);
    }
    visit(5, -2);
    for (let i = 0; i < 800; i++) {
      step(0, 0);
      assert.equal(outage().power, 1);
    }
    assert.equal(plan.anteroom, 'empty');
  } finally {
    world.destroy();
  }
});

for (const seed of [137, 22, 145, 47]) {
  await test(`the rear office wall blocks movement from both sides with seed ${seed}`, async () => {
    const { world, plan, walk, step, position } = await walkTest(seed);
    try {
      for (let i = 0; i < 45; i++) step(0, 1);
      assert.ok(position()[2] < CELL);
      const path = flood(plan, 0, 0, [0, -3], 'office').paths.get('0,1')!;
      for (const point of path) walk(...point);
      for (let i = 0; i < 45; i++) step(0, -1);
      assert.ok(position()[2] > CELL);
      for (const point of path.reverse()) walk(...point);
      walk(0, 0);
      assert.ok(world.get(DoorCycle)!.locked);
    } finally {
      world.destroy();
    }
  });
}

await test('wandering into another wing and returning restores the original dream depth', async () => {
  const { world, plan, walk } = await walkTest(47);
  try {
    const path = [...flood(plan, 0, 0, [0, 0]).paths.values()].find((steps) => {
      const [x, z] = steps.at(-1)!;
      return x === SPAN / 2 - 1 && plan.at(x, z).east === Edge.open;
    })!;
    for (const point of path) walk(...point);
    assert.equal(world.get(Passage)!.depth, 0);
    walk(SPAN / 2, path.at(-1)![1]);
    assert.ok(world.get(Passage)!.depth > 0);
    for (const point of path.reverse()) walk(...point);
    assert.equal(world.get(Passage)!.depth, 0);
  } finally {
    world.destroy();
  }
});

await test('the first turn beyond the anteroom starts the abstraction and backtracking restores it', async () => {
  const { world, plan, walk, step } = await walkTest(47);
  try {
    // Out of the office and right, alongside the wall of the next bay.
    for (let row = 0; row >= -3; row--) walk(0, row);
    walk(1, -3);
    assert.equal(plan.at(2, -3).room.crossings, 2);
    assert.equal(world.get(Dream)!.forgetting, 0);

    walk(2, -3);
    const target = world.get(Passage)!.forgetting;
    const entering = world.get(Dream)!;
    assert.ok(target > 0 && entering.forgetting < target);
    assert.ok(entering.forgetting > entering.trace && entering.trace > 0);
    assert.equal(entering.depth, 0);
    for (let i = 0; i < 300; i++) step(0, 0);
    const settled = world.get(Dream)!;
    assert.ok(Math.abs(settled.forgetting - target) < 0.001);
    assert.ok(Math.abs(settled.trace - target) < 0.003);

    walk(1, -3);
    assert.equal(world.get(Passage)!.forgetting, 0);
    assert.ok(world.get(Dream)!.forgetting < target);
    for (let i = 0; i < 150; i++) step(0, 0);
    assert.ok(world.get(Dream)!.forgetting < 0.001);
    walk(2, -3);
    assert.equal(world.get(Passage)!.forgetting, target);
  } finally {
    world.destroy();
  }
});

for (const [sx, sz] of [
  [2, 0],
  [0, -2],
] as const) {
  await test(`the tunnel fold at ${sx},${sz} carries the camera and walk cycle in both directions`, async () => {
    const { world, plan, player, step, walk, position } = await walkTest(137);
    try {
      const room = plan.wing(sx, sz).anchor;
      const toward = room.variant % 2 === 0 ? 1 : -1;
      const cx = centre(room.x, room.width),
        cz = centre(room.z, room.length);
      const col = cx - 3 * toward;
      playerActions(world).teleport([(col + 0.5) * CELL, 0, (cz + 5.5) * CELL], 0);
      for (let i = 0; i < 20; i++) step(0, 0);
      for (const dir of [1, -1]) {
        walk(col, cz + 2 * dir);
        const yaw = player.get(Look)!.yaw;
        for (let i = 0; i < 240; i++) {
          const before = position();
          step(toward, 0);
          const [x, , z] = position();
          if (Math.floor(z / CELL) === cz + 2 * dir) continue;
          assert.equal(Math.floor(z / CELL), cz - 2 * dir);
          assert.ok(Math.abs(x + before[0] - (2 * cx + 1) * CELL) < 0.07);
          const view = world.queryFirst(View, IsActive)!.get(View)!;
          assert.ok(Math.abs(view.position[0] - x) < 0.2);
          assert.ok(player.get(Velocity)!.value[0] * toward < -1);
          break;
        }
        assert.ok(Math.abs(Math.abs(player.get(Look)!.yaw - yaw) - Math.PI) < 0.001);
        walk(col, cz - 2 * dir);
        walk(col, cz - 5 * dir);
      }
    } finally {
      world.destroy();
    }
  });
}
