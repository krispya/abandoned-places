import type { Room } from '../../level/layout.ts';
import { CELL, type Cell } from '../../level/maze.ts';

/** A folded tunnel occupies a large rectangle on the plan, but its legs are one cell wide. */
export function roomSound(room: Room, cell: Cell) {
  const width = room.kind === 'tunnel' ? 1 : room.width;
  const height = cell.height + (cell.descent?.depth ?? 0);
  const volume = width * room.length * CELL * CELL * height;
  // Give each doubling of volume equal weight, from a 60 m³ passage to a 3,840 m³ hall.
  const size = Math.min(1, Math.log2(Math.max(60, volume) / 60) / 6);
  const hard = cell.floor === 'linoleum';
  const enclosed = cell.floor && cell.height ? (cell.light === -1 ? 0.55 : 1) : 0;
  return {
    near: (hard ? 0.33 : 0.21) * (1 - 0.7 * size) * enclosed,
    far: (hard ? 0.48 : 0.32) * size * enclosed,
    cutoff: hard ? 5100 : 2300,
    air: 540 - 300 * size,
  };
}

/** A few wall returns followed by a diffuse, independently scattered tail in each ear. */
function reflections(context: BaseAudioContext, seconds: number, onset: number) {
  const rate = context.sampleRate;
  const impulse = context.createBuffer(2, Math.ceil(seconds * rate), rate);
  for (let ear = 0; ear < 2; ear++) {
    const samples = impulse.getChannelData(ear);
    const start = Math.round(onset * rate);
    const decay = Math.exp(-6.91 / samples.length); // -60 dB over the tail
    let level = 1;
    let energy = 0;
    for (let i = start; i < samples.length; i++) {
      const value = (Math.random() * 2 - 1) * level;
      samples[i] = value;
      energy += value * value;
      level *= decay;
    }
    // Keep the same total energy for short and long tails, at any device sample rate.
    const scale = 0.85 / Math.sqrt(energy);
    for (let i = start; i < samples.length; i++) samples[i] *= scale;
    samples[Math.round(start * (1 + ear * 0.28))] += 0.4;
    samples[Math.round(start * (2.3 - ear * 0.4))] -= 0.28;
  }
  const reverb = context.createConvolver();
  reverb.normalize = false;
  reverb.buffer = impulse;
  return reverb;
}

/** Fade the inputs so the last step in a room can finish ringing across a doorway. */
export function createRoomSound(context: BaseAudioContext, master: GainNode) {
  const input = context.createBiquadFilter();
  input.type = 'highpass';
  input.frequency.value = 145;
  const damping = context.createBiquadFilter();
  damping.type = 'lowpass';
  const near = context.createGain();
  const far = context.createGain();
  near.gain.value = far.gain.value = 0;
  input.connect(damping);
  damping
    .connect(near)
    .connect(reflections(context, 0.36, 0.007))
    .connect(master);
  damping
    .connect(far)
    .connect(reflections(context, 1.85, 0.029))
    .connect(master);
  return { input, near, far, damping };
}
