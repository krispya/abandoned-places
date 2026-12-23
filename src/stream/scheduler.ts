import type { Rung } from './assets.ts';
import type { Heard } from './cache.ts';

// Decides what to fetch next and at what size, as a video player picks its next piece and
// its bit rate. Everything that can be fetched has rungs, smallest first, and is held at a
// level: 0 for none of them, 1 for the first rung and so on. Each tick whoever draws says
// what it wants, at what level and how soon, and the scheduler starts the fetches that
// matter most at the highest rung that can arrive in time. A fetch that fails is tried
// again later, and what is already held goes on being used meanwhile. Nothing here knows
// what an image or a model is.

/**
 * Fetches one rung and puts it to use. Rejects if it could not, or was told to stop. It calls
 * `heard` with what comes down the line as it comes, and not at all for what was kept.
 */
export type Load = (id: string, level: number, signal: AbortSignal, heard: Heard) => Promise<void>;

export type SchedulerOptions = {
  /** Fetches under way at once. */
  lanes?: number;
  /** Bytes a second to assume before anything has arrived. */
  rate?: number;
  /** Milliseconds, for a test that keeps its own time. */
  clock?: () => number;
};

export type Scheduler = ReturnType<typeof createScheduler>;

type Entry = {
  id: string;
  rungs: Rung[];
  held: number;
  /** The level being fetched, or 0. */
  loading: number;
  /** Bytes of it that have come. */
  came: number;
  stop?: AbortController;
  want: number;
  /** How long until it is seen, in seconds. */
  seconds: number;
  /** The tick it was last wanted in, and when that was. */
  tick: number;
  asked: number;
  failures: number;
  retryAt: number;
};

/** Seconds something already in view is given to arrive at a higher rung before a lower one is sent for instead. */
const PATIENCE = 1.5;
/** A first rung this many seconds away is not worth waiting for when a smaller one is there to be had. */
const FIRST_SOON = 0.3;
/** Seconds each level already held puts something behind what has less. */
const UPGRADE_WAIT = 3;
/**
 * Seconds more that anything already held is put behind what has nothing. A room with none
 * of its own stays dark, and that shows from further off than a soft image does.
 */
const FIRST_LEAD = 20;
/** Seconds past which a bigger copy of something already held is not worth the line. */
const TOO_LONG = 8;
/** Milliseconds of quiet before one such copy is fetched anyway, to see whether the line has got better. */
const PROBE_AFTER = 15000;
/** Milliseconds a fetch nobody wants any more is left to finish. */
const LINGER = 2000;
/** The longest wait before trying a failed fetch again, in milliseconds. */
const LONGEST_RETRY = 30000;
/** Milliseconds of bytes arriving, or bytes, that make one measure of the line. */
const SAMPLE_TIME = 250;
const SAMPLE_BYTES = 1_000_000;
/** Failures in a row, with nothing arriving between them, before the line counts as down. */
const DOWN_AFTER = 3;
/** Milliseconds between one fetch and the next to see whether a line that is down is back. */
const KNOCK_EVERY = 3000;

