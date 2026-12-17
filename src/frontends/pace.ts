/** A gap this long is a pause, not a frame. */
const STALL = 250;
/** How many intervals the display's refresh is read from. */
const MEMORY = 60;
/** Intervals to see before trusting what they say about the display. */
const ENOUGH = 30;
/** Passes spent centring a first reading of the refresh on its cluster of intervals. */
const SEARCH = 8;
/** The share of the time still owed that each frame pays back. */
const SETTLE = 0.1;
/** How far into a further refresh the time owed must reach before that refresh is counted. */
const DOUBT = 0.6;

/**
 * A browser stamps each frame with the time it got round to it, which wanders by milliseconds,
 * while the display shows the frames exactly one refresh apart. Stepping the world by the stamps
 * makes a steady turn move unevenly on screen with no frame dropped. This clock advances by
 * whole refreshes instead, and pays back what the rounding leaves a little each frame, so it
 * never drifts from the real one.
 */
export function createPacer() {
  const intervals = new Float64Array(MEMORY);
  const sorted = new Float64Array(MEMORY);
  let count = 0;
  let last = -1;
  let shown = 0;
  let owed = 0;

  /** A first reading of the refresh: the centre of the shortest intervals that keep turning up. */
  function findCluster() {
    const length = Math.min(count, MEMORY);
    const order = sorted.subarray(0, length);
    order.set(intervals.subarray(0, length));
    order.sort();
    // A frame that missed a refresh took two, and says nothing about how long one is. So the
    // search starts among the short intervals and settles on the middle of their cluster.
    let centre = order[Math.floor(length / 5)]!;
    for (let pass = 0; pass < SEARCH; pass++) {
      let sum = 0;
      let used = 0;
      for (const interval of order) {
        if (Math.abs(interval - centre) > centre * 0.4) continue;
        sum += interval;
        used++;
      }
      if (used === 0) break;
      centre = sum / used;
    }
    return centre;
  }

  /** The display's refresh: the time the remembered frames took over the refreshes they spanned. */
  function getRefresh() {
    const length = Math.min(count, MEMORY);
    let time = 0;
    for (let i = 0; i < length; i++) time += intervals[i]!;
    // Added end to end the wander of the stamps cancels, which no single interval can offer.
    // The first reading only has to tell one refresh from two, and the second pass checks it.
    let refresh = findCluster();
    for (let pass = 0; pass < 2; pass++) {
      let refreshes = 0;
      for (let i = 0; i < length; i++) refreshes += Math.max(1, Math.round(intervals[i]! / refresh));
      refresh = time / refreshes;
    }
    return refresh;
  }

  return {
    /** Takes the time a browser gives a frame, and returns the time to step the world to. */
    frame(now: number) {
      if (last < 0) {
        last = shown = now;
        return shown;
      }
      const interval = now - last;
      last = now;
      if (interval <= 0) return shown;
      if (interval > STALL) {
        owed = 0;
        return (shown += interval);
      }
      intervals[count++ % MEMORY] = interval;
      if (count < ENOUGH) return (shown += interval);

      const refresh = getRefresh();
      owed += interval;
      // A step too many is paid back over many frames and one too few over the next, so a
      // second refresh is only counted once what is owed is well past the halfway mark.
      let step = Math.max(1, Math.floor(owed / refresh + 1 - DOUBT)) * refresh;
      owed -= step;
      // The frames stopped following the display, or it changed its rate. Start level.
      if (Math.abs(owed) > 2 * refresh) owed = 0;
      const paid = owed * SETTLE;
      step += paid;
      owed -= paid;
      return (shown += step);
    },
  };
}
