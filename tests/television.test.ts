/// <reference types="node" />
import { strict as assert } from 'node:assert';
import { readFileSync, statSync } from 'node:fs';
import { test } from 'node:test';
import { createSoundPath } from '../src/frontends/audio/sound-path.ts';
import { AUDIBLE_RANGE, televisionLevels } from '../src/frontends/audio/television.ts';
import {
  createBroadcast,
  createReceiver,
  FILMS,
  FILM_FPS,
  PROGRAMME_SECONDS,
} from '../src/frontends/programmes.ts';
import { CELL, Edge } from '../src/level/layout.ts';
import { TV, cellAt, createMaze } from '../src/level/maze.ts';

await test('one television in the entire maze, usually one wing beyond the office', () => {
  let opening = 0;
  for (let seed = 0; seed < 160; seed++) {
    const plan = createMaze(seed);
    let found = 0;
    for (let sx = -1; sx <= 1; sx++)
      for (let sz = -1; sz <= 1; sz++) {
        const rooms = plan.wing(sx, sz).rooms.filter((r) => r.kind === 'television');
        found += rooms.length;
        const room = rooms[0];
        if (!room) continue;
        if (!sx && !sz) {
          opening++;
          assert.ok(room.crossings >= 3);
        }
        let sets = 0,
          doors = 0;
        const rim = (edge: Edge) => {
          assert.notEqual(edge, Edge.open);
          if (edge === Edge.doorway) doors++;
        };
        for (let z = room.z; z < room.z + room.length; z++) {
          rim(plan.at(room.x - 1, z).east);
          for (let x = room.x; x < room.x + room.width; x++) {
            const cell = cellAt(plan, x, z);
            if (z === room.z) rim(plan.at(x, z - 1).north);
            if (x === room.x + room.width - 1) rim(cell.east);
            else assert.equal(cell.east, Edge.open);
            if (z === room.z + room.length - 1) rim(cell.north);
            else assert.equal(cell.north, Edge.open);
            assert.equal(cell.light, 0);
            assert.equal(cell.descent, undefined);
            if (cell.detail === 'television') {
              sets++;
              assert.equal(z, room.z);
              assert.equal(plan.at(x, z - 1).north, Edge.wall);
              assert.equal(cell.props.length, 1);
              assert.equal(cell.props[0]!.name, 'television');
              assert.equal(cell.props[0]!.y, TV.shelf);
            } else assert.equal(cell.props.length, 0);
          }
        }
        assert.ok(doors > 0);
        assert.equal(sets, 1);
      }
    assert.equal(found, 1);
    assert.ok(plan.wing(0, -2).rooms.every((r) => r.kind !== 'television'));
  }
  assert.ok(opening > 10 && opening < 55);
});

await test('the only CRT stays put across anteroom swaps and wing eviction', () => {
  for (const seed of [7, 80]) {
    const plan = createMaze(seed);
    const sets = () => {
      const found = [];
      for (let x = -10; x < 10; x++)
        for (let z = -30; z < 10; z++) {
          for (const prop of cellAt(plan, x, z).props)
            if (prop.name === 'television') found.push({ x, z });
        }
      return found;
    };
    const before = sets();
    assert.equal(before.length, 1);
    plan.cycleAnteroom();
    for (let j = 1; j <= 40; j++) plan.wing(j, 1);
    assert.deepEqual(sets(), before);
  }
});

await test('sound passes through a door but travels around the jamb', () => {
  const plan = {
    at: (x: number, z: number) => ({
      east: x === -1 ? (z === 0 ? Edge.doorway : Edge.wall) : Edge.open,
      north: Edge.open,
    }),
  };
  const center = CELL / 2;
  const set = { x: center, z: center };
  const trace = createSoundPath(plan, set, AUDIBLE_RANGE);
  const straight = trace({ x: -center, z: center });
  assert.equal(straight.walls, 0);
  assert.deepEqual(straight.route, { arrival: set, length: CELL, bends: 0 });
  const offset = { x: -0.5, z: center + 1 };
  const blocked = trace(offset);
  assert.equal(blocked.walls, 1);
  assert.deepEqual(blocked.route?.arrival, { x: 0, z: center });
  assert.equal(blocked.route?.bends, 1);
  assert.ok(blocked.route.length > blocked.direct);
  // Facing plaster one cell farther down the corridor, the arrival is back towards the door.
  const along = trace({ x: -center, z: 1.5 * CELL });
  assert.equal(along.walls, 1);
  assert.ok(along.route && along.route.arrival.z < CELL && along.route.length > along.direct);
});

await test('a ray through the junction of two walls has no clear shortcut', () => {
  const plan = {
    at: (x: number, z: number) => {
      const edge = x === 0 && z === 0 ? Edge.wall : Edge.open;
      return { east: edge, north: edge };
    },
  };
  const path = createSoundPath(plan, { x: 3, z: 3 }, AUDIBLE_RANGE)({ x: 1, z: 1 });
  assert.ok(path.walls > 0);
  assert.ok(path.route && path.route.length > path.direct);
});

