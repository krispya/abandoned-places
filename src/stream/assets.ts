import { manifest } from './manifest.ts';

// What there is to fetch, and in how many sizes. scripts/pack-assets.mjs writes the list.
// Paths are relative to the folder the assets are served from.

type Vec3 = [number, number, number];

export type ImageEntry = {
  /** Changes when the image does, so a copy kept from an earlier visit is never a stale one. */
  v: string;
  /** Its mean colour as the bytes of the file, and as light. */
  mean: Vec3;
  average: Vec3;
  /** Pixels across and down the whole of it. */
  size: [number, number];
  /** The bytes of each copy's file, smallest first: 256 pixels, half size and whole. 0 for one there is not. */
  bytes: [number, number, number];
};

export type ModelEntry = {
  v: string;
  min: Vec3;
  max: Vec3;
  /** A coarse copy of its geometry, where the whole is big enough to be worth one. */
  low?: string;
  full: string;
  bytes: [number, number];
  /** The images its parts are drawn with, by what each is read as. */
  images: { color: string[]; normal: string[]; arm: string[] };
};

export type Manifest = {
  images: Record<string, ImageEntry>;
  models: Record<string, ModelEntry>;
};

/** One size of something: where it is and what it weighs. */
export type Rung = {
  url: string;
  bytes: number;
  /** Kept from an earlier fetch, so that having it again takes none of the line. */
  kept?: boolean;
};

const IMAGE_FOLDERS = ['tiny/', 'small/', ''];

export const imageEntry = (path: string): ImageEntry | undefined => manifest.images[path];

/** An image's copies, smallest first. One with no entry has only itself. */
export function imageRungs(path: string): Rung[] {
  const entry = manifest.images[path];
  if (!entry) return [{ url: path, bytes: 0 }];
  return IMAGE_FOLDERS.flatMap((folder, i) =>
    entry.bytes[i] ? [{ url: `${folder}${path}?v=${entry.v}`, bytes: entry.bytes[i] }] : []
  );
}

/** The catalog names a model by its file and, where the file holds several, the nodes that make it. */
export const modelKey = (url: string, nodes?: readonly string[]) =>
  nodes ? `${url}#${nodes.join(',')}` : url;

export const modelEntry = (url: string, nodes?: readonly string[]): ModelEntry | undefined =>
  manifest.models[modelKey(url, nodes)];

/** A model's geometry, coarse first where it has a coarse copy. */
export function modelRungs(entry: ModelEntry): Rung[] {
  const whole = { url: `${entry.full}?v=${entry.v}`, bytes: entry.bytes[1] };
  return entry.low ? [{ url: `${entry.low}?v=${entry.v}`, bytes: entry.bytes[0] }, whole] : [whole];
}

/** The address of every copy of everything, for telling what an earlier version left behind. */
export function everyRung(): string[] {
  const images = Object.keys(manifest.images).flatMap(imageRungs);
  const models = Object.values(manifest.models).flatMap(modelRungs);
  return [...images, ...models].map((rung) => rung.url);
}
