// A frame that misses 60 Hz arrives a whole refresh late, so count late frames
// and ignore how late they are.
const LATE = 1000 / 60 + 6;
// Longer than this is a hidden tab or a chunk compiling, not the frame rate.
const STALL = 250;
const WINDOW = 90;
/** Step down when this share of a window was late. */
const TOO_SLOW = 0.2;
/** A window this clean counts towards stepping back up. */
const SMOOTH = 0.03;
/** Clean windows needed before a finer step is tried. About fifteen seconds. */
const PATIENCE = 10;
/** A finer step that fails within this many windows is left alone for longer each time. */
const PROBATION = 4;

/**
 * Chooses the step of a resolution ladder from the time between frames. Step zero is the
 * finest. It drops a step as soon as frames run late, and climbs back only after a long
 * smooth spell, waiting longer after each climb that had to be undone.
 */
export function createGovernor(steps: number, start = 0) {
  let step = Math.min(Math.max(start, 0), steps - 1);
  let last = -1;
  let frames = 0;
  let late = 0;
  let smooth = 0;
  let patience = PATIENCE;
  let probation = 0;

  return {
    get step() {
      return step;
    },
    /** Takes the time of each frame in milliseconds and returns the step to draw it at. */
    frame(now: number) {
      const interval = now - last;
      const stalled = last < 0 || interval > STALL || interval <= 0;
      last = now;
      if (stalled) return step;
      frames++;
      if (interval > LATE) late++;
      if (frames < WINDOW) return step;

      const share = late / frames;
      frames = 0;
      late = 0;
      if (probation > 0) probation--;
      if (share > TOO_SLOW && step < steps - 1) {
        step++;
        // The climb that led here did not hold.
        if (probation > 0) patience *= 2;
        probation = 0;
        smooth = 0;
      } else if (share <= SMOOTH) {
        smooth++;
        if (smooth >= patience && step > 0) {
          step--;
          smooth = 0;
          probation = PROBATION;
        }
      } else {
        smooth = 0;
      }
      return step;
    },
  };
}
