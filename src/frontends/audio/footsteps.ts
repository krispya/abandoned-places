import type { AudioRig } from './rig.ts';

// Each mono recording holds walking takes followed by heavier ones.
const TAKE_SECONDS = 0.3;
const WALK_TAKES = 6;
const RUN_TAKES = 4;
const STEP_GAIN = 0.56; // Lower the whole step by 5 dB, including its room reflections.

type Floor = 'carpet' | 'linoleum';
export type Footsteps = {
  recordings: Partial<Record<Floor, AudioBuffer | null>>;
  floor?: Floor;
  previous: number;
};

/** Fetch a surface once, on first contact. Use the synthesized step while it loads or if it fails. */
export async function selectFloor(rig: AudioRig, floor: Floor) {
  const { recordings } = rig.footsteps;
  rig.footsteps.floor = floor;
  if (floor in recordings) return;
  recordings[floor] = null;
  try {
    const response = await fetch(`assets/audio/${floor}.mp3`, { priority: 'low' });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    recordings[floor] = await rig.context.decodeAudioData(await response.arrayBuffer());
  } catch (error) {
    console.warn(`Could not load ${floor} footsteps`, error);
  }
}

/** Pick uniformly among the other takes, including when changing pace. */
export function chooseTake(running: boolean, previous: number, random: number) {
  const first = running ? WALK_TAKES : 0;
  const count = running ? RUN_TAKES : WALK_TAKES;
  const exclude = previous >= first && previous < first + count;
  const pick = first + Math.floor(random * (exclude ? count - 1 : count));
  return exclude && pick >= previous ? pick + 1 : pick;
}

/** Some decoders leave an extra MP3 frame at each end of these files. */
export function takeOffset(take: number, duration: number) {
  const padding = Math.max(0, duration - (WALK_TAKES + RUN_TAKES) * TAKE_SECONDS);
  return take * TAKE_SECONDS + padding / 2;
}

/** The recording gives the sole texture. Keep the synthesized scuff and weight underneath. */
export function playStep(rig: AudioRig, speed: number, left: boolean) {
  const { context, footsteps } = rig;
  const now = context.currentTime;
  const amount = STEP_GAIN * (0.35 + 0.5 * Math.min(speed, 1.8));
  const out = context.createStereoPanner();
  out.pan.value = left ? -0.14 : 0.14;
  out.connect(rig.master);
  out.connect(rig.room.input);

  const recording = footsteps.floor && footsteps.recordings[footsteps.floor];
  if (recording) {
    const running = speed > 1.3;
    const take = chooseTake(running, footsteps.previous, Math.random());
    footsteps.previous = take;
    const shoe = context.createBufferSource();
    shoe.buffer = recording;
    shoe.playbackRate.value = 0.96 + Math.random() * 0.08;
    // Soften the sharp sole slap while keeping the texture of each floor.
    const tone = context.createBiquadFilter();
    tone.type = 'highshelf';
    tone.frequency.value = 1600;
    tone.gain.value = -4;
    const level = context.createGain();
    level.gain.value = 0.46 * amount;
    shoe.connect(tone).connect(level).connect(out);
    shoe.start(now, takeOffset(take, recording.duration), TAKE_SECONDS);
  }

  const scuff = context.createBufferSource();
  scuff.buffer = rig.noise;
  scuff.playbackRate.value = 0.8 + Math.random() * 0.4;
  const soft = context.createBiquadFilter();
  soft.type = 'lowpass';
  soft.frequency.value = 520 + Math.random() * 260;
  const scuffGain = context.createGain();
  scuffGain.gain.setValueAtTime(0, now);
  scuffGain.gain.linearRampToValueAtTime((recording ? 0.19 : 0.55) * amount, now + 0.012);
  scuffGain.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
  scuff.connect(soft).connect(scuffGain).connect(out);
  scuff.start(now, Math.random() * (rig.noise.duration - 0.25), 0.2);

  const thud = context.createOscillator();
  thud.frequency.setValueAtTime(82, now);
  thud.frequency.exponentialRampToValueAtTime(44, now + 0.09);
  const thudGain = context.createGain();
  thudGain.gain.setValueAtTime((recording ? 0.21 : 0.4) * amount, now);
  thudGain.gain.exponentialRampToValueAtTime(0.001, now + 0.11);
  thud.connect(thudGain).connect(out);
  thud.start(now);
  thud.stop(now + 0.12);
}
