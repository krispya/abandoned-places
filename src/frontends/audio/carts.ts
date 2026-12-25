import { takeOffset } from './footsteps.ts';
import type { AudioRig } from './rig.ts';

/** One cart as it moved this frame. See Motion in the physics domain. */
export type CartMotion = {
  x: number;
  y: number;
  z: number;
  speed: number;
  knock: number;
  support: number;
};

// Recorded takes, one after another: single clinks, then short clatters and soft rattles.
const KINDS = {
  clink: { count: 12, start: 0, seconds: 0.35 },
  clatter: { count: 5, start: 4.2, seconds: 0.8 },
  rattle: { count: 3, start: 8.2, seconds: 0.8 },
} as const;
type Kind = keyof typeof KINDS;
const SECONDS = 10.6;

export type Carts = {
  /** Missing while it loads or if it could not. */
  recording?: AudioBuffer;
  previous: Partial<Record<Kind, number>>;
  /** When each kind may be heard again, on the audio clock. */
  next: Record<Kind, number>;
};

/** Fetch the takes once a cart is close enough to be loaded. They stay silent until then. */
async function loadCarts({ context }: AudioRig, carts: Carts) {
  try {
    const response = await fetch('assets/audio/carts.mp3', { priority: 'low' });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    carts.recording = await context.decodeAudioData(await response.arrayBuffer());
  } catch (error) {
    console.warn('Could not load the shopping carts', error);
  }
}

/** Never the same take twice running. */
function pick(carts: Carts, kind: Kind) {
  const { count, start, seconds } = KINDS[kind];
  const previous = carts.previous[kind];
  let take = Math.floor(Math.random() * (previous === undefined ? count : count - 1));
  if (previous !== undefined && take >= previous) take++;
  carts.previous[kind] = take;
  return start + take * seconds;
}

function play(
  { context, master, room }: AudioRig,
  recording: AudioBuffer,
  { x, y, z }: CartMotion,
  offset: number,
  seconds: number,
  level: number,
  { rate, tone }: { rate: number; tone: number }
) {
  const source = context.createBufferSource();
  source.buffer = recording;
  source.playbackRate.value = rate;
  const filter = context.createBiquadFilter();
  filter.type = 'lowpass';
  filter.frequency.value = tone;
  filter.Q.value = -3;
  const gain = context.createGain();
  gain.gain.value = level;
  const pan = context.createPanner();
  pan.panningModel = 'equalpower';
  pan.distanceModel = 'inverse';
  pan.refDistance = 2;
  pan.rolloffFactor = 1.2;
  pan.positionX.value = x;
  pan.positionY.value = y;
  pan.positionZ.value = z;
  source.connect(filter).connect(gain).connect(pan).connect(master);
  pan.connect(room.input);
  source.start(context.currentTime + 0.012 * Math.random(), offset, seconds);
}

/**
 * The physics picks the moment, the place and the force, and a recording gives the sound. Only the
 * hardest knock is heard and there is a gap after each, so a heap coming down stays a few distinct
 * clatters instead of a roar.
 */
export function hearCarts(rig: AudioRig, moving: CartMotion[]) {
  if (!moving.length) return;
  if (!rig.carts) {
    rig.carts = { previous: {}, next: { clink: 0, clatter: 0, rattle: 0 } };
    void loadCarts(rig, rig.carts);
  }
  const { carts } = rig;
  const { recording, next } = carts;
  if (!recording) return;
  const now = rig.context.currentTime;
  const padding = Math.max(0, recording.duration - SECONDS) / 2;
  const hear = (kind: Kind, cart: CartMotion, level: number, rate: number, tone: number) => {
    const offset = padding + pick(carts, kind);
    const vary = 0.94 + 0.12 * Math.random();
    play(rig, recording, cart, offset, KINDS[kind].seconds, level, { rate: rate * vary, tone });
  };

  let hardest = moving[0]!;
  let quickest = moving[0]!;
  let stir = 0;
  for (const cart of moving) {
    if (cart.knock > hardest.knock) hardest = cart;
    if (cart.speed > quickest.speed) quickest = cart;
    stir += cart.speed * cart.support;
  }
  const { knock } = hardest;
  const force = Math.min(1, knock / 3);
  if (knock > 0.8 && now >= next.clatter) {
    // The heavier it lands, the lower and fuller it sounds.
    hear('clatter', hardest, 0.24 + 0.34 * force, 0.98 - 0.12 * force, 4200 + 4500 * force);
    next.clatter = now + 0.3 + 0.3 * Math.random();
    next.clink = now + 0.14;
    // Its weight arrives on the floor like a heavy step.
    const { recordings, floor } = rig.footsteps;
    const ground = floor && recordings[floor];
    if (ground && hardest.y < 0.9) {
      const at = takeOffset(6 + Math.floor(4 * Math.random()), ground.duration);
      play(rig, ground, hardest, at, 0.3, 0.2 + 0.5 * force, { rate: 0.62, tone: 900 });
    }
  } else if (knock > 0.14 && now >= next.clink) {
    hear('clink', hardest, 0.06 + 0.24 * Math.min(1, knock), 1, 3000 + 5500 * Math.min(1, knock));
    next.clink = now + 0.09 + 0.2 * Math.random();
  }
  // Wires sliding over each other, for as long as any of them are on the move.
  if (stir > 0.35 && now >= next.rattle) {
    hear('rattle', quickest, 0.17 * Math.min(1, stir / 7) ** 0.7, 0.95, 4500);
    next.rattle = now + 0.5 + 0.35 * Math.random();
  }
}
