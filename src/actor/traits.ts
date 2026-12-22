import { trait } from 'koota';
import type { Layout } from '../level/layout.ts';
import type { Probes } from '../physics/queries.ts';
import type { Focus } from './attention.ts';
import type { Point } from './route.ts';

/** Milliseconds without a hand on the controls before the actor takes over. */
export const FIRST_IDLE_DELAY = 2_000;
export const IDLE_DELAY = 7_000;

export function beginWalk(probes: Probes, here: Point, plan: Layout, first: boolean) {
  return {
    probes,
    plan,
    path: [] as Point[],
    trail: [here],
    seen: [] as Point[],
    focus: undefined as Focus | undefined,
    lookTime: 0,
    nextLook: 0,
    nextGlance: 0,
    nextRoute: 0,
    warmup: first ? 0 : 1,
    yawRate: 0,
    pitchRate: 0,
    pace: 1,
    sequence: 0,
    anteroom: plan.anteroom,
    progress: here,
    stalled: 0,
    followingLight: false,
    passedHall: false,
    reachedDome: false,
    alarm: 0,
    flight: 0,
    recover: 0,
    run: 0,
  };
}
export type Walk = ReturnType<typeof beginWalk>;

export const Idle = trait(() => ({
  lastInput: -1,
  first: true,
  walk: undefined as Walk | undefined,
}));
