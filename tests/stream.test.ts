import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import type { Heard } from '../src/stream/cache.ts';
import { createScheduler } from '../src/stream/scheduler.ts';

/** A line whose fetches finish when the test says, at a time the test keeps. */
function line(options: { lanes?: number; rate?: number } = {}) {
  let now = 0;
  type Open = { resolve: () => void; reject: (error: Error) => void; heard: Heard; bytes: number };
  const open = new Map<string, Open>();
  const started: string[] = [];
  const stopped: string[] = [];
  /** Things whose copies were all kept from an earlier visit. */
  const keptIds = new Set<string>();
  const scheduler = createScheduler(
    (id, level, signal, heard) =>
      new Promise<void>((resolve, reject) => {
        const key = `${id}@${level}`;
        started.push(key);
        const { bytes } = image[level - 1]!;
        // What was kept comes down no line. The rest is answered at once and arrives by the time it is finished.
        const line = !keptIds.has(id);
        if (line) heard(0);
        open.set(key, { resolve, reject, heard: line ? heard : () => {}, bytes });
        signal.addEventListener('abort', () => {
          stopped.push(key);
          reject(new Error('stopped'));
        });
      }),
    { ...options, clock: () => now }
  );
  const settle = () => new Promise((resolve) => setImmediate(resolve));
  return {
    scheduler,
    started,
    stopped,
    keptIds,
    open,
    pass: (ms: number) => (now += ms),
    finish: async (key: string) => {
      const { resolve, heard, bytes } = open.get(key)!;
      heard(bytes);
      heard(0, true);
      resolve();
      await settle();
    },
    fail: async (key: string) => {
      open.get(key)!.reject(new Error('lost'));
      await settle();
    },
  };
}

const image = [
  { url: 'tiny', bytes: 20_000 },
  { url: 'half', bytes: 400_000 },
  { url: 'full', bytes: 4_000_000 },
];

await test('the smallest rung comes first and the rest follow one at a time', async () => {
  const { scheduler, started, finish, pass } = line({ rate: 2_000_000 });
  scheduler.add('wall', image);
  for (const key of ['wall@1', 'wall@2', 'wall@3']) {
    scheduler.want('wall', 3, 0);
    scheduler.tick();
    assert.equal(started.at(-1), key);
    pass(1000);
    await finish(key);
  }
  assert.equal(scheduler.held('wall'), 3);
  scheduler.want('wall', 3, 0);
  scheduler.tick();
  assert.equal(started.length, 3);
  assert.ok(scheduler.settled);
});

await test('a slow line keeps what it has, and tries for more only now and then', async () => {
  const { scheduler, started, pass } = line({ rate: 80_000 });
  scheduler.add('wall', image, 1);
  const ask = () => {
    scheduler.want('wall', 3, 0);
    scheduler.tick();
  };
  // Half size is 10 s away on a shared line: too long to be worth it.
  ask();
  assert.deepEqual(started, []);
  pass(10_000);
  ask();
  assert.deepEqual(started, []);
  pass(10_000);
  ask();
  assert.deepEqual(started, ['wall@2']);
});

await test('a fast line goes from the smallest rung straight to the one wanted', async () => {
  const { scheduler, started, finish } = line({ rate: 20_000_000 });
  scheduler.add('wall', image);
  scheduler.want('wall', 3, 0);
  scheduler.tick();
  // The whole image is 0.4 s away, long enough to show the small one meanwhile.
  assert.deepEqual(started, ['wall@1']);
  await finish('wall@1');
  scheduler.want('wall', 3, 0);
  scheduler.tick();
  assert.deepEqual(started, ['wall@1', 'wall@3']);
});

