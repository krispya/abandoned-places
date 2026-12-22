import { f32, trait } from 'koota';
import type { Place } from './plan.ts';

/** How many directions from the lamp a count is kept for. */
export const SECTORS = 48;

/**
 * How far things have come at one dome. `dress` is how much of the apse has turned from bare
 * plaster into its own stone, and `fall` how much of the room in front of it has gone, in each
 * direction from the lamp, counted from the way it opens round towards its right. Both only go
 * where the shadows of the lamp's bars have been. `melt` is how much of the stars has run down
 * the sky, and `hour` how far it has come from the dark to full day. `turned` and `wake` are the
 * figure's, for whoever comes back to it.
 */
export type Progress = {
  place: Place;
  dress: Float32Array<ArrayBuffer>;
  fall: Float32Array<ArrayBuffer>;
  melt: number;
  hour: number;
  turned: number;
  wake: Float32Array<ArrayBuffer>;
};

/**
 * The dome the figure stands under now, if it stands under one, and all the others there have
 * been. `lamp` is where the lamp is in the dome's own space, `twist` how far its cage has turned
 * and `lit` how far it has come up. `dressed` and `gone` are the counts taken over every direction.
 */
export const Dome = trait({
  current: () => undefined as Progress | undefined,
  seen: () => new Map<string, Progress>(),
  lamp: f32([0, 0, 0]),
  twist: 0,
  lit: 1,
  dressed: 0,
  gone: 0,
});

/** Keeps the last room shut until its walls have gone. */
export const IsShut = trait();
