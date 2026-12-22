import { BREACH, CHANNEL } from '../../level/breach.ts';
import type { AudioRig } from './rig.ts';

/** Each little pocket of air in the stream rings briefly, rising as it shrinks.
 * Two different runs of bubbles under the steadier roar of the spill. */
function stream(rig: AudioRig) {
  const { context, master, room, noise } = rig;
  const source = context.createBufferSource();
  const rate = context.sampleRate;
  const length = rate * 7;
  const buffer = context.createBuffer(2, length, rate);
  for (let ear = 0; ear < 2; ear++) {
    const samples = buffer.getChannelData(ear);
    for (let i = 0; i < 1200; i++) {
      const start = Math.floor(Math.random() * length);
      const frequency = 240 + 2200 * Math.random() ** 2;
      const span = (0.022 + Math.random() * 0.06) * rate;
      const gain = (0.018 + 0.15 * Math.random() ** 3) * Math.sqrt(260 / frequency);
      for (let j = 0; j < span; j++) {
        const t = j / span;
        const phase = (2 * Math.PI * frequency * j) / rate;
        const index = (start + j) % length;
        samples[index] =
          samples[index]! +
          gain * Math.sin(phase * (1 + 0.12 * t)) * Math.min(1, t * 45) * Math.exp(-6 * t);
      }
    }
  }
  source.buffer = buffer;
  source.loop = true;
  const flow = context.createGain();
  flow.gain.value = 0;
  source.connect(flow);
  flow.connect(room.input);
  flow.connect(master);
  source.start();
  const spray = context.createBufferSource();
  spray.buffer = noise;
  spray.loop = true;
  const filter = context.createBiquadFilter();
  filter.type = 'bandpass';
  filter.frequency.value = 1650;
  filter.Q.value = 0.52;
  const fall = context.createGain();
  fall.gain.value = 0;
  spray.connect(filter).connect(fall);
  fall.connect(master);
  fall.connect(room.input);
  spray.start(0, 2.2);
  return { flow, fall, filter };
}

export type Water = ReturnType<typeof stream>;

export function hearWater(rig: AudioRig, x: number, y: number, z: number) {
  const { flow, fall, filter } = (rig.water ??= stream(rig));
  const t = rig.context.currentTime;
  const below = Math.min(1, Math.max(0, -y / 6));
  const edge = Math.max(0, 1 - Math.hypot(x - BREACH.x, z - BREACH.z) / 5);
  const distance = Math.abs(z - BREACH.z - CHANNEL.exit);
  const rush = below * Math.max(0, 1 - distance / 5);
  const level = 0.28 + 0.5 * edge + below * 0.72;
  flow.gain.setTargetAtTime(level * (1 + 0.12 * Math.sin(1.45 * t)), t, 0.24);
  filter.frequency.setTargetAtTime(
    850 + below * 900 + 950 * rush + 120 * Math.sin(t * 1.14),
    t,
    0.16
  );
  fall.gain.setTargetAtTime(0.115 * level + 0.16 * rush, t, 0.25);
  rig.room.far.gain.setTargetAtTime(0.13 + 0.46 * below, t, 0.18);
  rig.room.damping.frequency.setTargetAtTime(2200 + 2200 * below, t, 0.18);
  return (0.14 + 0.05 * Math.sin(t * 0.83) + 0.035 * Math.sin(t * 1.27)) * level;
}
