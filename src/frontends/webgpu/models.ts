import { MeshoptDecoder } from 'meshoptimizer/decoder';
import { MODELS, type ModelDescription } from '../../level/catalog.ts';
import { modelEntry, modelRungs, type ModelEntry, type Rung } from '../../stream/assets.ts';
import { fetchKept, forget, type Heard } from '../../stream/cache.ts';
import { VERTEX_FLOATS } from './gpu.ts';
import { leafHinges } from './leaf-hinges.ts';
import type { Material, MaterialFactory } from './materials.ts';
import { DETAIL_LEVELS, unpackMesh, type MeshLevel, type MeshPart } from './mesh-file.ts';

type Vec3 = [number, number, number];

export type ModelPart = {
  vertexBuffer: GPUBuffer;
  indexBuffer: GPUBuffer;
  indexFormat: GPUIndexFormat;
  /** Where each level of detail lies in the index buffer, finest first. */
  levels: MeshLevel[];
  material: Material;
  /** The shade or the bulb of a lamp, which stands in no way of its own light. */
  shines: boolean;
  /** Whether some of it is cut out by what is clear in its colour map, as leaves are. */
  cutout: boolean;
};

export type LoadedModel = {
  /** None until its geometry arrives, and replaced when more of it does. Read them at each draw. */
  parts: ModelPart[];
  min: Vec3;
  max: Vec3;
  /** For a lamp, the light that comes through its shade. */
  glow?: Vec3;
  /** The greatest error among its parts at each level of detail. */
  errors: number[];
  /** How much of its geometry is here: 0 for none, then up its rungs. */
  level: number;
  /** What whoever schedules the fetching knows it by, and its geometry, coarsest first. */
  id: string;
  rungs: Rung[];
  /** The images its parts are drawn with, to send for before the parts are here. */
  images: ModelEntry['images'];
  description: ModelDescription;
};

export type ModelLoader = ReturnType<typeof createModelLoader>;

/** The parts of a floor lamp that shine, by the names of their materials. */
const LAMP_PATTERNS: Record<string, 10 | 11 | undefined> = { shade: 10, bulb: 11 };

function createBuffers(device: GPUDevice, { vertices, indices }: MeshPart) {
  const vertexBuffer = device.createBuffer({
    size: vertices.byteLength,
    usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST,
  });
  device.queue.writeBuffer(vertexBuffer, 0, vertices);
  // WebGPU buffer sizes and uploads are aligned to four bytes.
  const small = vertices.length / VERTEX_FLOATS <= 65535;
  const indexFormat: GPUIndexFormat = small ? 'uint16' : 'uint32';
  const indexBuffer = device.createBuffer({
    size: small ? Math.ceil(indices.length / 2) * 4 : indices.length * 4,
    usage: GPUBufferUsage.INDEX,
    mappedAtCreation: true,
  });
  new (small ? Uint16Array : Uint32Array)(indexBuffer.getMappedRange()).set(indices);
  indexBuffer.unmap();
  return { vertexBuffer, indexBuffer, indexFormat };
}

/**
 * Models as the catalog describes them. Each exists from the start with its bounds and no
 * parts, and `set` brings in its geometry at a level. See scripts/pack-assets.mjs for the
 * files and src/stream/assets.ts for the list of them.
 */
export function createModelLoader(device: GPUDevice, createMaterial: MaterialFactory, base: string) {
  const busy = new Map<LoadedModel, Promise<void>>();
  let changed = (_model: LoadedModel) => {};

  async function fetchParts(url: string, signal?: AbortSignal, heard?: Heard) {
    const response = await fetchKept(url, signal, heard);
    if (!response.ok) throw new Error(`${url}: ${response.status}`);
    try {
      let bytes = new Uint8Array(await response.arrayBuffer());
      // A server may already have unzipped it on the way. The first two bytes say which.
      if (bytes[0] === 0x1f && bytes[1] === 0x8b) {
        const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
        bytes = new Uint8Array(await new Response(stream).arrayBuffer());
      }
      await MeshoptDecoder.ready;
      return unpackMesh(bytes, MeshoptDecoder, url);
    } catch (error) {
      // A kept copy that will not unpack is no use kept.
      await forget(url);
      throw error;
    }
  }

  function createPart(description: ModelDescription, mesh: MeshPart): ModelPart {
    const { material: made, vertices, indices, levels } = mesh;
    const { lamp } = description;
    const pattern =
      description === MODELS.bedroom
        ? made.name === 'Rain'
          ? 14
          : 13
        : description === MODELS.bedroomDoor
          ? 15
          : lamp && LAMP_PATTERNS[made.name ?? ''];
    const [r, g, b] = lamp && pattern === 10 ? lamp.shade : (description.tint ?? made.tint);
    const material = createMaterial({
      hinges:
        description === MODELS.tree && made.name === 'pachira_aquatica_01_leaves'
          ? leafHinges(vertices, indices.subarray(0, levels[0]!.count))
          : undefined,
      color: made.color ?? undefined,
      normal: made.normal ?? undefined,
      arm: made.arm ?? undefined,
      tint: [r, g, b],
      roughnessFactor: made.roughness,
      metallic: made.metallic,
      cutout: made.cutout,
      pattern,
    });
    return {
      ...createBuffers(device, mesh),
      levels,
      material,
      shines: !!pattern,
      cutout: made.cutout,
    };
  }

  async function change(model: LoadedModel, level: number, signal?: AbortSignal, heard?: Heard) {
    if (level === model.level || level < 1 || level > model.rungs.length) return;
    const meshes = await fetchParts(base + model.rungs[level - 1]!.url, signal, heard);
    if (signal?.aborted) throw new Error('Stopped.');
    const old = model.parts;
    model.parts = meshes.map((mesh) => createPart(model.description, mesh));
    model.errors = Array.from({ length: DETAIL_LEVELS }, (_, at) =>
      Math.max(0, ...model.parts.map((part) => part.levels[at]!.error))
    );
    model.level = level;
    changed(model);
    for (const part of old) {
      part.vertexBuffer.destroy();
      part.indexBuffer.destroy();
      part.material.release();
    }
  }

  return {
    /** Called once a model draws with other geometry than before. */
    set changed(next: (model: LoadedModel) => void) {
      changed = next;
    },
    /** A model as the catalog describes it, known by its place in the catalog. */
    create(description: ModelDescription, index: number): LoadedModel {
      const entry = modelEntry(description.url, description.nodes);
      if (!entry)
        throw new Error(`${description.url} is not in the manifest. Run scripts/pack-assets.mjs.`);
      return {
        parts: [],
        min: entry.min,
        max: entry.max,
        glow: description.lamp?.glow,
        errors: Array.from({ length: DETAIL_LEVELS }, () => 0),
        level: 0,
        id: `model:${index}`,
        rungs: modelRungs(entry),
        images: entry.images,
        description,
      };
    },
    /** Fetches a model's geometry at a level and draws with it from then on. */
    set(model: LoadedModel, level: number, signal?: AbortSignal, heard?: Heard) {
      const next = (busy.get(model) ?? Promise.resolve())
        .catch(() => {})
        .then(() => change(model, level, signal, heard));
      busy.set(model, next);
      return next;
    },
  };
}
