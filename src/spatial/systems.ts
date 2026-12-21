import { R, system } from 'koota';
import { mat4, view, type Mat4, type MutableArrayLike, type Quat, type Vec3 } from 'math/view';
import { Transform, WorldMatrix } from './traits.ts';

// Views into the columns, moved from row to row
const _matrix = view<Mat4>([]);
const _position = view<Vec3>([]);
const _rotation = view<Quat>([]);
const _scale = view<Vec3>([]);

/** Composes every WorldMatrix from its Transform, in place in the columns. */
export const updateWorldMatrices = system((world) => {
  for (const [matrix, transform, { count }] of world.query(WorldMatrix, R(Transform)).tables()) {
    _matrix.array = matrix.value;
    // The math only reads these
    _position.array = transform.position as MutableArrayLike<number>;
    _rotation.array = transform.rotation as MutableArrayLike<number>;
    _scale.array = transform.scale as MutableArrayLike<number>;
    for (let row = 0; row < count; row++) {
      _matrix.offset = row * 16;
      _position.offset = row * 3;
      _rotation.offset = row * 4;
      _scale.offset = row * 3;
      mat4.fromRotationTranslationScale(_matrix, _rotation, _position, _scale);
    }
  }
});
