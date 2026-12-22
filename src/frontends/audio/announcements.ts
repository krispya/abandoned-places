import type { AudioRig } from './rig.ts';

/** What is called out, in the order it comes. There is less of it each time. */
const LINES = ['arriving', 'pleasanton', 'unfinished'] as const;
/** Seconds after the place begins to forget, and then between one and the next. */
const FIRST = 11;
const [LEAST, MOST] = [55, 120];
const GAIN = 0.34;

export type Announcements = {
  next: number;
  said: number;
  /** The platform is always the same way, wherever you are. */
  heading: number;
  recordings: Partial<Record<(typeof LINES)[number], AudioBuffer | null>>;
};

export const createAnnouncements = (): Announcements => ({
  next: Infinity,
  said: 0,
  heading: 2.2,
  recordings: {},
});

async function fetchLine(rig: AudioRig, line: (typeof LINES)[number]) {
  const { recordings } = rig.announcements;
  if (line in recordings) return;
  recordings[line] = null;
  try {
    const response = await fetch(`assets/audio/${line}.mp3`, { priority: 'low' });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    recordings[line] = await rig.context.decodeAudioData(await response.arrayBuffer());
  } catch (error) {
    console.warn(`Could not load the announcement ${line}`, error);
  }
}

/** A station somewhere past the walls, that calls out a place and cannot keep hold of it. */
export function announce(
  rig: AudioRig,
  elapsed: number,
  forgets: boolean,
  ears: readonly [number, number, number]
) {
  const { announcements, context } = rig;
  if (!forgets) {
    announcements.next = Infinity;
    return;
  }
  const line = LINES[Math.min(announcements.said, LINES.length - 1)]!;
  void fetchLine(rig, line);
  if (announcements.next === Infinity) announcements.next = elapsed + FIRST;
  const recording = announcements.recordings[line];
  if (elapsed < announcements.next || !recording) return;
  announcements.said++;
  announcements.next = elapsed + recording.duration + LEAST + Math.random() * (MOST - LEAST);

  const source = context.createBufferSource();
  source.buffer = recording;
  // A shade slower each time it comes round.
  source.playbackRate.value = Math.max(0.86, 1 - 0.02 * announcements.said);
  const level = context.createGain();
  level.gain.value = GAIN;
  // Too far off to come any nearer, so only its direction is heard.
  const panner = context.createPanner();
  panner.panningModel = 'HRTF';
  panner.rolloffFactor = 0;
  panner.positionX.value = ears[0] + 80 * Math.sin(announcements.heading);
  panner.positionY.value = ears[1] + 6;
  panner.positionZ.value = ears[2] + 80 * Math.cos(announcements.heading);
  source.connect(level).connect(panner).connect(rig.master);
  source.start();
}
