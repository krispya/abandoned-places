import { CELL, type Layout } from '../../level/layout.ts';
import { ceiling } from '../../level/maze.ts';
import type { AudioRig } from './rig.ts';
import { createSoundPath, type Point } from './sound-path.ts';

const SPEED_OF_SOUND = 343;
export const PROGRAMME_SECONDS = 44;
// Within the always-streamed 3 chunks (57.6 m). Measure along the sound path.
export const AUDIBLE_RANGE = 56;

function falloff(metres: number) {
  // The last rooms fade gently. Along the corridor the early reflections
  // carry the voice farther than they would in free space.
  const fade = Math.min(1, Math.max(0, (AUDIBLE_RANGE - metres) / 16));
  return (fade * fade * (3 - 2 * fade)) / (1 + (metres / 4.3) ** 0.92);
}

type Path = ReturnType<ReturnType<typeof createSoundPath>>;

export function televisionLevels({ walls, direct, route }: Path) {
  // Deep in the acoustic shadow the consonants disappear. Keep enough
  // midrange in the returning sound to locate the opening on phone speakers.
  const diffraction = route
    ? Math.min(route.bends, Math.sqrt(Math.max(0, route.length - direct)))
    : 0;
  const gain = route ? falloff(route.length) / (1 + 0.16 * diffraction) : 0;
  const cutoff = 680 + 5320 / (1 + 8 * diffraction);
  // Transmission through plaster stays faint enough that the listener can
  // still pick out the longer path down the hall beside a shared wall.
  const leak = walls ? Math.min(falloff(direct) * 0.19 ** walls, 0.012 + gain * 0.24) : 0;
  return { gain, cutoff, leak };
}

function channel(rig: AudioRig, input: AudioNode, reflections: AudioNode) {
  const { context } = rig;
  const delay = context.createDelay(AUDIBLE_RANGE / SPEED_OF_SOUND);
  const filter = context.createBiquadFilter();
  filter.type = 'lowpass';
  filter.Q.value = -3;
  const level = context.createGain();
  level.gain.value = 0;
  const pan = context.createPanner();
  pan.panningModel = 'HRTF';
  pan.positionY.value = 1.1;
  pan.rolloffFactor = 0; // Apply distance loss along the path, not to its last bend.
  input.connect(delay).connect(filter).connect(level).connect(pan);
  pan.connect(rig.master);
  pan.connect(reflections);
  let active = false;
  return (p: Point, metres: number, gain: number, cutoff: number) => {
    const now = context.currentTime;
    level.gain.setTargetAtTime(gain, now, 0.075);
    if (gain) {
      // Start at the right bearing and delay. Ramping from the origin would
      // sweep the pitch and pan across the listener as the sound first arrives.
      const set = (param: AudioParam, value: number, smoothing: number) => {
        if (active) param.setTargetAtTime(value, now, smoothing);
        else param.setValueAtTime(value, now);
      };
      set(delay.delayTime, metres / SPEED_OF_SOUND, 0.12);
      set(filter.frequency, cutoff, 0.06);
      set(pan.positionX, p.x, 0.045);
      set(pan.positionZ, p.z, 0.045);
    }
    active = gain > 0;
  };
}

/** One mono loudspeaker. The two paths share its small enclosure and slightly driven amplifier. */
export function createTelevisionSound(rig: AudioRig) {
  const { context } = rig;
  const speaker = context.createBiquadFilter();
  speaker.type = 'highpass';
  speaker.frequency.value = 180;
  speaker.Q.value = 1.5;
  const amp = context.createWaveShaper();
  amp.curve = Float32Array.from({ length: 513 }, (_, i) => 0.78 * Math.tanh(2.1 * (i / 256 - 1)));
  speaker.connect(amp);

  // The strongest discrete return is from the far end of the hall. Feed it
  // into the same changing room responses as footsteps and the direct sound.
  const send = context.createGain();
  send.connect(rig.room.input);
  const dull = context.createBiquadFilter();
  dull.frequency.value = 2300;
  send.connect(dull);
  // Crossfade fixed delays across a threshold. Sweeping a single delay
  // between room sizes makes the voice pitch up or down like a moving tape.
  function reflection() {
    const delay = context.createDelay(0.4);
    const level = context.createGain();
    level.gain.value = 0;
    dull.connect(delay).connect(level).connect(rig.master);
    level.connect(rig.room.input);
    return { delay, gain: level.gain };
  }
  let echo = reflection(),
    previous = reflection();
  let lastSpan = 0;
  const open = channel(rig, amp, send);
  const leak = channel(rig, amp, send);

  let buffer: AudioBuffer | undefined;
  let source: AudioBufferSourceNode | undefined;
  let next = 0;
  let trace: ReturnType<typeof createSoundPath> | undefined;
  let floor: Layout | undefined;
  let interior: Layout['anteroom'] | undefined;
  let loading = false;

  function load() {
    loading = true;
    void fetch('assets/television/kitchen.mp3', { priority: 'low' })
      .then(async (response) => {
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        buffer = await context.decodeAudioData(await response.arrayBuffer());
      })
      .catch((error: unknown) => console.warn('Could not tune in the television', error));
  }

  function update(plan: Layout, ear: Point, set: Point) {
    const now = context.currentTime;
    if (now < next) return;
    next = now + 0.06;
    if (!trace || plan !== floor || plan.anteroom !== interior) {
      trace = createSoundPath(plan, set, AUDIBLE_RANGE);
      floor = plan;
      interior = plan.anteroom;
    }
    const path = trace(ear);
    const { walls, direct, route } = path;
    const levels = televisionLevels(path);
    if (!buffer) {
      if (!loading && levels.gain + levels.leak > 0.001) load();
      return;
    }
    if (!source && levels.gain + levels.leak <= 0.001) return;
    if (!source) {
      source = context.createBufferSource();
      source.buffer = buffer;
      source.loop = true;
      source.loopEnd = PROGRAMME_SECONDS;
      source.connect(speaker);
      source.start(now, now % PROGRAMME_SECONDS);
    }
    if (route) open(route.arrival, route.length, levels.gain, levels.cutoff);
    else open(set, direct, 0, 0);
    leak(set, direct, levels.leak, 560 / Math.max(1, walls));

    const x = Math.floor(ear.x / CELL),
      z = Math.floor(ear.z / CELL);
    const site = plan.at(x, z);
    const { width, length } = site.room;
    const span = Math.max(width, length) * CELL;
    const height = ceiling(site, x, z, plan) + (site.descent?.depth ?? 0);
    const hall = Math.min(width, length) <= 2;
    const size = Math.min(1, (span + height) / 23);
    if (span !== lastSpan) {
      lastSpan = span;
      [previous, echo] = [echo, previous];
      previous.gain.setTargetAtTime(0, now, 0.095);
      echo.delay.delayTime.value = (2 * span) / SPEED_OF_SOUND;
    }
    echo.gain.setTargetAtTime((hall ? 0.21 : 0.12) * size, now, 0.095);
    send.gain.setTargetAtTime(0.65 + size * 0.6 + (walls ? 0.55 : 0), now, 0.1);
  }

  return {
    update,
    stop() {
      if (!source) return;
      source.stop();
      source.disconnect();
      const silent = { x: 0, z: 0 };
      open(silent, 0, 0, 0);
      leak(silent, 0, 0, 0);
      source = undefined;
      next = 0;
    },
  };
}
