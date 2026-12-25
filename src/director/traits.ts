import { trait, type TraitRecord } from 'koota';

/** Somewhere in the maze, in metres. */
export type Place = { x: number; y: number; z: number };

/** What the scene calls for, from 0 to 1. Each actor decides how to play it. */
export const Direction = trait(() => ({
  tension: 0,
  fear: 0,
  interest: 0.5,
  mystery: 0.3,
  /** The point of interest, if there is one. `interest` says how much to watch it. */
  point: undefined as Place | undefined,
}));
export type Direction = TraitRecord<typeof Direction>;

/** The previous scene and any explicit direction still in effect. */
export const Director = trait(() => ({
  room: -1,
  arrived: 0,
  cue: {} as Partial<Direction>,
  until: 0,
}));
