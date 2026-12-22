import { FORMS } from '../../figure/traits.ts';
import type { Quality } from './quality.ts';

const HEADER = 64;

type Vec3 = [number, number, number];
/**
 * A baked form: the distance to its surface in a fine grid that only reaches a little way from
 * it, and in a coarse grid that reaches everywhere. See scripts/figure-forms.mjs.
 */
export type Form = {
  fine: GPUTexture;
  wide: GPUTexture;
  min: Vec3;
  max: Vec3;
  band: number;
  voxel: number;
};

async function loadForm(device: GPUDevice, url: string): Promise<Form> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url}: ${response.status}`);
  let bytes = new Uint8Array(await response.arrayBuffer());
  // A server may already have unpacked it on the way. The first two bytes say which.
  if (bytes[0] === 0x1f && bytes[1] === 0x8b) {
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
    bytes = new Uint8Array(await new Response(stream).arrayBuffer());
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (new TextDecoder().decode(bytes.subarray(0, 4)) !== 'FORM')
    throw new Error(`${url} is not a form.`);
  const three = (at: number, read: (offset: number) => number): Vec3 => [
    read(at),
    read(at + 4),
    read(at + 8),
  ];
  const fineSize = three(8, (o) => view.getUint32(o, true));
  const wideSize = three(20, (o) => view.getUint32(o, true));
  const min = three(32, (o) => view.getFloat32(o, true));
  const max = three(44, (o) => view.getFloat32(o, true));
  const upload = (size: Vec3, format: GPUTextureFormat, at: number, texel: number) => {
    const usage = GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST;
    const texture = device.createTexture({ label: url, size, dimension: '3d', format, usage });
    device.queue.writeTexture(
      { texture },
      bytes.subarray(at, at + size[0] * size[1] * size[2] * texel),
      { bytesPerRow: size[0] * texel, rowsPerImage: size[1] },
      size
    );
    return texture;
  };
  const wideBytes = wideSize[0] * wideSize[1] * wideSize[2] * 2;
  return {
    wide: upload(wideSize, 'r16float', HEADER, 2),
    fine: upload(fineSize, 'r8unorm', HEADER + wideBytes, 1),
    min,
    max,
    band: view.getFloat32(56, true),
    voxel: (max[0] - min[0]) / fineSize[0],
  };
}

/** What the figure becomes, then the rose's petals on their own, then the woman's face close to. */
const NAMES = [...FORMS, 'petals', 'portrait'];
const loaded = new WeakMap<GPUDevice, Promise<Form[]>>();

/** The figure is drawn in two ways, and both read the same forms. They stay for as long as the device does. */
export function loadForms(device: GPUDevice, quality: Quality) {
  let forms = loaded.get(device);
  if (!forms) {
    const small = quality.name === 'mobile' ? 'small/' : '';
    forms = Promise.all(
      NAMES.map((name) =>
        loadForm(device, `${import.meta.env.BASE_URL}assets/figure/${small}${name}.form.gz`)
      )
    );
    // One that failed can be asked for again.
    forms.catch(() => loaded.delete(device));
    loaded.set(device, forms);
  }
  return forms;
}
