import { required, trait } from 'koota';
import type { AudioRig } from './rig.ts';

/** The speakers, added on the first gesture that can start sound. */
export const Audio = trait(required<AudioRig>());
