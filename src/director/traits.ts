import { trait, type TraitRecord } from 'koota';

/** What the scene calls for, from 0 to 1. Each actor decides how to play it. */
export const Direction = trait({ tension: 0, fear: 0, interest: 0.5, mystery: 0.3 });
export type Direction = TraitRecord<typeof Direction>;

/** The previous scene and any explicit direction still in effect. */
export const Director = trait(() => ({
  room: -1,
  arrived: 0,
  cue: {} as Partial<Direction>,
  until: 0,
}));
