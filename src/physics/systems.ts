import { Global, Not, R, Self, system } from 'koota';
import { getNumActiveBodies, rigidBody, updateWorld, type Quat, type Vec3 } from 'tumble.js';
import { Transform } from '../spatial/traits.ts';
import { Time } from '../time/traits.ts';
import { createDynamicBody, createStaticBox, createStaticMesh } from './context.ts';
import { BoxCollider, DynamicCollider, MeshCollider, Motion, Physics, RigidBody } from './traits.ts';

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
      entity.add(RigidBody({ id }), Motion);
    });
});

const position: Vec3 = [0, 0, 0];
const rotation: Quat = [0, 0, 0, 1];
const velocity: Vec3 = [0, 0, 0];
const turning: Vec3 = [0, 0, 0];

/** Whatever touches a body wakes it. Stop stepping once everything has come to rest. */
export const updateDynamics = system((world) => {
  world.query(R(Global(Physics, Time))).each(({ world: physics, gravity }, { delta }) => {
    if (delta <= 0 || !getNumActiveBodies(physics)) return;
    const steps = Math.max(1, Math.round(delta * 120));
    for (let i = 0; i < steps; i++) updateWorld(physics, undefined, delta / steps);
    const [gx, gy, gz] = gravity;
    const weight = Math.hypot(gx, gy, gz) * delta;
    world.query(Transform, Motion, R(RigidBody)).each((transform, motion, body) => {
      rigidBody.getTransform(position, rotation, physics, body.id);
      transform.position.write(position);
      transform.rotation.write(rotation);
      rigidBody.getLinearVelocity(velocity, physics, body.id);
      rigidBody.getAngularVelocity(turning, physics, body.id);
      // Whatever gravity did not do to it, something it touched did.
      const { velocity: before } = motion;
      const push = Math.hypot(
        velocity[0] - before.$0 - gx * delta,
        velocity[1] - before.$1 - gy * delta,
        velocity[2] - before.$2 - gz * delta
      );
      motion.knock = Math.max(0, push - weight);
      motion.support = Math.min(1, push / weight);
      motion.spin = Math.hypot(...turning);
      motion.velocity.write(velocity);
    });
  });
});
