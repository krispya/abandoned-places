/// <reference types="node" />
import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { roomSound } from '../src/frontends/audio/acoustics.ts';
import { chooseTake, selectFloor, takeOffset } from '../src/frontends/audio/footsteps.ts';
import type { AudioRig } from '../src/frontends/audio/rig.ts';
import { cellAt, createMaze } from '../src/level/maze.ts';

await test('each pace can reach every take except the footfall just played', () => {
  for (const running of [false, true]) {
    const takes = running ? [6, 7, 8, 9] : [0, 1, 2, 3, 4, 5];
    for (let previous = -1; previous < 10; previous++) {
      const expected = takes.filter((take) => take !== previous);
      const picks = expected.map((_, i) =>
        chooseTake(running, previous, (i + 0.5) / expected.length)
      );
      assert.deepEqual(picks, expected);
    }
  }
});

await test('the same take starts on time with or without MP3 padding', () => {
  assert.equal(takeOffset(0, 3), 0);
  assert.ok(Math.abs(takeOffset(9, 3.048) - 2.724) < 1e-6);
});

await test('each floor requests one small file, even when revisited before decoding', async (t) => {
  const requests: string[] = [];
  t.mock.method(globalThis, 'fetch', async (path: string) => {
    requests.push(path);
    return new Response(readFileSync(new URL(`../public/${path}`, import.meta.url)));
  });
  const rig = {
    footsteps: { recordings: {}, previous: -1 },
    context: { decodeAudioData: async (bytes: ArrayBuffer) => ({ length: bytes.byteLength }) },
  } as unknown as AudioRig;
  const first = selectFloor(rig, 'carpet');
  assert.deepEqual(requests, ['assets/audio/carpet.mp3']);
  await Promise.all([first, selectFloor(rig, 'carpet'), selectFloor(rig, 'linoleum')]);
  assert.equal(rig.footsteps.floor, 'linoleum');
  await selectFloor(rig, 'carpet');
  assert.deepEqual(requests, ['assets/audio/carpet.mp3', 'assets/audio/linoleum.mp3']);
  for (const buffer of Object.values(rig.footsteps.recordings)) {
    assert.ok(buffer && buffer.length > 0 && buffer.length < 24 * 1024);
  }
});

await test('higher ceilings and larger rooms favour long returns while carpet softens them', () => {
  const plan = createMaze(47);
  const { room } = plan.at(0, 0);
  const floor = cellAt(plan, 0, 0);
  const office = roomSound(room, floor);
  const tall = roomSound(room, { ...floor, height: 6 });
  const wide = roomSound({ ...room, width: 10 }, floor);
  const hard = roomSound(room, { ...floor, floor: 'linoleum' });
  assert.ok(tall.far > office.far && tall.near < office.near);
  assert.ok(wide.far > office.far && wide.air < office.air);
  assert.ok(hard.cutoff > office.cutoff && hard.far > office.far);
  const open = roomSound(room, { ...floor, floor: null });
  assert.equal(open.near, 0);
  assert.equal(open.far, 0);
});

await test('the anteroom can change its sound at the same coordinates', () => {
  const plan = createMaze(47);
  const sample = () => roomSound(plan.at(0, -3).room, cellAt(plan, 0, -3));
  const empty = sample();
  plan.cycleAnteroom();
  const records = sample();
  plan.cycleAnteroom();
  const hall = sample();
  assert.ok(records.far < empty.far);
  assert.ok(hall.far > empty.far && hall.cutoff > empty.cutoff);
});
