import { type Entity, f32, relation, required, trait, u16 } from 'koota';
import type { HomePose } from './bedroom.ts';
import type { Layout } from './layout.ts';
import type { Cell } from './maze.ts';
import type { Terrain } from './terrain.ts';

/** The generated rooms, their connections and the current interior beyond the office. */
export const FloorPlan = trait(required<Layout>());

/** Power briefly exceeds 1 before a swap. The office spill fades separately. */
export const DoorCycle = trait({ remaining: 4.25, power: 1, spill: 1, locked: false });

/** A local power cut. Times are in seconds on the simulation clock. */
export const Outage = trait({ circuit: 0, power: 1, next: 0, cooldown: 0 });

/**
 * The colour the tubes on the room circuit have turned, as the light they give for each unit
 * of their own brightness. At zero strength they keep their own colour. changed is when the
 * cut that last changed it began.
 */
export const Chroma = trait({ red: 1, green: 1, blue: 1, strength: 0, turn: 0, changed: -1 });

/** A loaded piece of the maze, by its place in the grid of chunks. */
export const Chunk = trait({ x: 0, z: 0 });

export const Passage = trait({
  room: 1,
  depth: 0,
  forgetting: 0,
  /** Which try at remembering the office this is, or -1 anywhere else. */
  attempt: -1,
});

/** Ground covered since waking up. A doorway crossed twice is still one place. */
export const Exploration = trait(() => ({
  seed: -1,
  seen: new Set<number>(),
  progress: 0,
  glimpses: 0,
  last: -Infinity,
  strength: 0,
}));

/** Seconds since crossing the blue threshold. Infinity before the crossing. */
export const Revelation = trait({ since: Infinity, glow: 0, returnedAt: -Infinity });
/** Owns every model and collider that leaves with the bedroom. */
export const Bedroom = trait(required<HomePose>());
export const BedroomDoor = trait();
export const DoorStop = trait();

/** Where somebody stood a frame ago, on the plan, for telling when they go through a door. */
export const Stepped = trait({ x: NaN, z: NaN });

/** Vertical motion about a suspended object's rest position. */
export const Drift = trait({ height: 0, amplitude: 0, phase: 0 });

export type ChunkPlan = {
  /** The chunk's cells, row by row from its -X -Z corner. */
  cells: Cell[];
  /** Four values per cell. RGB panel bounce followed by the contribution from open sky. */
  ambient: Float32Array;
  /** RGB bounce at reserve power, only where it reaches. */
  reserveBounce?: Float32Array;
  /** RGB bounce and a panel mask for each intermittent circuit reaching this chunk. */
  circuits?: Map<number, Float32Array>;
  /** The ground of its cells that are past the way out of the maze, if any are. */
  terrain?: Terrain | null;
};

/** What a chunk holds, for whoever draws it. */
export const ChunkCells = trait(required<ChunkPlan>());

/** The trolley carrying the only television in the maze. */
export const Television = trait();

/** A floor lamp with its light on. */
export const FloorLamp = trait();

/** A floor lamp that falls over when somebody walks in. See topple.ts for what these mean. */
export const Topple = trait({
  x: 0,
  z: 0,
  yaw: 0,
  heading: 0,
  way: 1,
  time: -1,
  angle: 0,
  speed: 0,
  spin: 0,
  spinSpeed: 0,
  landed: false,
});

/**
 * A heap of shopping carts, by the middle of its foot. `time` is the seconds since it gave way,
 * below zero while it stands.
 */
export const CartPile = trait({ x: 0, z: 0, time: -1 });

/** Ties a thing to the chunk it stands in, so it goes when the chunk does. */
export const InChunk = relation({ autoDestroy: 'orphan' });

/** The maze is kept loaded around this entity. */
export const IsChunkLoader = trait();

/**
 * A square that shines along its local -Y, such as a ceiling panel. halfSize is along
 * local X and Z.
 */
export const RectLight = trait({
  halfSize: f32([0.6, 0.6]),
  color: f32([1, 1, 1]),
  intensity: 1,
  switched: false,
  circuit: 0,
  reserve: 0,
});

/** A light on its way out. seed makes its stutter its own: see flickerAt. */
export const Flicker = trait({ seed: 0 });

/** Draws a model from the catalog at the entity's Transform. */
export const Model = trait({
  id: u16(0),
  /** An interior with baked lighting has no prop shadows on the neighbouring floor. */
  baked: false,
});
/** Static bodies belonging to a model, for sight lines that end on its surface. */
export const ModelColliders = trait(required<Entity[]>());
