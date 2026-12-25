import { R, type Entity, type World } from 'koota';
import { IsActive, View } from '../../camera/traits.ts';
import { Model } from '../../level/traits.ts';
import { WorldMatrix } from '../../spatial/traits.ts';
import { DETAIL_LEVELS } from './mesh-file.ts';
import type { LoadedModel } from './models.ts';
import type { RendererContext } from './renderer.ts';

// The scene shader fades to black at 40 m. Include models whose centres
// sit beyond that fade but whose canopy or shadow can still be seen.
export const MODEL_RANGE = 45;
const PIXEL_ERROR = 1.25;

export function createModelBatches(models: LoadedModel[]) {
  const bounds = models.map(({ min, max }) => ({
    x: (min[0] + max[0]) / 2,
    y: (min[1] + max[1]) / 2,
    z: (min[2] + max[2]) / 2,
    hx: (max[0] - min[0]) / 2,
    hy: (max[1] - min[1]) / 2,
    hz: (max[2] - min[2]) / 2,
    radius: Math.hypot(max[0] - min[0], max[1] - min[1], max[2] - min[2]) / 2,
  }));
  // Visit the most detailed plants first to let their depth hide more distant ones.
  const batches = Array.from({ length: DETAIL_LEVELS }, (_, level) =>
    models.map((model, id) => ({
      model,
      id,
      level,
      rows: [] as number[],
    }))
  ).flat();
  let previous = new Map<Entity, number>();
  let current = new Map<Entity, number>();

  return (renderer: RendererContext, world: World, pass: GPURenderPassEncoder) => {
    const view = world.queryFirst(View, IsActive)!.get(View)!;
    const { viewProjection: vp, position: camera } = view;
    const { visible } = renderer.visibility;
    const vertical = Math.hypot(vp[1]!, vp[5]!, vp[9]!);
    const focalPixels = (vertical * renderer.targets!.renderHeight) / 2;

    const tables = world.query(R(WorldMatrix, Model)).tables();
    for (let t = 0; t < tables.length; t++) {
      const [matrix, model, table] = tables[t]!;
      const m = matrix.value;
      for (let row = 0; row < table.count; row++) {
        const at = row * 16;
        const x = m[at + 12]!,
          y = m[at + 13]!,
          z = m[at + 14]!;
        const dx = x - camera[0],
          dz = z - camera[2];
        if (dx * dx + dz * dz > MODEL_RANGE * MODEL_RANGE) continue;
        const id = model.id[row]!;
        const b = bounds[id];
        // One whose geometry has yet to arrive is not there to draw.
        if (!b || !models[id]!.parts.length) continue;
        // The greatest error among its parts keeps the bark and leaves of a tree on the same level.
        const { errors } = models[id]!;
        // Plain shapes are stretched along their own axes. Everything else is one scale.
        const scale = Math.sqrt(
          Math.max(
            m[at]! ** 2 + m[at + 1]! ** 2 + m[at + 2]! ** 2,
            m[at + 4]! ** 2 + m[at + 5]! ** 2 + m[at + 6]! ** 2,
            m[at + 8]! ** 2 + m[at + 9]! ** 2 + m[at + 10]! ** 2
          )
        );
        if (!model.baked[row] && !renderer.settings.debug) renderer.contacts?.add(id, m, at, visible);
        const cx = x + m[at]! * b.x + m[at + 4]! * b.y + m[at + 8]! * b.z;
        const cy = y + m[at + 1]! * b.x + m[at + 5]! * b.y + m[at + 9]! * b.z;
        const cz = z + m[at + 2]! * b.x + m[at + 6]! * b.y + m[at + 10]! * b.z;
        // Project the rotated local half-axes onto each world axis. Testing the
        // whole box keeps leaves peeking around a corner or over a wall.
        const hx =
          Math.abs(m[at]!) * b.hx + Math.abs(m[at + 4]!) * b.hy + Math.abs(m[at + 8]!) * b.hz;
        const hy =
          Math.abs(m[at + 1]!) * b.hx + Math.abs(m[at + 5]!) * b.hy + Math.abs(m[at + 9]!) * b.hz;
        const hz =
          Math.abs(m[at + 2]!) * b.hx + Math.abs(m[at + 6]!) * b.hy + Math.abs(m[at + 10]!) * b.hz;
        if (!visible(cx, cy, cz, hx, hy, hz)) continue;
        const radius = b.radius * scale;
        const distance = Math.hypot(cx - camera[0], cy - camera[1], cz - camera[2]) - radius;
        if (distance >= 40) continue;
        // A small dead band prevents a breathing camera from alternating meshes
        // when a leaf is right at the threshold between two levels.
        const entity = table.entities[row]!;
        const last = previous.get(entity);
        const allowed = PIXEL_ERROR * distance;
        let level = 0;
        while (level + 1 < DETAIL_LEVELS) {
          const bias = last === undefined ? 1 : last > level ? 1.08 : 0.92;
          if (errors[level + 1]! * scale * focalPixels > allowed * bias) break;
          level++;
        }
        current.set(entity, level);
        batches[level * models.length + id]!.rows.push(t, row);
      }
    }

    // Stage a contiguous range for each draw. Use entity handles for motion
    // history so that switching meshes or reordering batches never swaps trails.
    let count = 0;
    for (const { id, model, level, rows } of batches) {
      if (!rows.length) continue;
      const { dynamic, wire } = renderer.pipelines;
      // The debug views are drawn by the shader that lights each pixel.
      pass.setPipeline(model.description.wire && !renderer.settings.debug ? wire : dynamic);
      const first = count + 1;
      for (let i = 0; i < rows.length; i += 2) {
        const [matrix, , table] = tables[rows[i]!]!;
        const row = rows[i + 1]!;
        const at = row * 16;
        renderer.motion.stage(++count, table.entities[row]!, id, matrix.value.subarray(at, at + 16));
      }
      for (const part of model.parts) {
        const range = part.levels[level]!;
        pass.setBindGroup(1, part.material.bindGroup);
        pass.setVertexBuffer(0, part.vertexBuffer);
        pass.setIndexBuffer(part.indexBuffer, part.indexFormat);
        pass.drawIndexed(range.count, rows.length / 2, range.first, 0, first);
      }
      rows.length = 0;
    }
    previous.clear();
    [previous, current] = [current, previous];
    return count;
  };
}
