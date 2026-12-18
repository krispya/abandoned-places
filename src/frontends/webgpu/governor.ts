/** The frame rate the picture is sized for. */
const REFRESH = 1000 / 60;
// A frame that misses a refresh arrives a whole refresh late, so count late frames
// and ignore how late they are.
const LATE = REFRESH + 6;
// Longer than this is a hidden tab or a pipeline compiling, not the frame rate.
const STALL = 250;
const WINDOW = 60;
/** Step down when this share of a window was late. One frame in twelve reads as stutter. */
const TOO_SLOW = 0.08;
/** A window this clean counts towards stepping back up. */
const SMOOTH = 0.02;
/** A finer step is tried soon if its GPU time is expected to stay under this share of a refresh. */
const HEADROOM = 0.7;
/** Above this share of a refresh the GPU reads as having nothing left. */
const SPENT = 0.85;
/**
 * How many times longer to wait before trying a finer step when the GPU reads as spent. Safari
 * reports a whole refresh for every frame however little the GPU did, so the reading cannot
 * rule a finer step out. It can only make the wait a long one.
 */
const DOUBTED = 6;
/** How many times longer to wait before trying a step that the GPU times do not vouch for. */
const UNSURE = 3;
/** When the GPU works for less than this share of a refresh, late frames are not its doing. */
const IDLE = 0.5;
/** Good windows needed before a finer step is tried. About five seconds. */
const PATIENCE = 5;
/**
 * Work that comes back this long after it was sent was queued behind the frames before it.
 * Safari goes on handing out frames on time while its GPU falls behind, so the lateness
 * shows here and nowhere else: as a picture that trails the hand by a tenth of a second.
 */
const BEHIND = 3 * REFRESH;
/** Frames after a change of step whose queue was filled at the old size. */
const SETTLING = 30;
/** The longest a failed step is left alone, as a multiple of the usual wait. */
const LONGEST = 16;
/** A step that holds for this many windows is trusted a little more. About two minutes. */
const PROVEN = 120;

/**
 * Chooses the step of a resolution ladder. Step zero is the finest. `costs` is the GPU work
 * of each step relative to the others.
 *
 * It drops a step as soon as enough frames have run late, or have come back from the GPU
 * well after they were sent. It climbs after a smooth spell: a short one when the GPU time
 * measured at this step, scaled to the finer one, leaves room to spare, and a long one
 * otherwise, because a GPU that slows its clock under a light load reports longer times
 * than it needs. The wait is longest when the times say the GPU has nothing left. A step
 * that had to be left is tried again after twice as long each time, and after half as long
 * once it has held for a couple of minutes. The first `warmup` frames are not judged:
 * pipelines are still compiling and images still arriving.
 */
export function createGovernor(costs: readonly number[], start = 0, warmup = 0) {
  const steps = costs.length;
  let step = Math.min(Math.max(start, 0), steps - 1);
  let last = -1;
  let frames = 0;
  let late = 0;
  let lagging = 0;
  let good = 0;
  let held = 0;
  let settling = 0;
  let work = 0;
  let works = 0;
  let behind = 0;
  /** How many times the usual wait each step asks before it is tried. */
  const waits = costs.map(() => 1);
  const report = { late: 0, gpu: 0, fps: 0, behind: 0 };
  let span = 0;

  function move(to: number) {
    step = to;
    good = 0;
    held = 0;
    lagging = 0;
    settling = SETTLING;
    // Times measured at the old size say nothing about the new one.
    work = 0;
    works = 0;
    behind = 0;
  }

  return {
    get step() {
      return step;
    },
    /**
     * The last full window: share of late frames, mean GPU milliseconds or zero, frames a
     * second, and how long after it was sent a frame's work came back, in milliseconds.
     */
    report,
    /**
     * Takes how long the GPU worked on one frame, and how long after the frame was sent its
     * work came back, both in milliseconds.
     */
    work(ms: number, after = 0) {
      if (!(ms >= 0) || ms > STALL) return;
      work += ms;
      works++;
      behind += after;
      if (after > BEHIND && after < STALL && settling === 0 && warmup <= 0) lagging++;
    },
    /** Takes the time of each frame in milliseconds and returns the step to draw it at. */
    frame(now: number) {
      const interval = now - last;
      const stalled = last < 0 || interval > STALL || interval <= 0;
      last = now;
      if (stalled || warmup-- > 0) return step;
      frames++;
      span += interval;
      if (interval > LATE) late++;
      if (settling > 0) settling--;

      const gpu = works >= frames / 2 ? work / works : 0;
      // A display held to thirty frames a second, as a phone saving power is, makes every
      // frame late while the GPU sits idle. Fewer pixels would not bring any of them back.
      const idle = gpu > 0 && gpu < IDLE * REFRESH;
      // Enough late frames settle it without waiting for the window to fill. So does a queue.
      const queued = lagging > TOO_SLOW * WINDOW;
      const slow = (late > TOO_SLOW * WINDOW && !idle) || queued;
      if (frames < WINDOW && !slow) return step;

      const share = late / frames;
      const trailing = lagging / frames;
      report.late = share;
      report.gpu = gpu;
      report.fps = (1000 * frames) / span;
      report.behind = works ? behind / works : 0;
      frames = 0;
      late = 0;
      lagging = 0;
      span = 0;
      work = 0;
      works = 0;
      behind = 0;

      if (slow) {
        if (step < steps - 1) {
          // This size did not hold, so it is left alone for longer the next time.
          waits[step] = Math.min(LONGEST, waits[step]! * 2);
          move(step + 1);
        }
        good = 0;
        return step;
      }
      if ((share > SMOOTH && !idle) || trailing > SMOOTH) {
        good = 0;
        return step;
      }
      good++;
      if (++held % PROVEN === 0) waits[step] = Math.max(1, waits[step]! / 2);
      if (step === 0) return step;
      const fits = gpu > 0 && (gpu * costs[step - 1]!) / costs[step]! < HEADROOM * REFRESH;
      const doubt = fits ? 1 : gpu > SPENT * REFRESH ? DOUBTED : UNSURE;
      if (good >= doubt * PATIENCE * waits[step - 1]!) move(step - 1);
      return step;
    },
  };
}
