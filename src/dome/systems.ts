import { smoothstep } from 'math';
import { Global, R, system } from 'koota';
import { SLICES, Figure } from '../figure/traits.ts';
import { FIRST_DOME } from '../level/domes.ts';
import { Revelation } from '../level/traits.ts';
import { DARK } from '../level/config.ts';
import { Time } from '../time/traits.ts';
import { getCageShade } from './cage.ts';
import { LAMP_ANCHOR, LAMP_CHAIN, type Place } from './plan.ts';
import { Dome, IsShut, SECTORS, type Progress } from './traits.ts';

const TURN = Math.PI * 2;
const RATE = Math.sqrt(9.81 / LAMP_CHAIN);
/** How far the lamp swings to either side and towards the way out, in radians. */
const REACH = 0.16;
const DRIFT = 0.045;
/** The cage turns by itself at this many radians a second, and this far for each one gone round the figure. */
const IDLE = 0.3;
const GEAR = 2.6;

// What happens as the figure is walked round, in radians. It is an idol to begin with. While it
// becomes the rose the apse becomes itself. When that is whole the room goes. The stars run and
// it gets light round the woman.
const DRESS = [0.35, 2.2] as const;
const FALL = [2.5, 4.1] as const;
const MELT = [5, 7.6] as const;
const DAY = [6.2, 10.4] as const;
/** Seconds for what is in shadow to go as far as it should, and what is in the light to, as a share of that pace. */
const LAG = 1.4;
const CREEP = 0.12;
const MELT_LAG = 0.5;
const DAY_LAG = 2.2;
/** Seconds for the lamp to come up after the dark. */
const KINDLE = 2.6;
/** The walls can be walked through when this much of them is gone. */
const OPEN = 0.9;

const share = ([from, to]: readonly [number, number], at: number) =>
  Math.min(1, Math.max(0, (at - from) / (to - from)));

/** To the nearest decimetre, since a place is kept to fewer digits than it is worked out to. */
export const keyOf = ({ x, z }: Place) => `${Math.round(x * 10)},${Math.round(z * 10)}`;
const isFirst = (place: Place) => keyOf(place) === keyOf(FIRST_DOME);

export function progressAt(place: Place): Progress {
  // Only the first has a room in front of it.
  const open = !isFirst(place);
  return {
    place,
    dress: new Float32Array(SECTORS),
    fall: new Float32Array(SECTORS).fill(open ? 1 : 0),
    melt: 0,
    hour: 0,
    turned: 0,
    wake: new Float32Array(SLICES * 2),
  };
}

/** Swings the lamp on its chain and turns the cage round it, faster the faster the figure is circled. */
export const swingLamp = system((world) => {
  world
    .query(Global(Dome), R(Global(Time, Figure, Revelation)))
    .each((dome, { delta, elapsed }, figure, revelation) => {
      if (!dome.current) return;
      const [ax, ay, az] = LAMP_ANCHOR;
      // The two swings are a little out of step, so the path never quite repeats.
      const across = REACH * Math.sin(RATE * elapsed);
      const along = DRIFT * Math.sin(RATE * 0.93 * elapsed + 1.3);
      const drop = Math.sqrt(Math.max(0, 1 - Math.sin(across) ** 2 - Math.sin(along) ** 2));
      dome.lamp.write([
        ax + LAMP_CHAIN * Math.sin(across),
        ay - LAMP_CHAIN * drop,
        az + LAMP_CHAIN * Math.sin(along),
      ]);
      dome.twist += (IDLE + figure.rate * GEAR) * delta;
      dome.lit = smoothstep(0, KINDLE, revelation.since - DARK);
    });
});

/**
 * Lets the place turn into the next thing where the shadows fall. A bar of the lamp's cage comes
 * round, and what its shadow has crossed does not come back into the light as it was.
 */
export const passShadows = system((world) => {
  world.query(Global(Dome), R(Global(Time, Figure))).each((dome, { delta }, { turned, watched }) => {
    const { current } = dome;
    if (!current) return;
    const dress = smoothstep(DRESS[0], DRESS[1], turned);
    const fall = smoothstep(FALL[0], FALL[1], turned);
    let dressed = 0;
    let gone = 0;
    for (let i = 0; i < SECTORS; i++) {
      const angle = (i / SECTORS) * TURN;
      const shade = getCageShade(0, 0, dome.twist, Math.sin(angle), Math.cos(angle));
      const step = 1 - Math.exp((-delta * (CREEP + (1 - CREEP) * shade)) / LAG);
      const pass = (counts: Float32Array, want: number) => {
        const was = counts[i]!;
        let now = Math.max(was, was + (want - was) * step);
        // The last of it would take for ever.
        if (want >= 1 && now > 0.995) now = 1;
        counts[i] = now;
        return now / SECTORS;
      };
      dressed += pass(current.dress, dress);
      gone += pass(current.fall, fall);
    }
    dome.dressed = dressed;
    dome.gone = gone;
    // Like the figure, the sky only changes while that is looked at.
    const seen = delta * watched;
    current.melt += (share(MELT, turned) - current.melt) * (1 - Math.exp(-seen / MELT_LAG));
    current.hour += (share(DAY, turned) - current.hour) * (1 - Math.exp(-seen / DAY_LAG));
  });
  const { current, gone } = world.get(Dome)!;
  if (current && gone > OPEN && isFirst(current.place)) world.query(IsShut).destroyAll();
});
