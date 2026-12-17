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
  /** One per light, made the first time the world is heard. */
  hums: Hum[] | null;
  /** Footfalls already played. */
  steps: number;
  wind: GainNode;
};

/** Everything here is synthesized: there are no sound files. The context starts suspended. */
export function createAudioRig(): AudioRig {
  const context = new AudioContext({ latencyHint: 'interactive' });
  const master = context.createGain();
  master.gain.value = 0;
  const lowpass = context.createBiquadFilter();
  lowpass.type = 'lowpass';
  lowpass.frequency.value = context.sampleRate / 2;
  lowpass.Q.value = -3;
  master.connect(lowpass).connect(context.destination);

  const noise = context.createBuffer(1, context.sampleRate * 2, context.sampleRate);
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
    hums: null,
    steps: 0,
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

/** A shoe on carpet: a dull scuff and the thud of weight under it. amount is how hard, around 1. */
export function playStep(rig: AudioRig, amount: number, left: boolean) {
  const { context } = rig;
  const now = context.currentTime;
  const out = context.createStereoPanner();
  out.pan.value = left ? -0.14 : 0.14;
  out.connect(rig.master);

  const scuff = context.createBufferSource();
  scuff.buffer = rig.noise;
  scuff.playbackRate.value = 0.8 + Math.random() * 0.4;
  const soft = context.createBiquadFilter();
  soft.type = 'lowpass';
  soft.frequency.value = 520 + Math.random() * 260;
  const scuffGain = context.createGain();
  scuffGain.gain.setValueAtTime(0, now);
  scuffGain.gain.linearRampToValueAtTime(0.55 * amount, now + 0.012);
  scuffGain.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
  scuff.connect(soft).connect(scuffGain).connect(out);
  scuff.start(now, Math.random(), 0.2);

  const thud = context.createOscillator();
  thud.frequency.setValueAtTime(82, now);
  thud.frequency.exponentialRampToValueAtTime(44, now + 0.09);
  const thudGain = context.createGain();
  thudGain.gain.setValueAtTime(0.4 * amount, now);
  thudGain.gain.exponentialRampToValueAtTime(0.001, now + 0.11);
  thud.connect(thudGain).connect(out);
  thud.start(now);
  thud.stop(now + 0.12);
}
