import { createActions } from 'koota';
import { removeBody, removeCharacter, type PhysicsContext } from './context.ts';
import { Character, Physics, RigidBody } from './traits.ts';

export const physicsActions = createActions((world) => ({
  /** Puts a physics world on the Koota world, and frees bodies and characters as their entities go. */
  connect: (physics: PhysicsContext) => {
    world.add(Physics(physics));
    const offBody = world.onRemove(RigidBody, (entity) =>
      removeBody(physics, entity.get(RigidBody)!.id)
    );
    const offCharacter = world.onRemove(Character, (entity) =>
      removeCharacter(physics, entity.get(Character)!)
    );
    return () => {
      offBody();
      offCharacter();
      world.remove(Physics);
    };
  },
}));
