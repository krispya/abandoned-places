import type { AudioRig } from './rig.ts';

/** The shoulder takes the first hit, followed by a softer second contact and a slide. */
export function playLanding({ context, master, room, noise }: AudioRig) {
  const now = context.currentTime;
  function strike(delay: number, pitch: number, weight: number) {
    const at = now + delay;
    const body = context.createOscillator();
    body.frequency.setValueAtTime(pitch, at);
    body.frequency.exponentialRampToValueAtTime(44, at + 0.1);
    const pulse = context.createGain();
    pulse.gain.setValueAtTime(0, at);
    pulse.gain.linearRampToValueAtTime(weight, at + 0.005);
    pulse.gain.exponentialRampToValueAtTime(0.0001, at + 0.39);
    body.connect(pulse).connect(master);
    pulse.connect(room.input);
    body.start(at);
    body.stop(at + 0.4);
  }
  strike(0, 158, 0.36);
  strike(0.135, 113, 0.17);

  const scuff = context.createBufferSource();
  scuff.buffer = noise;
  const cloth = context.createBiquadFilter();
  cloth.type = 'lowpass';
  cloth.frequency.setValueAtTime(2800, now);
  cloth.frequency.exponentialRampToValueAtTime(360, now + 0.38);
  const gain = context.createGain();
  gain.gain.setValueAtTime(0, now);
  gain.gain.linearRampToValueAtTime(0.72, now + 0.007);
  gain.gain.exponentialRampToValueAtTime(0.16, now + 0.09);
  gain.gain.linearRampToValueAtTime(0.4, now + 0.15);
  gain.gain.exponentialRampToValueAtTime(0.001, now + 0.55);
  scuff.connect(cloth).connect(gain).connect(master);
  gain.connect(room.input);
  scuff.start(now, 1, 0.56);
}
