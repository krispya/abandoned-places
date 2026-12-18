import { f32, required, trait } from 'koota';
import type { CharacterBody, DynamicShape, PhysicsContext } from './context.ts';

/** The physics world. A world trait, added once the engine has loaded. */
export const Physics = trait(required<PhysicsContext>());

/** A box that blocks movement, centred on the entity's Transform. */
export const BoxCollider = trait({ halfExtents: f32([0.5, 0.5, 0.5]) });

/** Several boxes in a single moving object's local space. */
export const DynamicCollider = trait(required<DynamicShape>());

/** Triangles that block movement, in world space: uneven ground. Three numbers per point, three points per triangle. */
export const MeshCollider = trait(required<{ positions: Float32Array; indices: Uint32Array }>());

/** The body in the physics world that stands for this entity. Added and removed by this domain. */
export const RigidBody = trait({ id: 0 });

/** A character controller that walks an entity through the level. */
export const Character = trait(required<CharacterBody>());
