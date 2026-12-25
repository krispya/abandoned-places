import {
  addBroadphaseLayer,
  addObjectLayer,
  box,
  capsule,
  compound,
  createWorld,
  createWorldSettings,
  enableCollision,
  filter,
  init,
  kcc,
  MotionType,
  releaseShape,
  rigidBody,
  transformed,
  triangleMesh,
  type InitOptions,
  type KCC,
  type Quat,
  type Vec3,
} from 'tumble.js';

type TumbleWorld = ReturnType<typeof createWorld>;

/** The tumble world and what is needed to use it. Opaque outside this domain. */
export type PhysicsContext = {
  world: TumbleWorld;
  layers: { moving: number; fixed: number };
  gravity: Vec3;
  /** Hits everything, for the character's sweeps. */
  everything: ReturnType<typeof filter.create>;
  /** Passes over the bodies that can be pushed out of the way. */
  lasting: ReturnType<typeof filter.create>;
  characterSettings: ReturnType<typeof kcc.createDefaultUpdateSettings>;
};

/** A character controller. position is its feet, and is the only field other domains read. */
export type CharacterBody = KCC;

export type CharacterShape = { radius: number; height: number };

/**
 * Loads the engine and makes an empty physics world. A bundler passes the URL of the wasm it
 * serves. Node finds the file in the package by itself.
 */
export async function createPhysics(wasm?: InitOptions['wasm']): Promise<PhysicsContext> {
  await init({ wasm });

  const settings = createWorldSettings();
  const moving = addObjectLayer(settings, addBroadphaseLayer(settings));
  const fixed = addObjectLayer(settings, addBroadphaseLayer(settings));
  enableCollision(settings, moving, moving);
  enableCollision(settings, moving, fixed);
  const gravity: Vec3 = [0, -9.81, 0];
  settings.gravity = gravity;
  const world = createWorld(settings);

  // A person steps over a threshold, not onto a chair
  const characterSettings = kcc.createDefaultUpdateSettings();
  characterSettings.walkStairsStepUp = [0, 0.2, 0];
  characterSettings.stickToFloorStepDown = [0, -0.25, 0];

  const lasting = filter.create(world);
  filter.disableObjectLayer(lasting, world, moving);

  return {
    world,
    layers: { moving, fixed },
    gravity,
    everything: filter.create(world),
    lasting,
    characterSettings,
  };
}

/** A static box. Returns the id of its body. */
export function createStaticBox(
  physics: PhysicsContext,
  position: Vec3,
  rotation: Quat,
  halfExtents: Vec3
): number {
  const smallest = Math.min(halfExtents[0], halfExtents[1], halfExtents[2]);
  const shape = box.create({ halfExtents, convexRadius: Math.min(0.02, smallest * 0.5) });
  const body = rigidBody.create(physics.world, {
    shape,
    objectLayer: physics.layers.fixed,
    motionType: MotionType.STATIC,
    position,
    quaternion: rotation,
  });
  // The body holds the shape from here on
  releaseShape(shape);
  return body;
}

export type DynamicShape = {
  mass: number;
  boxes: { center: Vec3; halfExtents: Vec3 }[];
};

/** Keep the authored pose until something touches or wakes the object. */
export function createDynamicBody(
  physics: PhysicsContext,
  position: Vec3,
  quaternion: Quat,
  { mass, boxes }: DynamicShape
) {
  const children = boxes.map(({ center, halfExtents }) => ({
    position: center,
    shape: box.create({ halfExtents, convexRadius: Math.min(0.015, Math.min(...halfExtents) / 2) }),
  }));
  const shape = compound.create({ children });
  for (const child of children) releaseShape(child.shape);
  const body = rigidBody.create(physics.world, {
    shape,
    objectLayer: physics.layers.moving,
    motionType: MotionType.DYNAMIC,
    position,
    quaternion,
    mass,
    friction: 0.21,
    restitution: 0.035,
    linearDamping: 0.25,
    angularDamping: 0.29,
  });
  releaseShape(shape);
  rigidBody.sleep(physics.world, body);
  return body;
}

/** Leaves a body that kept its authored pose to gravity. */
export function wakeBody(physics: PhysicsContext, body: number) {
  rigidBody.wake(physics.world, body);
}

/** A static mesh of triangles, given in world space. Returns the id of its body. */
export function createStaticMesh(
  physics: PhysicsContext,
  positions: Float32Array,
  indices: Uint32Array
): number {
  const shape = triangleMesh.create({ positions, indices });
  const body = rigidBody.create(physics.world, {
    shape,
    objectLayer: physics.layers.fixed,
    motionType: MotionType.STATIC,
    position: [0, 0, 0],
    quaternion: [0, 0, 0, 1],
  });
  releaseShape(shape);
  return body;
}

export function removeBody(physics: PhysicsContext, body: number) {
  rigidBody.remove(physics.world, body);
}

/** A capsule that stands on its feet at position. */
export function createCharacter(
  physics: PhysicsContext,
  position: Vec3,
  shape: CharacterShape
): CharacterBody {
  const halfHeight = shape.height / 2 - shape.radius;
  const standingCapsule = capsule.create({ halfHeightOfCylinder: halfHeight, radius: shape.radius });
  const standing = transformed.create({ shape: standingCapsule, position: [0, shape.height / 2, 0] });
  const character = kcc.create(
    // A firm shove, enough to plough through a few loose shopping carts.
    { shape: standing, maxSlopeAngle: (45 * Math.PI) / 180, maxStrength: 400 },
    position,
    [0, 0, 0, 1]
  );
  kcc.add(physics.world, character);
  releaseShape(standingCapsule);
  releaseShape(standing);
  return character;
}

/** Puts a character somewhere else at once, with no sweep between. */
export function placeCharacter(physics: PhysicsContext, character: CharacterBody, position: Vec3) {
  kcc.setPosition(physics.world, character, position);
  kcc.refreshContacts(physics.world, character, physics.everything, undefined);
}

export function removeCharacter(physics: PhysicsContext, character: CharacterBody) {
  kcc.remove(physics.world, character);
  kcc.release(character);
}

/**
 * Moves a character for one frame. x and z are the speed it wants along the ground, and
 * fallSpeed is the vertical speed it had, which gravity adds to while it is in the air.
 * It slides along walls, climbs steps and sticks to the floor. Returns its new vertical speed.
 */
export function moveCharacter(
  physics: PhysicsContext,
  character: CharacterBody,
  x: number,
  z: number,
  fallSpeed: number,
  delta: number
): number {
  // Keep each sweep short enough to follow the edge of a tread at low FPS.
  const steps = Math.max(1, Math.round(delta * 120));
  const dt = delta / steps;
  for (let i = 0; i < steps; i++) {
    kcc.updateGroundVelocity(physics.world, character, undefined);
    const grounded = character.ground.state === kcc.GroundState.ON_GROUND;
    fallSpeed = grounded ? 0 : fallSpeed + physics.gravity[1] * dt;
    // Follow the uphill tangent. Projecting a horizontal velocity into a ramp
    // every frame otherwise bleeds speed faster on high-refresh displays.
    const n = character.ground.normal;
    const rise = grounded && n[1] > 0.7 ? Math.max(0, -(x * n[0] + z * n[2]) / n[1]) : 0;
    character.linearVelocity = [x, fallSpeed + rise, z];
    kcc.update(
      physics.world,
      character,
      dt,
      physics.gravity,
      physics.characterSettings,
      undefined,
      physics.everything
    );
  }
  return fallSpeed;
}