export function createScheduler(load: Load, options: SchedulerOptions = {}) {
  const { lanes = 6, clock = () => performance.now() } = options;
  const entries = new Map<string, Entry>();
  let tick = 1;
  let active = 0;
  let rate = options.rate ?? 250_000;
  let measured = options.rate !== undefined;
  // The line is measured only while bytes are arriving. The wait for a server to answer, and
  // the work of decoding what it sent, would make a fast line look like a slow one.
  let arriving = 0;
  let lastByte = 0;
  let sampleTime = 0;
  let sampleBytes = 0;
  let failuresInARow = 0;
  let fetched = 0;
  let quietSince = 0;
  let lastBegun = 0;

  /** Bytes a second one fetch sees. Several share the line. */
  const share = () => rate / Math.min(lanes, 2);

  /** Seconds a rung of something takes to arrive. */
  const eta = (entry: Entry, level: number) => {
    const rung = entry.rungs[level - 1]!;
    // What was kept from before is here already.
    return rung.kept ? 0 : rung.bytes / share();
  };

  /**
   * The line is back. What failed while it was down is tried again at once, and its
   * failures are forgotten: they were the line's, and the waits they earned would now only
   * keep it from arriving.
   */
  function again() {
    for (const entry of entries.values()) {
      entry.retryAt = 0;
      entry.failures = 0;
    }
  }

  /** Notes bytes that have come, by however many fetches are arriving. */
  function measure(bytes: number, at: number) {
    if (arriving) sampleTime += at - lastByte;
    lastByte = at;
    fetched += bytes;
    sampleBytes += bytes;
    if (sampleTime < SAMPLE_TIME && (sampleBytes < SAMPLE_BYTES || sampleTime < 10)) return;
    const sample = (sampleBytes / sampleTime) * 1000;
    // The first guess was only a guess.
    rate = measured ? rate * 0.7 + sample * 0.3 : sample;
    measured = true;
    sampleTime = sampleBytes = 0;
  }

  /** The level to fetch next for something held below what is wanted. */
  function target(entry: Entry) {
    const next = entry.held + 1;
    let level = next;
    for (let higher = entry.want; higher > next; higher--) {
      if (eta(entry, higher) <= Math.max(entry.seconds, PATIENCE)) {
        level = higher;
        break;
      }
    }
    // With nothing held, the smallest rung comes first unless a better one is as good as here.
    if (entry.held === 0 && level > 1 && eta(entry, level) > FIRST_SOON) level = 1;
    return level;
  }

  function begin(entry: Entry, level: number) {
    const stop = new AbortController();
    entry.loading = level;
    entry.came = 0;
    lastBegun = clock();
    entry.stop = stop;
    active++;
    const rung = entry.rungs[level - 1]!;
    /** Whether any of it came down the line, and whether some may be still to come. */
    let line = false;
    let open = false;
    const heard: Heard = (bytes, last) => {
      if (open || !line) measure(bytes, clock());
      entry.came += bytes;
      if (!line) {
        line = open = true;
        arriving++;
      }
      if (last && open) {
        open = false;
        arriving--;
      }
    };
    const done = (ok: boolean) => {
      heardAll();
      active--;
      entry.loading = 0;
      entry.stop = undefined;
      if (stop.signal.aborted) return;
      if (!ok) {
        entry.failures++;
        entry.retryAt = clock() + Math.min(LONGEST_RETRY, 500 * 2 ** entry.failures);
        // A kept copy that fails says nothing of the line, and the next try is down it.
        if (rung.kept) rung.kept = false;
        else failuresInARow++;
        return;
      }
      entry.held = Math.max(entry.held, level);
      entry.failures = 0;
      // What was kept says nothing about the line, not even that there is one.
      if (!line) return;
      if (failuresInARow >= DOWN_AFTER) again();
      failuresInARow = 0;
    };
    /** Closes the books on a fetch that ended without saying so. */
    const heardAll = () => {
      if (open) heard(0, true);
    };
    load(entry.id, level, stop.signal, heard).then(
      () => done(true),
      () => done(false)
    );
  }

  return {
    /** Makes something known. Its rungs are smallest first. */
    add(id: string, rungs: Rung[], held = 0) {
      if (!entries.has(id))
        entries.set(id, {
          id,
          rungs,
          held,
          loading: 0,
          came: 0,
          want: 0,
          seconds: Infinity,
          tick: 0,
          asked: 0,
          failures: 0,
          retryAt: 0,
        });
    },
    has: (id: string) => entries.has(id),
    /** Asks for something at a level, seen in so many seconds. Said again every tick it holds. */
    want(id: string, level: number, seconds: number) {
      const entry = entries.get(id);
      if (!entry) return;
      const wanted = Math.min(level, entry.rungs.length);
      if (entry.tick !== tick) {
        entry.tick = tick;
        entry.want = wanted;
        entry.seconds = seconds;
      } else {
        entry.want = Math.max(entry.want, wanted);
        entry.seconds = Math.min(entry.seconds, seconds);
      }
    },
    /** Starts and stops fetches for what has been wanted since the last tick. */
    tick() {
      const now = clock();
      const waiting: Entry[] = [];
      let bare = false;
      /** What is wanted soonest of all that failed and waits to be tried again. */
      let resting: Entry | undefined;
      for (const entry of entries.values()) {
        if (entry.tick === tick) entry.asked = now;
        if (entry.tick === tick && entry.want > 0 && entry.held === 0) bare = true;
        if (entry.loading || entry.tick !== tick) continue;
        if (entry.held >= entry.want) continue;
        if (entry.retryAt <= now) waiting.push(entry);
        else if (!resting || entry.seconds < resting.seconds) resting = entry;
      }
      // A better copy sent for while the line was good, and too long in coming now that it is
      // not, makes way for what has nothing.
      if (bare)
        for (const entry of entries.values()) {
          if (!entry.loading || entry.held === 0) continue;
          const { bytes, kept } = entry.rungs[entry.loading - 1]!;
          if (!kept && (bytes - entry.came) / share() > TOO_LONG) entry.stop!.abort();
        }
      // Whoever walked away from something frees its lane for what is wanted now.
      if (waiting.length && active >= lanes)
        for (const entry of entries.values())
          if (entry.loading && now - entry.asked > LINGER) entry.stop!.abort();
      const score = (entry: Entry) =>
        entry.seconds + (entry.held ? FIRST_LEAD + entry.held * UPGRADE_WAIT : 0);
      waiting.sort((a, b) => score(a) - score(b));
      // On a slow line something already held stays as it is: a copy that takes this long
      // would arrive after the walker has gone by, and keep the line from what is ahead.
      let slow: [Entry, number] | undefined;
      for (const entry of waiting) {
        if (active >= lanes) break;
        const level = target(entry);
        if (entry.held > 0 && eta(entry, level) > TOO_LONG) {
          if (!slow || entry.rungs[level - 1]!.bytes < slow[0].rungs[slow[1] - 1]!.bytes)
            slow = [entry, level];
          continue;
        }
        begin(entry, level);
      }
      // The rate is only known from what arrives. With nothing arriving, the smallest of
      // what was passed over is fetched now and then, in case the line has got better.
      if (active) quietSince = now;
      else if (slow && now - quietSince >= PROBE_AFTER) {
        quietSince = now;
        begin(...slow);
      }
      // With the line down everything soon waits out a long pause, and the line may be back
      // well before the first of them is over.
      if (!active && resting && failuresInARow >= DOWN_AFTER && now - lastBegun >= KNOCK_EVERY)
        begin(resting, resting.held + 1);
      tick++;
    },
    /** The level something is held at. */
    held: (id: string) => entries.get(id)?.held ?? 0,
    /** Whether a copy of something is on its way. */
    loading: (id: string) => !!entries.get(id)?.loading,
    /** How many fetches of something have failed since one last worked. */
    failures: (id: string) => entries.get(id)?.failures ?? 0,
    /** Tells the scheduler that something was let go down to a level, to make room. */
    lowered(id: string, level: number) {
      const entry = entries.get(id);
      if (entry) entry.held = Math.min(entry.held, level);
    },
    /** Whether nothing wanted is still to come. */
    get settled() {
      for (const entry of entries.values())
        if (entry.loading || (entry.tick === tick - 1 && entry.held < entry.want)) return false;
      return true;
    },
    /** Bytes a second, as the fetches so far have gone. */
    get rate() {
      return rate;
    },
    /** Whether fetches keep failing with none getting through. */
    get down() {
      return failuresInARow >= DOWN_AFTER;
    },
    /** Bytes that have come down the line. */
    get fetched() {
      return fetched;
    },
    get active() {
      return active;
    },
    /** Tries again at once what has failed, as when the browser says the line is back. */
    retry: again,
    /** Stops every fetch under way. */
    stop() {
      for (const entry of entries.values()) entry.stop?.abort();
    },
  };
}
