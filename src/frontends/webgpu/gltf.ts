import { mat4, quat, vec3, type Mat4, type Vec3 } from 'math';
import { VERTEX_FLOATS } from './gpu.ts';

export type GltfMaterial = {
  name?: string;
  color: string | null;
  normal: string | null;
  /** Occlusion, roughness and metalness packed into red, green and blue. */
  arm: string | null;
  tint: [number, number, number, number];
  roughness: number;
  metallic: number;
  blend: boolean;
  /** Drawn only where its colour map is opaque, as leaves are. */
  cutout: boolean;
};

export type GltfPrimitive = {
  vertices: Float32Array;
  indices: Uint32Array;
  material: GltfMaterial;
};

export type Gltf = {
  primitives: GltfPrimitive[];
  min: Vec3;
  max: Vec3;
};

type Json = Record<string, any>;

const COMPONENTS: Record<string, number> = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 };

function readAccessor(
  json: Json,
  buffers: ArrayBuffer[],
  index: number
): { data: Float32Array | Uint32Array; size: number } {
  const accessor = json.accessors[index];
  const view = json.bufferViews[accessor.bufferView];
  const size = COMPONENTS[accessor.type as string]!;
  const offset = (view.byteOffset ?? 0) + (accessor.byteOffset ?? 0);
  const buffer = buffers[view.buffer]!;
  const bytes = { 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 }[
    accessor.componentType as number
  ]!;
  const stride = view.byteStride ?? size * bytes;
  const source = new DataView(buffer, offset);
  // Quantized positions may be signed. Normals and UVs use normalized
  // integers, while the same unsigned types used for indices must stay whole.
  const signed = accessor.componentType === 5120 || accessor.componentType === 5122;
  const float = accessor.componentType === 5126 || signed || accessor.normalized;
  const divisor = 2 ** (bytes * 8 - (signed ? 1 : 0)) - 1;
  const data = float
    ? new Float32Array(accessor.count * size)
    : new Uint32Array(accessor.count * size);
  for (let i = 0; i < accessor.count; i++) {
    for (let c = 0; c < size; c++) {
      const at = i * stride + c * bytes;
      let value: number;
      switch (accessor.componentType) {
        case 5126:
          value = source.getFloat32(at, true);
          break;
        case 5125:
          value = source.getUint32(at, true);
          break;
        case 5123:
          value = source.getUint16(at, true);
          break;
        case 5122:
          value = source.getInt16(at, true);
          break;
        case 5121:
          value = source.getUint8(at);
          break;
        case 5120:
          value = source.getInt8(at);
          break;
        default:
          throw new Error(`Unsupported component type ${accessor.componentType}`);
      }
      data[i * size + c] = accessor.normalized ? Math.max(-1, value / divisor) : value;
    }
  }
  return { data, size };
}

function nodeMatrix(node: Json): Mat4 {
  if (node.matrix) return node.matrix as Mat4;
  return mat4.fromRotationTranslationScale(
    mat4.create(),
    node.rotation ?? quat.create(),
    node.translation ?? [0, 0, 0],
    node.scale ?? [1, 1, 1]
  );
}

