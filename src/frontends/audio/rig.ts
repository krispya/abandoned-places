import type { Site } from '../../level/layout.ts';
import { createAnnouncements, type Announcements } from './announcements.ts';
import { createRoomSound } from './acoustics.ts';
import type { Carts } from './carts.ts';
import type { Footsteps } from './footsteps.ts';

export type Hum = {
  gain: GainNode;
  panner: PannerNode;
  failing: boolean;
  /** How bright the light was last frame, to hear it strike. */
  level: number;
};

export type AudioRig = {
  context: AudioContext;
  master: GainNode;
  lowpass: BiquadFilterNode;
  noise: AudioBuffer;
  room: ReturnType<typeof createRoomSound>;
  site?: Site;
  footsteps: Footsteps;
  announcements: Announcements;
  /** One per light, made the first time the world is heard. */
  hums: Hum[] | null;
  /** Footfalls already played. */
  steps?: number;
  /** The sound of shopping carts, once there are any near enough to load. */
  carts?: Carts;
  airGain: GainNode;
  rain?: Promise<AudioBuffer | null>;
  home?: { source?: AudioBufferSourceNode; taps?: GainNode };
  wind: GainNode;
  duct: BiquadFilterNode;
  draft: GainNode;
};

/** One set of voices and room responses for the lifetime of the audio context. */
export function createAudioRig(): AudioRig {
  // iOS can silence a running Web Audio graph in Silent Mode. Use media volume
  // on touch devices, and only request playback when the player engages.
  try {
    const { audioSession } = navigator as Navigator & { audioSession?: { type: string } };
    if (navigator.maxTouchPoints > 0 && audioSession) audioSession.type = 'playback';
  } catch {
    // Keep the browser's default session if it disallows changing the type.
  }

  const context = new AudioContext({ latencyHint: 'interactive' });
  const master = context.createGain();
  master.gain.value = 0;
  const lowpass = context.createBiquadFilter();
  lowpass.type = 'lowpass';
  lowpass.frequency.value = context.sampleRate / 2;
  lowpass.Q.value = -3;
  master.connect(lowpass).connect(context.destination);

  const room = createRoomSound(context, master);
  const noise = context.createBuffer(1, context.sampleRate * 9, context.sampleRate);
  const samples = noise.getChannelData(0);
  for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;

  // Room tone: air moving somewhere behind the walls
  const air = context.createBufferSource();
  air.buffer = noise;
  air.loop = true;
  const rumble = context.createBiquadFilter();
  rumble.type = 'lowpass';
  rumble.frequency.value = 140;
  const airGain = context.createGain();
  airGain.gain.value = 0.5;
  air.connect(rumble).connect(airGain).connect(master);
  air.start();

  // A little air leaks out of the ducts. Larger rooms carry a lower resonance.
  const duct = context.createBiquadFilter();
  duct.type = 'bandpass';
  duct.Q.value = 2.5;
  const draft = context.createGain();
  draft.gain.value = 0;
  air.connect(duct).connect(draft).connect(master);
  draft.connect(room.input);

  // A faint draught through a missing ceiling panel.
  const wind = context.createGain();
  wind.gain.value = 0;
  const gust = context.createBiquadFilter();
  gust.type = 'lowpass';
  gust.frequency.value = 630;
  air.connect(gust).connect(wind).connect(master);

  return {
    context,
    master,
    lowpass,
    noise,
    room,
    footsteps: { recordings: {}, previous: -1 },
    announcements: createAnnouncements(),
    airGain,
    duct,
    draft,
    hums: null,
    wind,
  };
}

/** The ballast of a fluorescent panel: mains hum, its harmonics and a thin buzz on top. */
export function createHum(rig: AudioRig, position: readonly number[], failing: boolean): Hum {
  const { context } = rig;
  const gain = context.createGain();
  gain.gain.value = 0;
  const panner = context.createPanner();
  panner.panningModel = 'HRTF';
  panner.distanceModel = 'inverse';
  panner.refDistance = 0.6;
  panner.rolloffFactor = 1.3;
  panner.positionX.value = position[0]!;
  panner.positionY.value = position[1]!;
  panner.positionZ.value = position[2]!;
  gain.connect(panner).connect(rig.master);
  panner.connect(rig.room.input);

  // No two ballasts are quite in tune
  const detune = (Math.random() - 0.5) * 14;
  for (const [harmonic, level] of [
    [1, 0.05],
    [2, 0.09],
    [3, 0.03],
    [4, 0.035],
  ] as const) {
    const oscillator = context.createOscillator();
    oscillator.frequency.value = 60 * harmonic;
    oscillator.detune.value = detune;
    const partial = context.createGain();
    partial.gain.value = level;
    oscillator.connect(partial).connect(gain);
    oscillator.start();
  }
  const buzz = context.createOscillator();
  buzz.type = 'sawtooth';
  buzz.frequency.value = 120;
  buzz.detune.value = detune;
  const band = context.createBiquadFilter();
  band.type = 'bandpass';
  band.frequency.value = 2600;
  band.Q.value = 1.2;
  const buzzGain = context.createGain();
  buzzGain.gain.value = 0.05;
  buzz.connect(band).connect(buzzGain).connect(gain);
  buzz.start();

  return { gain, panner, failing, level: 0 };
}

/** The tick of a tube striking. */
export function playStrike(rig: AudioRig, hum: Hum) {
  const { context } = rig;
  const now = context.currentTime;
  const source = context.createBufferSource();
  source.buffer = rig.noise;
  const high = context.createBiquadFilter();
  high.type = 'highpass';
  high.frequency.value = 2200;
  const envelope = context.createGain();
  envelope.gain.setValueAtTime(0.5, now);
  envelope.gain.exponentialRampToValueAtTime(0.001, now + 0.03);
  source.connect(high).connect(envelope).connect(hum.panner);
  source.start(now, Math.random(), 0.04);
}
