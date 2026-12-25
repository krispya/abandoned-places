import { Global, Not, R, Self, system } from 'koota';
import { getNumActiveBodies, rigidBody, updateWorld, type Quat, type Vec3 } from 'tumble.js';
import { Transform } from '../spatial/traits.ts';
import { Time } from '../time/traits.ts';
import { createDynamicBody, createStaticBox, createStaticMesh } from './context.ts';
import { BoxCollider, DynamicCollider, MeshCollider, Physics, RigidBody } from './traits.ts';

/** Gives every collider that has none yet a body in the physics world. */
export const createColliders = system((world) => {
  world
    .query(R(Transform, BoxCollider, Global(Physics)), Not(RigidBody), Self)
    .each((transform, collider, physics, entity) => {
      const id = createStaticBox(
        physics,
        transform.position.read(),
        transform.rotation.read(),
        collider.halfExtents.read()
      );
      entity.add(RigidBody({ id }));
    });
  world
    .query(R(MeshCollider, Global(Physics)), Not(RigidBody), Self)
    .each((mesh, physics, entity) => {
      entity.add(RigidBody({ id: createStaticMesh(physics, mesh.positions, mesh.indices) }));
    });
  world
    .query(R(Transform, DynamicCollider, Global(Physics)), Not(RigidBody), Self)
    .each((transform, collider, physics, entity) => {
      const id = createDynamicBody(
        physics,
        transform.position.read(),
        transform.rotation.read(),
        collider
      );
      entity.add(RigidBody({ id }));
    });
});

const position: Vec3 = [0, 0, 0];
const rotation: Quat = [0, 0, 0, 1];

/** Whatever touches a body wakes it. Stop stepping once everything has come to rest. */
export const updateDynamics = system((world) => {
  world.query(R(Global(Physics, Time))).each(({ world: physics }, { delta }) => {
    if (delta <= 0 || !getNumActiveBodies(physics)) return;
    const steps = Math.max(1, Math.round(delta * 120));
    for (let i = 0; i < steps; i++) updateWorld(physics, undefined, delta / steps);
    world.query(Transform, R(RigidBody), DynamicCollider).each((transform, body) => {
      rigidBody.getTransform(position, rotation, physics, body.id);
      transform.position.write(position);
      transform.rotation.write(rotation);
    });
  });
});
