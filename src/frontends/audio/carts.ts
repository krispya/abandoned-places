import type { AudioRig } from './rig.ts';

/** One cart as it moved this frame. See Motion in the physics domain. */
export type CartMotion = {
  x: number;
  y: number;
  z: number;
  speed: number;
  spin: number;
  knock: number;
  support: number;
};

// How welded wire on a steel frame rings: pitch in hertz, seconds to lose most of it, and level.
// The frame is low and the basket a dense, uneven clatter above it. Everything on a cart is a bit
// loose, so nothing rings for long.
const MODES = [
  [283, 0.055, 0.45],
  [437, 0.06, 0.5],
  [596, 0.055, 0.55],
  [823, 0.07, 0.7],
  [1097, 0.065, 0.8],
  [1348, 0.075, 0.95],
  [1811, 0.06, 1],
  [2206, 0.055, 1],
  [2743, 0.05, 1.1],
  [3229, 0.04, 1.2],
  [3911, 0.035, 1.25],
  [4787, 0.026, 1.3],
  [5893, 0.018, 1.3],
] as const;
/** No two carts are bent the same way. They share these. */
const TUNINGS = [1, 1.09, 0.92, 1.19];
/** The most knocks played in a frame. In a crash the rest are drowned out anyway. */
const KNOCKS = 3;
/** Seconds of stillness before the voices are let go. */
const QUIET = 3;

type Basket = { strike: GainNode; pan: PannerNode; drag: GainNode; heard: number };
export type Carts = {
  baskets: Basket[];
  bus: GainNode;
  scrape: AudioBufferSourceNode;
  /** Seconds since any of them last moved. */
  still: number;
};

function createCarts({ context, master, room, noise }: AudioRig): Carts {
  const bus = context.createGain();
  // A heap of them coming down is loud. Bend the peaks over instead of clipping them.
  const limit = context.createWaveShaper();
  limit.curve = Float32Array.from({ length: 1025 }, (_, i) => 0.7 * Math.tanh(2 * (i / 512 - 1)));
  bus.connect(limit).connect(master);
  limit.connect(room.input);
  const scrape = context.createBufferSource();
  scrape.buffer = noise;
  scrape.loop = true;
  const baskets = TUNINGS.map((tuning) => {
    const pan = context.createPanner();
    pan.panningModel = 'HRTF';
    pan.distanceModel = 'inverse';
    pan.refDistance = 1.6;
    pan.rolloffFactor = 1.1;
    pan.connect(bus);
    const strike = context.createGain();
    // The bare tick of the contact, under the ringing.
    const tick = context.createGain();
    tick.gain.value = 0.09;
    strike.connect(tick).connect(pan);
    for (const [pitch, decay, level] of MODES) {
      const mode = context.createBiquadFilter();
      mode.type = 'bandpass';
      mode.frequency.value = pitch * tuning * (0.985 + 0.03 * Math.random());
      mode.Q.value = Math.PI * mode.frequency.value * decay;
      // The longer a mode rings, the less of a short blow gets into it. Even that out.
      const gain = context.createGain();
      gain.gain.value = level * decay * context.sampleRate * 0.015;
      strike.connect(mode).connect(gain).connect(pan);
    }
    // Wire dragged over carpet: a dull hiss that also sets the basket humming.
    const nap = context.createBiquadFilter();
    nap.type = 'bandpass';
    nap.frequency.value = 1500 * tuning;
    nap.Q.value = 0.6;
    const drag = context.createGain();
    drag.gain.value = 0;
    scrape.connect(nap).connect(drag).connect(strike);
    return { strike, pan, drag, heard: 0 };
  });
  scrape.start(0, Math.random() * 8);
  return { baskets, bus, scrape, still: 0 };
}

/** A short burst of noise into the wires. Harder ones are brighter and last a little longer. */
function strike({ context, noise }: AudioRig, basket: Basket, at: number, force: number) {
  const hard = Math.min(1, force / 2.5);
  const source = context.createBufferSource();
  source.buffer = noise;
  const tone = context.createBiquadFilter();
  tone.type = 'lowpass';
  tone.frequency.value = 1500 + 9000 * hard ** 0.6;
  const level = context.createGain();
  const length = 0.004 + 0.012 * hard;
  level.gain.setValueAtTime(0.6 * force ** 0.8, at);
  level.gain.exponentialRampToValueAtTime(0.001, at + length);
  source.connect(tone).connect(level).connect(basket.strike);
  source.start(at, Math.random() * 8, length);
}

