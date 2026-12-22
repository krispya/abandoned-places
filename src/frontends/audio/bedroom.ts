import { HINGE, REST, WINDOW } from '../../level/bedroom.ts';
import { selectFloor } from './footsteps.ts';
import type { AudioRig } from './rig.ts';

export async function loadRain(context: AudioContext) {
  try {
    const response = await fetch('assets/audio/rain.mp3', { priority: 'low' });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return await context.decodeAudioData(await response.arrayBuffer());
  } catch (error) {
    console.warn('Could not load rain on glass', error);
    return null;
  }
}

function sourceAt(rig: AudioRig, x: number, y: number, z: number) {
  const pan = rig.context.createPanner();
  pan.panningModel = 'HRTF';
  pan.positionX.value = x;
  pan.positionY.value = y;
  pan.positionZ.value = z;
  pan.refDistance = 1.6;
  pan.rolloffFactor = 0.42;
  pan.connect(rig.master);
  pan.connect(rig.room.input);
  return pan;
}

async function rainOnGlass(rig: AudioRig) {
  const visit = rig.home;
  const { context } = rig;
  const recording = await (rig.rain ??= loadRain(context));
  if (!visit || visit !== rig.home) return;
  const source = context.createBufferSource();
  visit.source = source;
  source.buffer = recording ?? rig.noise;
  source.loop = true;
  const taps = context.createGain();
  visit.taps = taps;
  taps.gain.value = 0;
  taps.gain.setTargetAtTime(recording ? 3.2 : 0.055, context.currentTime, 0.26);
  source.connect(taps).connect(sourceAt(rig, ...WINDOW));
  // A little of the rain reaches both ears by way of the rest of the room.
  const wash = context.createBiquadFilter();
  wash.frequency.value = 980;
  wash.Q.value = -3;
  const diffuse = context.createGain();
  diffuse.gain.value = 0.38;
  taps.connect(wash).connect(diffuse).connect(rig.master);
  source.start();
}

// A double click from the latch draws the ear just before the door moves.
function latch(rig: AudioRig) {
  const { context } = rig;
  const door = sourceAt(rig, HINGE[0], 0.93, HINGE[2] - 0.82);
  for (const [delay, hz, volume] of [
    [0, 1650, 0.28],
    [0.105, 530, 0.51],
  ] as const) {
    const start = context.currentTime + delay;
    const click = context.createBufferSource();
    click.buffer = rig.noise;
    const ring = context.createBiquadFilter();
    ring.type = 'bandpass';
    ring.frequency.value = hz;
    ring.Q.value = 4;
    const envelope = context.createGain();
    envelope.gain.setValueAtTime(volume, start);
    envelope.gain.exponentialRampToValueAtTime(0.001, start + 0.085);
    click.connect(ring).connect(envelope).connect(door);
    click.start(start, delay, 0.09);
  }
}

export function hearBedroom(rig: AudioRig, age: number, delta: number) {
  if (!rig.home) {
    rig.home = {};
    const now = rig.context.currentTime;
    for (const gain of [rig.airGain, rig.draft, rig.wind]) gain.gain.setTargetAtTime(0, now, 0.16);
    rig.room.near.gain.setTargetAtTime(0.18, now, 0.14);
    rig.room.far.gain.setTargetAtTime(0.12, now, 0.14);
    rig.room.damping.frequency.setTargetAtTime(3300, now, 0.14);
    void selectFloor(rig, 'carpet');
    void rainOnGlass(rig);
  }
  if (age >= REST - 0.15 && age - delta < REST - 0.15) latch(rig);
}

/** The rain dies out behind us as the fluorescent tubes take over. */
export function leaveBedroom(rig: AudioRig) {
  if (!rig.home) return;
  const { currentTime } = rig.context;
  rig.home.taps?.gain.setTargetAtTime(0, currentTime, 0.14);
  rig.home.source?.stop(currentTime + 0.85);
  rig.home = undefined;
  rig.site = undefined;
  rig.airGain.gain.setTargetAtTime(0.5, currentTime, 0.28);
}
