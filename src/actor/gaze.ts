import { wrap } from './route.ts';

/** One turn of the head, by an angle, and the rest after it. Times are in seconds. */
export type Turn = {
  yaw: number;
  pitch: number;
  duration: number;
  /** Rest before going on with a longer way round, and once the eyes are there. */
  pause: number;
  hold: number;
  age: number;
};

/** Speed up and slow down as a limb does, with no jerk at either end. */
const reach = (t: number) => t * t * t * (10 - 15 * t + 6 * t * t);

/** A long way round takes several turns. Arriving, the eyes fall a little short and correct. */
function nextTurn(yaw: number, pitch: number, settled: number, roll: () => number): Turn {
  const size = Math.abs(yaw);
  let part = 1;
  // The shoulders come round too when it is behind them, and that takes each turn further.
  if (size > 0.95) part = Math.min(size * 0.85, 0.8 + 0.3 * size + 0.2 * roll()) / size;
  else if (size > 0.2) part = 0.9 + 0.12 * roll();
  else {
    // Already there. Look over it instead of staring at one point.
    yaw += 0.13 * (roll() - 0.5);
    pitch += 0.07 * (roll() - 0.5);
  }
  const angle = Math.hypot(yaw * part, pitch * part);
  return {
    yaw: yaw * part,
    pitch: pitch * part,
    duration: (0.42 + 1.1 * angle) * (1.4 - 0.55 * settled),
    pause: (0.08 + 0.4 * roll()) * (1 - 0.6 * settled),
    hold: 0.5 + 0.9 * roll(),
    age: 0,
  };
}

/** How far the head moves this frame towards something this far round and up from where it points. */
export function moveHead(
  current: Turn | undefined,
  yaw: number,
  pitch: number,
  settled: number,
  delta: number,
  roll: () => number
) {
  let turn = current;
  if (turn) {
    const rest = Math.abs(yaw) > 0.35 ? turn.pause : turn.hold;
    if (turn.age >= turn.duration + rest) turn = undefined;
  }
  turn ??= nextTurn(wrap(yaw), pitch, settled, roll);
  const before = Math.min(1, turn.age / turn.duration);
  turn.age += delta;
  const after = Math.min(1, turn.age / turn.duration);
  const share = reach(after) - reach(before);
  // The chin drops on the way round.
  const dip = 0.09 * Math.min(1, Math.abs(turn.yaw));
  const dropped = Math.sin(Math.PI * after) ** 2 - Math.sin(Math.PI * before) ** 2;
  return { turn, yaw: turn.yaw * share, pitch: turn.pitch * share - dip * dropped };
}