await test('a distant signal leads to the doorway, then to the TV, growing clearer all the way', () => {
  const plan = {
    at: (x: number, z: number) => ({
      east: x === -1 ? (z === 4 ? Edge.doorway : Edge.wall) : Edge.open,
      north: Edge.open,
    }),
  };
  const set = { x: -15.6, z: 1.2 };
  const trace = createSoundPath(plan, set, AUDIBLE_RANGE);
  const far = trace({ x: 15.6, z: 1.2 });
  assert.ok(far.route && far.route.length > 36);
  assert.deepEqual(far.route.arrival, { x: 0, z: 4.5 * CELL });
  const doorway = trace({ x: 1.2, z: 10.8 });
  const inside = trace({ x: -2.4, z: 10.8 });
  assert.deepEqual(inside.route?.arrival, set);
  const distant = televisionLevels(far);
  assert.ok(distant.gain > 0.05 && distant.gain < televisionLevels(doorway).gain);
  assert.ok(televisionLevels(doorway).gain < televisionLevels(inside).gain);
  assert.ok(distant.cutoff < televisionLevels(inside).cutoff);
  const sharedWall = televisionLevels(trace({ x: 0.5, z: 1.2 }));
  assert.ok(sharedWall.leak > 0 && sharedWall.gain > 2 * sharedWall.leak);
  const longWay = trace({ x: set.x + AUDIBLE_RANGE - 1, z: set.z });
  assert.ok(longWay.direct < AUDIBLE_RANGE && longWay.route!.length > AUDIBLE_RANGE);
  assert.equal(televisionLevels(longWay).gain, 0);
  assert.deepEqual(trace({ x: 15.6, z: 1.2 }), far);
});

await test('the TV fades over the last sixteen metres and falls silent at 48 metres', () => {
  const plan = { at: () => ({ east: Edge.open, north: Edge.open }) };
  const trace = createSoundPath(plan, { x: 0, z: 1 }, AUDIBLE_RANGE);
  const volume = (x: number) => televisionLevels(trace({ x, z: 1 })).gain;
  assert.ok(volume(32) > 0.13);
  assert.ok(volume(40) > 0 && volume(40) < 0.5 * volume(32));
  assert.ok(volume(47) > 0 && volume(47) < 0.01 * volume(32));
  assert.equal(volume(48), 0);
});

await test('sealed rooms leave only transmission through each wall', () => {
  const plan = { at: () => ({ east: Edge.wall, north: Edge.wall }) };
  const path = createSoundPath(plan, { x: 1, z: 1 }, AUDIBLE_RANGE)({ x: -3, z: 1 });
  assert.equal(path.walls, 2);
  assert.equal(path.route, undefined);
});

await test('each shuffled group plays all three films without a repeat across the cut', () => {
  for (const roll of [0, 0.41, 0.99]) {
    const show = createBroadcast(() => roll);
    let last;
    for (let group = 0; group < 6; group++) {
      const seen = new Set<string>();
      for (let i = 0; i < FILMS.length; i++) {
        const start = (group * FILMS.length + i) * PROGRAMME_SECONDS;
        const { current } = show(start);
        assert.equal(current.start, start);
        assert.notEqual(current.film, last);
        assert.equal(show(start + 30).current, current);
        assert.equal(show(start + 30).upcoming, undefined);
        const { upcoming } = show(start + 42);
        assert.equal(upcoming, show(start + PROGRAMME_SECONDS).current);
        last = current.film;
        seen.add(last);
      }
      assert.deepEqual(seen, new Set(FILMS));
    }
  }
});

await test('receivers reuse a preloaded film and release both tracks when leaving', () => {
  const show = createBroadcast();
  const loaded: string[] = [],
    released: string[] = [];
  const tracks = createReceiver(
    ({ film }) => {
      loaded.push(film);
      return film;
    },
    (film) => released.push(film)
  );
  const first = tracks.tune(show(5));
  assert.deepEqual(loaded, [first]);
  assert.equal(tracks.tune(show(43)), first);
  assert.equal(loaded.length, 2);
  const second = tracks.tune(show(44));
  assert.deepEqual(loaded, [first, second]);
  assert.deepEqual(released, [first]);
  tracks.tune(show(87));
  tracks.clear();
  assert.deepEqual(released, loaded);
  // Walk out of earshot and come back after several cuts.
  const later = show(10 * PROGRAMME_SECONDS + 4);
  assert.equal(later.current.start, 10 * PROGRAMME_SECONDS);
  assert.equal(tracks.tune(later), later.current.film);
});

await test('each film has a matching light track and a small picture and sound download', () => {
  for (const film of FILMS) {
    const asset = (name: string) =>
      new URL(`../public/assets/television/${film}.${name}`, import.meta.url);
    const track = readFileSync(asset('bin'));
    assert.equal(track.length, PROGRAMME_SECONDS * FILM_FPS * 3);
    assert.ok(Math.max(...track) - Math.min(...track) > 50);
    assert.ok(statSync(asset('mp4')).size < 1024 * 1024);
    assert.ok(statSync(asset('mp3')).size < 300 * 1024);
  }
});
