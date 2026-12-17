import { Global, Not, R, type World } from 'koota';
import { Transform } from '../spatial/traits.ts';
import { createStaticBox, createStaticMesh } from './context.ts';
import { BoxCollider, MeshCollider, Physics, RigidBody } from './traits.ts';

/** Gives every collider that has none yet a body in the physics world. */
export function createColliders(world: World) {
  world
    .query(R(Transform, BoxCollider, Global(Physics)), Not(RigidBody))
    .each((transform, collider, physics, entity) => {
      const id = createStaticBox(
        physics,
        transform.position.read(),
        transform.rotation.read(),
        collider.halfExtents.read()
      );
      entity.add(RigidBody({ id }));
    });
  world.query(R(MeshCollider, Global(Physics)), Not(RigidBody)).each((mesh, physics, entity) => {
    entity.add(RigidBody({ id: createStaticMesh(physics, mesh.positions, mesh.indices) }));
  });
}
