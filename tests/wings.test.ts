/// <reference types="node" />
import { strict as assert } from 'node:assert';
import { test, type TestContext } from 'node:test';
import { Idle } from '../src/actor/traits.ts';
import { Dream } from '../src/dream/traits.ts';
import { Stand } from '../src/figure/traits.ts';
import { Activity, MoveInput } from '../src/input/traits.ts';
import { CELL, cellKey, FIRST_ATTEMPT } from '../src/level/layout.ts';
import { Exploration, FloorPlan, Passage } from '../src/level/traits.ts';
import { createPhysics } from '../src/physics/context.ts';
import { IsPlayer } from '../src/player/traits.ts';
import { runSchedule } from '../src/schedule.ts';
import { Transform } from '../src/spatial/traits.ts';
import { createWorld, startInBedroom, startInWing } from '../src/world.ts';

async function scene(t: TestContext, seed: number, walkSeed = seed) {
  const world = createWorld(await createPhysics(), seed);
  world.get(Idle)!.seed = walkSeed;
  t.after(() => world.destroy());
  const player = world.queryFirst(IsPlayer)!;
  let now = 0;
  function tick(seconds: number) {
    for (let i = 0; i < seconds * 20; i++) runSchedule(world, (now += 50));
  }
  function room() {
    const [x, , z] = player.get(Transform)!.position;
    return world.get(FloorPlan)!.at(Math.floor(x / CELL), Math.floor(z / CELL)).room;
  }
  return { world, tick, room };
}

void test('pushing across the waiting room reveals the other floor, stopping or pacing does not', async (t) => {
  const { world, tick, room } = await scene(t, 47);
  startInWing(world, 'waiting');
  world.set(Activity, { held: true });
  tick(10);
  assert.equal(room().kind, 'waiting');
  assert.equal(world.get(Exploration)!.glimpses, 0);
  const walk = (y: number, seconds: number) => {
    world.set(MoveInput, { y });
    tick(seconds);
  };
  walk(1, 2);
  const first = world.get(Dream)!;
  assert.ok(first.forgetting > 0.5 && first.forgetting - first.trace > 0.2);
  walk(-1, 2);
  walk(0, 10);
  assert.ok(world.get(Dream)!.forgetting < 0.01);
  walk(1, 2);
  assert.equal(world.get(Exploration)!.glimpses, 1);
  walk(1, 4);
  assert.equal(world.get(Exploration)!.glimpses, 2);
  assert.ok(world.get(Exploration)!.strength > 0.82);
});

void test('idle walks through the same maze take different rooms to the waiting room and first copy', async (t) => {
  async function explore(walkSeed: number) {
    const { world, tick, room } = await scene(t, 47, walkSeed);
    const beforeHall = new Set<number>();
    let waiting = false;
    for (let i = 0; i < 210; i++) {
      tick(1);
      const here = room();
      if (here.kind === 'waiting') waiting = true;
      if (!waiting) beforeHall.add(cellKey(here.x, here.z));
      if (here.kind !== 'memory') continue;
      assert.ok(waiting);
      assert.equal(here.attempt, 0);
      assert.ok(world.get(Exploration)!.glimpses > 0);
      assert.equal(world.get(Passage)!.forgetting, 0);
      return beforeHall;
    }
    assert.fail('never reached the remembering wing');
  }
  assert.notDeepEqual(await explore(47), await explore(6));
});

void test('after leaving the bedroom the actor can find and study the dome without losing the other wing', async (t) => {
  const { world, tick } = await scene(t, 1);
  startInBedroom(world);
  for (let i = 0; i < 350; i++) {
    tick(1);
    const focus = world.get(Idle)!.walk?.focus;
    if (!focus?.subject?.entity.get(Stand)?.dome) continue;
    const plan = world.get(FloorPlan)!;
    assert.ok(plan.returned && !plan.bedroom);
    assert.equal(plan.at(0, FIRST_ATTEMPT).room.kind, 'memory');
    assert.equal(world.get(Passage)!.forgetting, 0);
    return;
  }
  assert.fail('never saw the figure under the dome');
});
