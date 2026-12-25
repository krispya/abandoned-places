import { trait } from 'koota';
import type { Layout } from '../level/layout.ts';
import type { Probes } from '../physics/queries.ts';
import type { Focus } from './attention.ts';
import type { Daze } from './daze.ts';
import type { Turn } from './gaze.ts';
import type { Point } from './route.ts';

/** Milliseconds without a hand on the controls before the actor takes over. */
export const FIRST_IDLE_DELAY = 2_000;
export const IDLE_DELAY = 7_000;

export function beginWalk(probes: Probes, here: Point, plan: Layout, first: boolean, seed: number) {
  return {
    probes,
    plan,
    seed,
    path: [] as Point[],
    trail: [here],
    seen: [] as Point[],
    focus: undefined as Focus | undefined,
    lookTime: 0,
    nextLook: 0,
    nextGlance: 0,
    /** When to look back at the director's point of interest. */
    nextWatch: 0,
    nextRoute: 0,
    detourAfter: 0,
    warmup: first ? 0 : 1,
    /** Still making sense of the first room, straight after the fall. */
    daze: undefined as Daze | undefined,
    /** Where the feet are going, in Guidance units. Until settled it follows gradually. */
    step: { x: 0, z: 0 },
    /** From 0, dazed by the fall, to 1, at their usual pace. */
    settled: 1,
    turn: undefined as Turn | undefined,
    /** Where the sway of a dazed head has it, in radians. */
    sway: { yaw: 0, pitch: 0 },
    yawRate: 0,
    pitchRate: 0,
    pace: 1,
    sequence: 0,
    anteroom: plan.anteroom,
    progress: here,
    stalled: 0,
    /** Whether the way it is on leads through things it has to push aside. */
    shoving: false,
    /** Where it just pushed at something that would not budge. */
    jammed: undefined as Point | undefined,
    followingLight: false,
    passedHall: false,
    reachedDome: false,
    alarm: 0,
    flight: 0,
    recover: 0,
    /** How much they feel like running for its own sake, from 0 to 1. */
    urge: 0,
    /** Seconds left of doing so, and until they feel like it again. */
    dash: 0,
    rest: 6,
    /** From a walk, 0, to a run, 1. */
    run: 0,
    /** Out of breath, from 0 to 1. */
    winded: 0,
  };
}
export type Walk = ReturnType<typeof beginWalk>;

export const Idle = trait(() => ({
  // Sharing the maze should still give each visitor a different walk.
  seed: Math.floor(Math.random() * 4294967296),
  lastInput: -1,
  first: true,
  walk: undefined as Walk | undefined,
}));
