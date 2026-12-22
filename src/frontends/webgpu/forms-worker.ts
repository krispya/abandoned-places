import { unpackForm, type FormFile } from './form-file.ts';

// The worker's half of forms.ts. It fetches a form, unzips it and turns it back into the two
// grids its textures hold, which is a tenth of a second or more of sums for a full-size one,
// and hands the page the finished grids.

export type FormReply = { url: string } & ({ form: FormFile } | { error: string });

type Scope = {
  onmessage: ((event: MessageEvent<string>) => void) | null;
  postMessage: (message: FormReply, transfer?: Transferable[]) => void;
};
const scope = self as unknown as Scope;

async function load(url: string) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url}: ${response.status}`);
  let bytes = new Uint8Array(await response.arrayBuffer());
  // A server may already have unzipped it on the way. The first two bytes say which.
  if (bytes[0] === 0x1f && bytes[1] === 0x8b) {
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
    bytes = new Uint8Array(await new Response(stream).arrayBuffer());
  }
  return unpackForm(bytes, url);
}

scope.onmessage = ({ data: url }) => {
  load(url).then(
    (form) => scope.postMessage({ url, form }, [form.fine.buffer, form.wide.buffer]),
    (error: unknown) => scope.postMessage({ url, error: String(error) })
  );
};
