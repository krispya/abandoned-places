import { FORMS } from '../../figure/traits.ts';
import type { FormFile, Vec3 } from './form-file.ts';
import type { FormReply } from './forms-worker.ts';
import type { Quality } from './quality.ts';

/**
 * A baked form: the distance to its surface in a fine grid that only reaches a little way from
 * it, and in a coarse grid that reaches everywhere. See scripts/figure-forms.mjs, which packs
 * them, and form-file.ts, which unpacks them.
 */
export type Form = {
  fine: GPUTexture;
  wide: GPUTexture;
  min: Vec3;
  max: Vec3;
  band: number;
  voxel: number;
};

function upload(device: GPUDevice, label: string, file: FormFile): Form {
  const { fineSize, wideSize, fine, wide, ...form } = file;
  const texture = (size: Vec3, format: GPUTextureFormat, data: Uint8Array | Uint16Array) => {
    const usage = GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST;
    const made = device.createTexture({ label, size, dimension: '3d', format, usage });
    device.queue.writeTexture(
      { texture: made },
      data,
      { bytesPerRow: size[0] * data.BYTES_PER_ELEMENT, rowsPerImage: size[1] },
      size
    );
    return made;
  };
  return {
    ...form,
    wide: texture(wideSize, 'r16float', wide),
    fine: texture(fineSize, 'r8unorm', fine),
  };
}

/** Has a worker fetch and unpack each form, and hands each to the GPU as it comes back. */
function loadEach(device: GPUDevice, urls: string[]) {
  const worker = new Worker(new URL('./forms-worker.ts', import.meta.url), { type: 'module' });
  return new Promise<Form[]>((resolve, reject) => {
    const forms = new Map<string, Form>();
    worker.onmessage = ({ data }: MessageEvent<FormReply>) => {
      if ('error' in data) return reject(new Error(data.error));
      forms.set(data.url, upload(device, data.url, data.form));
      if (forms.size === urls.length) resolve(urls.map((url) => forms.get(url)!));
    };
    worker.onerror = (event) => reject(new Error(`The forms worker stopped: ${event.message}`));
    for (const url of urls) worker.postMessage(url);
  }).finally(() => worker.terminate());
}

/** What the figure becomes, then the rose's petals on their own, then the woman's face close to. */
const NAMES = [...FORMS, 'petals', 'portrait'];
const loaded = new WeakMap<GPUDevice, Promise<Form[]>>();

/** The figure is drawn in two ways, and both read the same forms. They stay for as long as the device does. */
export function loadForms(device: GPUDevice, quality: Quality) {
  let forms = loaded.get(device);
  if (!forms) {
    const small = quality.name === 'mobile' ? 'small/' : '';
    // The worker's own address is not the page's.
    const folder = new URL(`${import.meta.env.BASE_URL}assets/figure/${small}`, document.baseURI);
    forms = loadEach(
      device,
      NAMES.map((name) => new URL(`${name}.form.gz`, folder).href)
    );
    // One that failed can be asked for again.
    forms.catch(() => loaded.delete(device));
    loaded.set(device, forms);
  }
  return forms;
}
