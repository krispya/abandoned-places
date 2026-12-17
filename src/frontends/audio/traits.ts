import { trait } from 'koota';
import { createAudioRig } from './rig.ts';

/** The speakers. A world trait. Its context stays suspended until a gesture resumes it. */
export const Audio = trait(() => createAudioRig());