await test('what is far off is fetched at the size it is wanted in when there is time', () => {
  const { scheduler, started } = line({ rate: 200_000 });
  scheduler.add('wall', image);
  // Half size is 4 s away on a shared line and nobody is there for 10 s.
  scheduler.want('wall', 2, 10);
  scheduler.tick();
  assert.deepEqual(started, ['wall@1']);
  const far = line({ rate: 200_000 });
  far.scheduler.add('wall', image, 1);
  far.scheduler.want('wall', 3, 10);
  far.scheduler.tick();
  assert.deepEqual(far.started, ['wall@2']);
});

await test('the nearest are fetched first, and what has nothing before what has something', () => {
  const { scheduler, started } = line({ lanes: 2 });
  scheduler.add('near', image);
  scheduler.add('far', image);
  scheduler.add('held', image, 1);
  scheduler.want('far', 1, 30);
  scheduler.want('held', 2, 0);
  scheduler.want('near', 1, 1);
  scheduler.tick();
  assert.deepEqual(started, ['near@1', 'held@2']);
});

await test('a fetch that fails is tried again later, and the line counts as down after three', async () => {
  const { scheduler, started, fail, finish, pass } = line();
  for (const id of ['a', 'b', 'c']) scheduler.add(id, image);
  const ask = () => {
    for (const id of ['a', 'b', 'c']) scheduler.want(id, 1, 0);
    scheduler.tick();
  };
  ask();
  await fail('a@1');
  await fail('b@1');
  assert.ok(!scheduler.down);
  await fail('c@1');
  assert.ok(scheduler.down);
  ask();
  assert.equal(started.length, 3, 'nothing is tried again at once');
  pass(1500);
  ask();
  assert.equal(started.length, 6);
  await finish('a@1');
  assert.ok(!scheduler.down);
  assert.equal(scheduler.held('a'), 1);
});

await test('a fetch nobody wants any more gives up its lane', async () => {
  const { scheduler, started, stopped, pass } = line({ lanes: 1 });
  scheduler.add('behind', image);
  scheduler.add('ahead', image);
  scheduler.want('behind', 1, 0);
  scheduler.tick();
  pass(3000);
  scheduler.want('ahead', 1, 0);
  scheduler.tick();
  assert.deepEqual(stopped, ['behind@1']);
  await new Promise((resolve) => setImmediate(resolve));
  scheduler.want('ahead', 1, 0);
  scheduler.tick();
  assert.deepEqual(started, ['behind@1', 'ahead@1']);
});

await test('the first copy of what is further off comes before a better copy of what is near', async () => {
  const { scheduler, started, finish } = line({ lanes: 1, rate: 1e9 });
  scheduler.add('near', image, 1);
  scheduler.add('far', image);
  scheduler.add('distant', image);
  const want = () => {
    scheduler.want('near', 2, 0);
    scheduler.want('far', 1, 8);
    scheduler.want('distant', 1, 40);
    scheduler.tick();
  };
  want();
  assert.deepEqual(started, ['far@1']);
  await finish('far@1');
  want();
  // What is a long way off waits for the better copy of what is in front of the walker.
  assert.deepEqual(started, ['far@1', 'near@2']);
});

await test('what was kept from an earlier visit is taken whole at once, and says nothing of the line', async () => {
  const { scheduler, started, finish, pass, keptIds } = line({ rate: 80_000 });
  keptIds.add('wall');
  const kept = image.map((rung) => ({ ...rung, kept: true }));
  scheduler.add('wall', kept);
  scheduler.want('wall', 3, 0);
  scheduler.tick();
  // On this line the whole image is the better part of a minute away. Kept, it is here.
  assert.deepEqual(started, ['wall@3']);
  pass(300);
  await finish('wall@3');
  assert.equal(scheduler.held('wall'), 3);
  assert.equal(scheduler.rate, 80_000);
  assert.equal(scheduler.fetched, 0);
});