/** The weight of the frame arriving on the carpet. */
function thump({ context }: AudioRig, { pan }: Basket, at: number, force: number) {
  const body = context.createOscillator();
  body.frequency.setValueAtTime(105 + 40 * Math.random(), at);
  body.frequency.exponentialRampToValueAtTime(48, at + 0.09);
  const level = context.createGain();
  level.gain.setValueAtTime(0, at);
  level.gain.linearRampToValueAtTime(Math.min(0.4, 0.12 * force), at + 0.004);
  level.gain.exponentialRampToValueAtTime(0.001, at + 0.17);
  body.connect(level).connect(pan);
  body.start(at);
  body.stop(at + 0.18);
}

/** A caster left spinning in the air ticks slower and slower. */
function spinCaster(rig: AudioRig, basket: Basket, at: number) {
  let gap = 0.03 + 0.02 * Math.random();
  const slowing = 1.09 + 0.07 * Math.random();
  for (let level = 0.05; level > 0.012; level *= 0.9) {
    strike(rig, basket, at, level * (0.7 + 0.6 * Math.random()));
    at += gap;
    gap *= slowing;
  }
}

/** Every knock comes from the physics, so no two falls sound the same. */
export function hearCarts(rig: AudioRig, moving: CartMotion[], delta: number) {
  const stirring = moving.some(({ speed, knock }) => speed > 0.03 || knock > 0.04);
  if (!stirring && !rig.carts) return;
  const carts = (rig.carts ??= createCarts(rig));
  const now = rig.context.currentTime;
  carts.still = stirring ? 0 : carts.still + delta;
  if (carts.still > QUIET) {
    carts.scrape.stop();
    carts.bus.disconnect();
    rig.carts = undefined;
    return;
  }
  const { baskets } = carts;
  const drags = baskets.map(() => 0);
  let shaking = 0;
  const knocks: { cart: CartMotion; basket: Basket }[] = [];
  moving.forEach((cart, i) => {
    const basket = baskets[i % baskets.length]!;
    if (cart.knock > 0.04) knocks.push({ cart, basket });
    drags[i % baskets.length]! += cart.speed * cart.support;
    shaking += (cart.speed + 0.25 * cart.spin) * cart.support;
  });
  baskets.forEach(({ drag }, i) => {
    drag.gain.setTargetAtTime(0.011 * Math.min(3, drags[i]!), now, 0.05);
  });

  knocks.sort((a, b) => b.cart.knock - a.cart.knock);
  for (const { cart, basket } of knocks.slice(0, KNOCKS)) {
    // The physics only says which frame it was in.
    const at = now + 0.004 + Math.random() * delta;
    // Each voice stands where its latest loud knock was.
    if (cart.knock > basket.heard) {
      for (const axis of ['x', 'y', 'z'] as const) {
        const position = basket.pan[`position${axis.toUpperCase() as 'X' | 'Y' | 'Z'}`];
        if (basket.heard) position.setTargetAtTime(cart[axis], now, 0.03);
        else position.setValueAtTime(cart[axis], now);
      }
      basket.heard = cart.knock;
    }
    strike(rig, basket, at, cart.knock);
    if (cart.knock > 0.5 && cart.y < 0.9) thump(rig, basket, at, cart.knock);
    if (cart.knock > 0.9 && Math.random() < 0.3) spinCaster(rig, basket, at + 0.25);
  }
  for (const basket of baskets) basket.heard *= Math.exp(-3 * delta);

  // The child seat, the coin lock and loose wires chatter for as long as anything shakes them.
  if (Math.random() < Math.min(45, 7 * shaking) * delta) {
    const { basket } = knocks[Math.floor(Math.random() * knocks.length)] ?? {
      basket: baskets[Math.floor(Math.random() * baskets.length)]!,
    };
    strike(rig, basket, now + Math.random() * delta, 0.04 + 0.16 * Math.random() ** 2);
  }
}
