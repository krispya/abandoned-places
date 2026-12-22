import { Global, R, system } from 'koota';
import { IsActive, View } from '../camera/traits.ts';
import { RectLight } from '../level/traits.ts';
import { Transform } from '../spatial/traits.ts';
import { Time } from '../time/traits.ts';
import { getCageShade } from '../dome/cage.ts';
import { keyOf, progressAt } from '../dome/systems.ts';
import { Dome, type Progress } from '../dome/traits.ts';
import { Figure, FORMS, SLICES, Stand, Wake } from './traits.ts';

const TURN = Math.PI * 2;
/** How far off it is there to be seen, in metres. */
const SIGHT = 32;
const DOME_SIGHT = 60;
/** How near it has to be to be walked round. */
const ROUND = 7;
/** What only looking at it is worth, in radians a second, so that it never waits for ever. */
const GAZE = 0.05;
/** How far round it stays one thing, and how far it then takes to become the next, in radians. */
const WHOLE = 0.8;
const CHANGING = 2.1;
/** Response times in seconds for the stone to soften, for its surface to follow, and for the shadow. */
const SOFTEN = 0.8;
const FLOW = 0.6;
/** How fast it softens in the light of the lamp, as a share of its pace in shadow. */
const CREEP = 0.35;
/** How far it reaches to either side of its middle, in its own heights. */
const REACH = 0.56;
const SHADOW_LAG = 0.5;

/** The form that belongs to having been walked this far round. */
export function formAfter(turned: number) {
  const last = FORMS.length - 1;
  const leg = Math.floor(turned / (WHOLE + CHANGING));
  if (leg >= last) return last;
  const share = Math.max(0, (turned - leg * (WHOLE + CHANGING) - WHOLE) / CHANGING);
  // The start of a change is the hardest to see, so more of the way is spent on it.
  return leg + 1 - (1 - share) ** 1.7;
}

/** Finds the figure where it stands now, and the lamp that throws its shadow. */
export const placeFigure = system((world) => {
  const view = world.queryFirst(View, IsActive)?.get(View);
  if (!view) return;
  const [px, , pz] = view.position;
  let nearest = Infinity;
  let place:
    { x: number; y: number; z: number; facing: number; height: number; dome: boolean } | undefined;
  world.query(R(Stand)).each(({ position, facing, height, dome }) => {
    const away = Math.hypot(position.$0 - px, position.$2 - pz);
    if (away < (dome ? DOME_SIGHT : SIGHT) && away < nearest) {
      nearest = away;
      place = { x: position.$0, y: position.$1, z: position.$2, facing, height, dome };
    }
  });
  const figure = world.get(Figure)!;
  if (!place) {
    if (figure.present) world.set(Figure, { present: false });
    return;
  }
  const { x, y, z, facing, height, dome } = place;
  if (figure.present && figure.position[0] === x && figure.position[2] === z) return;

  // A dome keeps what became of it, and of the figure there. Anywhere else it goes on from what it
  // was, and starts over once it has been everything.
  const wake = world.get(Wake)!;
  const { current: left, seen } = world.get(Dome)!;
  if (left) {
    left.turned = figure.turned;
    left.wake.set(wake);
  }
  let current: Progress | undefined;
  let turned = left || figure.want >= 1 ? 0 : figure.turned;
  if (dome) {
    const at = { x, z, facing };
    current = seen.get(keyOf(at));
    if (!current) seen.set(keyOf(at), (current = progressAt(at)));
    turned = current.turned;
    wake.set(current.wake);
  } else if (turned === 0) wake.fill(0);
  world.set(Dome, { current });
  world.set(Figure, { turned, cast: formAfter(turned) + 1 });

  const light = [0, 0, 0, 0] as [number, number, number, number];
  let least = Infinity;
  if (!dome)
    world.query(R(Transform), RectLight).each((at) => {
      const [lx, ly, lz] = [at.position.$0, at.position.$1, at.position.$2];
      // One straight overhead only leaves a pool round its feet.
      const away = Math.abs(Math.hypot(lx - x, lz - z) - 2);
      if (away >= least || away > 4) return;
      least = away;
      light.splice(0, 4, lx, ly, lz, 0.32);
    });
  world.set(Figure, {
    present: true,
    dome,
    height,
    position: [x, y, z],
    facing,
    angle: Math.atan2(px - x, pz - z),
    light,
  });
});

/**
 * Turns the figure into the next thing as it is walked round, either way. It only changes under
 * a gaze, and one side of it a little ahead of the other. Its shadow does not wait to be seen.
 */
export const changeFigure = system((world) => {
  const view = world.queryFirst(View, IsActive)?.get(View);
  const wake = world.get(Wake)!;
  if (!view) return;
  world.query(Global(Figure), R(Global(Time, Dome))).each((figure, { delta, elapsed }, dome) => {
    if (!figure.present) return;
    const dx = view.position[0] - figure.position.$0;
    const dy = view.position[1] - figure.position.$1 - 0.6 * figure.height;
    const dz = view.position[2] - figure.position.$2;
    const angle = Math.atan2(dx, dz);
    const step = angle - figure.angle - TURN * Math.round((angle - figure.angle) / TURN);
    figure.angle = angle;

    const reach = Math.hypot(dx, dy, dz) || 1;
    const [fx, fy, fz] = forward(view.viewProjection);
    const off = Math.acos(Math.min(1, Math.max(-1, -(dx * fx + dy * fy + dz * fz) / reach)));
    const watched = Math.min(1, Math.max(0, 2.4 - (2 * off) / (view.fov / 2)));
    const seen = delta * watched;
    const near = Math.hypot(dx, dz) < ROUND;
    figure.rate = near && delta > 0 ? Math.min(6, Math.abs(step) / delta) : 0;
    if (near) figure.turned += Math.abs(step) + GAZE * seen;
    figure.want = Math.min(formAfter(figure.turned), figure.dome ? FORMS.length - 1 : 1);
    let sum = 0;
    const flow = 1 - Math.exp(-seen / FLOW);
    for (let i = 0; i < SLICES; i++) {
      // Under the dome it gives way where the shadow of a bar crosses it. Anywhere else a slow
      // swell crosses it from side to side instead.
      const pace = dome.current
        ? CREEP +
          (1 - CREEP) *
            getCageShade(
              dome.lamp.$0,
              dome.lamp.$2,
              dome.twist,
              (i / (SLICES - 1) - 0.5) * 2 * REACH * figure.height,
              0
            )
        : 0.62 + 0.38 * Math.sin(elapsed * 0.9 - i * 0.24);
      const before = wake[i]!;
      wake[i] = before + (figure.want - before) * (1 - Math.exp((-seen * pace) / SOFTEN));
      const shown = SLICES + i;
      wake[shown] = wake[shown]! + ((before + wake[i]!) / 2 - wake[shown]!) * flow;
      sum += wake[shown]!;
    }
    figure.watched = watched;
    figure.shown = sum / SLICES;
    figure.cast += (figure.want + 1 - figure.cast) * (1 - Math.exp(-delta / SHADOW_LAG));
  });
});

/** The way a camera faces, from the last row of its projection. */
function forward(m: ArrayLike<number>) {
  const length = Math.hypot(m[3]!, m[7]!, m[11]!) || 1;
  return [m[3]! / length, m[7]! / length, m[11]! / length] as const;
}
