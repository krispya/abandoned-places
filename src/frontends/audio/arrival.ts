import type { AudioRig } from './rig.ts';

/** A short, dry scrape on the paper, or a heavier double impact on the carpet. */
export function playImpact(
  { context, master, room, noise }: AudioRig,
  surface: 'paper' | 'carpet',
  force = 1
) {
  const now = context.currentTime;
  function strike(delay: number, pitch: number, weight: number) {
    const at = now + delay;
    const body = context.createOscillator();
    body.frequency.setValueAtTime(pitch, at);
    body.frequency.exponentialRampToValueAtTime(44, at + 0.1);
    const pulse = context.createGain();
    pulse.gain.setValueAtTime(0, at);
    pulse.gain.linearRampToValueAtTime(force * weight, at + 0.005);
    pulse.gain.exponentialRampToValueAtTime(0.0001, at + 0.39);
    body.connect(pulse).connect(master);
    pulse.connect(room.input);
    body.start(at);
    body.stop(at + 0.4);
  }
  const scrape = surface === 'paper';
  if (scrape) strike(0, 212, 0.23);
  else {
    strike(0, 158, 0.36);
    strike(0.135, 113, 0.17);
  }

  const scuff = context.createBufferSource();
  scuff.buffer = noise;
  const cloth = context.createBiquadFilter();
  cloth.type = scrape ? 'bandpass' : 'lowpass';
  cloth.frequency.setValueAtTime(scrape ? 4200 : 2800, now);
  cloth.frequency.exponentialRampToValueAtTime(360, now + (scrape ? 0.24 : 0.38));
  const gain = context.createGain();
  gain.gain.setValueAtTime(0, now);
  gain.gain.linearRampToValueAtTime(force * (scrape ? 0.45 : 0.72), now + 0.007);
  gain.gain.exponentialRampToValueAtTime(force * 0.16, now + 0.09);
  if (!scrape) gain.gain.linearRampToValueAtTime(force * 0.4, now + 0.15);
  gain.gain.exponentialRampToValueAtTime(0.001, now + (scrape ? 0.32 : 0.55));
  scuff.connect(cloth).connect(gain).connect(master);
  gain.connect(room.input);
  scuff.start(now, scrape ? 2 : 1, 0.56);
}
