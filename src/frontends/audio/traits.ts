import { required, trait } from 'koota';
import type { AudioRig } from './rig.ts';

/** The speakers. A world trait. Its context stays suspended until a gesture resumes it. */
export const Audio = trait(required<AudioRig>());