await test('when the line comes back, what failed while it was down is tried at once', async () => {
  const { scheduler, started, fail, finish, pass } = line();
  for (const id of ['a', 'b', 'c', 'd']) scheduler.add(id, image);
  const ask = () => {
    for (const id of ['a', 'b', 'c', 'd']) scheduler.want(id, 1, 0);
    scheduler.tick();
  };
  ask();
  for (const id of ['a', 'b', 'c']) await fail(`${id}@1`);
  assert.ok(scheduler.down);
  pass(100);
  ask();
  assert.equal(started.length, 4, 'the three that failed are still waiting their turn');
  await finish('d@1');
  assert.ok(!scheduler.down);
  ask();
  assert.equal(started.length, 7);
});

await test('a kept copy that fails is fetched down the line the next time', async () => {
  const { scheduler, started, fail, pass } = line({ rate: 80_000 });
  const kept = image.map((rung) => ({ ...rung, kept: true }));
  scheduler.add('wall', kept, 1);
  const ask = () => {
    scheduler.want('wall', 3, 0);
    scheduler.tick();
  };
  ask();
  assert.deepEqual(started, ['wall@3']);
  await fail('wall@3');
  pass(60_000);
  ask();
  // The whole image has to come down the line now, which is too slow for it. The half that is kept is taken.
  assert.deepEqual(started, ['wall@3', 'wall@2']);
});

await test('the line is measured while bytes arrive, not while a server or a decoder is at work', async () => {
  const { scheduler, open, pass } = line({ rate: 1_000_000 });
  scheduler.add('wall', image);
  scheduler.want('wall', 1, 0);
  scheduler.tick();
  const { heard, resolve } = open.get('wall@1')!;
  // 20 kB in 10 ms, and then a second of work before the image is on show.
  pass(10);
  heard(20_000, true);
  pass(1000);
  resolve();
  await new Promise((done) => setImmediate(done));
  assert.equal(scheduler.rate, 1_000_000, 'too little to go by');
  scheduler.want('wall', 2, 0);
  scheduler.tick();
  // 400 kB over 400 ms is as slow as the line is, and is taken for it.
  pass(400);
  open.get('wall@2')!.heard(400_000);
  assert.ok(Math.abs(scheduler.rate - (700_000 + 0.3 * (420_000 / 0.41))) < 1);
  assert.equal(scheduler.fetched, 420_000);
});

await test('a better copy that a failing line has made too slow makes way for what has nothing', async () => {
  const { scheduler, started, stopped, open, pass } = line({ rate: 8_000_000 });
  scheduler.add('near', image, 1);
  scheduler.want('near', 3, 0);
  scheduler.tick();
  assert.deepEqual(started, ['near@3']);
  // The line falls to 50 kB a second with most of it still to come.
  for (let i = 0; i < 12; i++) {
    pass(500);
    open.get('near@3')!.heard(25_000);
  }
  scheduler.want('near', 3, 0);
  scheduler.tick();
  assert.deepEqual(stopped, [], 'nothing else needs the line');
  scheduler.add('ahead', image);
  scheduler.want('near', 3, 0);
  scheduler.want('ahead', 1, 5);
  scheduler.tick();
  assert.deepEqual(stopped, ['near@3']);
  assert.equal(started.at(-1), 'ahead@1');
  assert.equal(scheduler.held('near'), 1);
});

await test('a line that is down is tried every few seconds, however long the files have to wait', async () => {
  const { scheduler, started, fail, finish, pass } = line();
  const ids = ['a', 'b', 'c'];
  for (const id of ids) scheduler.add(id, image);
  const ask = () => {
    for (const [i, id] of ids.entries()) scheduler.want(id, 1, i);
    scheduler.tick();
  };
  // Each fails until its wait is half a minute.
  for (let round = 0; round < 7; round++) {
    pass(40_000);
    ask();
    for (const id of ids) await fail(`${id}@1`);
  }
  const before = started.length;
  pass(1000);
  ask();
  assert.equal(started.length, before);
  pass(2500);
  ask();
  assert.deepEqual(started.slice(before), ['a@1'], 'only the one wanted soonest');
  await finish('a@1');
  ask();
  assert.deepEqual(started.slice(before), ['a@1', 'b@1', 'c@1'], 'the line is back for all');
});