/** Loads a .gltf with separate buffers and images, and bakes the node transforms into the vertices. */
export async function loadGltf(url: string, nodes?: readonly string[]): Promise<Gltf> {
  const base = url.slice(0, url.lastIndexOf('/') + 1);
  const json: Json = await (await fetch(url)).json();
  const buffers: ArrayBuffer[] = await Promise.all(
    (json.buffers as Json[]).map(async (buffer) => (await fetch(base + buffer.uri)).arrayBuffer())
  );

  const imageOf = (reference: Json | undefined): string | null => {
    if (!reference) return null;
    const texture = json.textures[reference.index];
    return base + json.images[texture.source].uri;
  };

  const materials: GltfMaterial[] = (json.materials as Json[]).map((material) => {
    const pbr = material.pbrMetallicRoughness ?? {};
    return {
      name: material.name,
      color: imageOf(pbr.baseColorTexture),
      normal: imageOf(material.normalTexture),
      arm: imageOf(pbr.metallicRoughnessTexture),
      tint: pbr.baseColorFactor ?? [1, 1, 1, 1],
      roughness: pbr.roughnessFactor ?? 1,
      metallic: pbr.metallicFactor ?? 1,
      blend: material.alphaMode === 'BLEND',
      cutout: material.alphaMode === 'MASK',
    };
  });

  // One merged mesh per material
  const merged = new Map<number, { vertices: number[]; indices: number[] }>();
  const min: Vec3 = [Infinity, Infinity, Infinity];
  const max: Vec3 = [-Infinity, -Infinity, -Infinity];
  const position: Vec3 = [0, 0, 0];
  const normal: Vec3 = [0, 0, 0];

  // A plant pack lays variants out side by side. Remove the selected root's
  // placement once, preserving the relative positions of its trunk and canopy.
  let origin: Vec3 | undefined;
  const visit = (index: number, parent: Mat4, selected = !nodes) => {
    const node = json.nodes[index];
    const world = mat4.multiply(mat4.create(), parent, nodeMatrix(node));
    if (!selected && nodes?.includes(node.name)) {
      selected = true;
      origin ??= [world[12], world[13], world[14]];
      world[12] -= origin[0];
      world[13] -= origin[1];
      world[14] -= origin[2];
    }
    if (selected && node.mesh !== undefined) {
      const normalMatrix = mat4.transpose(
        mat4.create(),
        mat4.invert(mat4.create(), world) ?? mat4.create()
      );
      for (const primitive of json.meshes[node.mesh].primitives as Json[]) {
        const positions = readAccessor(json, buffers, primitive.attributes.POSITION).data;
        const normals =
          primitive.attributes.NORMAL !== undefined
            ? readAccessor(json, buffers, primitive.attributes.NORMAL).data
            : null;
        const uvs =
          primitive.attributes.TEXCOORD_0 !== undefined
            ? readAccessor(json, buffers, primitive.attributes.TEXCOORD_0).data
            : null;
        const count = positions.length / 3;
        let target = merged.get(primitive.material ?? 0);
        if (!target) {
          target = { vertices: [], indices: [] };
          merged.set(primitive.material ?? 0, target);
        }
        const first = target.vertices.length / VERTEX_FLOATS;
        for (let i = 0; i < count; i++) {
          vec3.set(position, positions[i * 3]!, positions[i * 3 + 1]!, positions[i * 3 + 2]!);
          vec3.transformMat4(position, position, world);
          vec3.min(min, min, position);
          vec3.max(max, max, position);
          if (normals) {
            vec3.set(normal, normals[i * 3]!, normals[i * 3 + 1]!, normals[i * 3 + 2]!);
            // w is 0 for a direction, so only the rotation and scale apply
            const [x, y, z] = normal;
            normal[0] = normalMatrix[0] * x + normalMatrix[4] * y + normalMatrix[8] * z;
            normal[1] = normalMatrix[1] * x + normalMatrix[5] * y + normalMatrix[9] * z;
            normal[2] = normalMatrix[2] * x + normalMatrix[6] * y + normalMatrix[10] * z;
            vec3.normalize(normal, normal);
          } else {
            vec3.set(normal, 0, 1, 0);
          }
          target.vertices.push(
            position[0],
            position[1],
            position[2],
            normal[0],
            normal[1],
            normal[2],
            uvs ? uvs[i * 2]! : 0,
            uvs ? uvs[i * 2 + 1]! : 0
          );
        }
        if (primitive.indices !== undefined) {
          for (const value of readAccessor(json, buffers, primitive.indices).data)
            target.indices.push(first + value);
        } else {
          for (let i = 0; i < count; i++) target.indices.push(first + i);
        }
      }
    }
    for (const child of node.children ?? []) visit(child, world, selected);
  };

  const scene = json.scenes[json.scene ?? 0];
  for (const root of scene.nodes as number[]) visit(root, mat4.create());
  if (nodes && !merged.size) throw new Error(`No selected meshes found in ${url}`);

  const primitives: GltfPrimitive[] = [];
  for (const [materialIndex, mesh] of merged) {
    primitives.push({
      vertices: new Float32Array(mesh.vertices),
      indices: new Uint32Array(mesh.indices),
      material: materials[materialIndex]!,
    });
  }
  return { primitives, min, max };
}
