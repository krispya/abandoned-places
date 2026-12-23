// Keeps what has been fetched from one visit to the next. A file's address carries a mark
// that changes when the file does, so a copy kept under an address is that file for good,
// and nothing is ever asked of the server about it again. Where the browser offers no such
// store, as in a private window or off a plain http address, everything is simply fetched.

/** The store's name. Changing it leaves everything kept under the old one behind. */
const NAME = 'stream-1';

let opened: Promise<Cache | undefined> | undefined;

function open() {
  opened ??= (async () => {
    try {
      return await caches.open(NAME);
    } catch {
      return undefined;
    }
  })();
  return opened;
}

/** Whether an address names one version of a file and no other. */
const fixed = (url: string) => url.includes('?v=');

/** Told of the bytes of a fetch as they come down the line: 0 as it is answered, and `last` once at its end. */
export type Heard = (bytes: number, last?: boolean) => void;

/** Milliseconds without a byte of anything after which the line is taken for dead. */
const SILENCE = 10_000;
/** The same for one fetch while others still arrive. On a slow line it may only be waiting its turn. */
const LONGEST_SILENCE = 30_000;
/** When anything last came down the line, to the page or to a worker of its. */
let lastHeard = 0;
let lastTold = 0;
let others: BroadcastChannel | undefined;

/** Notes that the line is alive, and tells the page's workers, or a worker its page, now and then. */
function stir() {
  lastHeard = performance.now();
  if (lastHeard - lastTold < 1000) return;
  lastTold = lastHeard;
  others?.postMessage(0);
}

/**
 * Fetches a file whole. A phone that loses its signal is seldom told so: the connection stays
 * open and nothing comes. Such a fetch would hold its place for minutes, so one that has gone
 * silent fails here, and whoever asked can ask again.
 */
async function fetchLine(url: string, signal?: AbortSignal, heard?: Heard): Promise<Response> {
  signal?.throwIfAborted();
  if (!others) {
    others = new BroadcastChannel(NAME);
    others.onmessage = () => (lastHeard = performance.now());
  }
  const stop = new AbortController();
  const quit = () => stop.abort(signal!.reason);
  signal?.addEventListener('abort', quit);
  let timer: ReturnType<typeof setTimeout>;
  let mine = performance.now();
  const wait = (ms: number) => {
    const due = performance.now() + ms;
    timer = setTimeout(() => {
      const now = performance.now();
      // A page that was put aside wakes to timers long overdue. The line gets its time again.
      if (now - due > 2000) wait(SILENCE);
      else if (now - lastHeard < SILENCE && now - mine < LONGEST_SILENCE) wait(1000);
      else stop.abort(new Error(`${url}: the line went silent.`));
    }, ms);
  };
  const hear = (bytes: number) => {
    stir();
    mine = lastHeard;
    clearTimeout(timer);
    wait(SILENCE);
    heard?.(bytes);
  };
  wait(SILENCE);
  let answered = false;
  try {
    const response = await fetch(url, { signal: stop.signal });
    answered = true;
    hear(0);
    const parts: Uint8Array<ArrayBuffer>[] = [];
    const reader = response.body?.getReader();
    while (reader) {
      const { done, value } = await reader.read();
      if (done) break;
      parts.push(value);
      hear(value.byteLength);
    }
    const type = response.headers.get('content-type');
    return new Response(new Blob(parts), {
      status: response.status,
      headers: type ? { 'content-type': type } : {},
    });
  } finally {
    clearTimeout(timer!);
    signal?.removeEventListener('abort', quit);
    if (answered) heard?.(0, true);
  }
}

/**
 * Fetches a file, from the store if it is there, and keeps what the server sends. Works in
 * a worker as on the page. `heard` is told only of what comes down the line.
 */
export async function fetchKept(url: string, signal?: AbortSignal, heard?: Heard): Promise<Response> {
  const store = fixed(url) ? await open() : undefined;
  if (store) {
    const kept = await store.match(url).catch(() => undefined);
    if (kept) return kept;
  }
  const response = await fetchLine(url, signal, heard);
  // A development server answers for a missing file with the page itself.
  const page = response.headers.get('content-type')?.startsWith('text/html');
  // One too many for the room the browser gives is not kept, and only fetched again another time.
  if (store && response.ok && !page) void store.put(url, response.clone()).catch(() => {});
  return response;
}

/** Lets go of a kept file that turned out to be no good. */
export async function forget(url: string) {
  await (await open())?.delete(url).catch(() => false);
}

/**
 * The addresses of everything kept, in full. Whatever is not among `current` belongs to an
 * earlier version of the game and is let go.
 */
export async function kept(current: Set<string>): Promise<Set<string>> {
  const held = new Set<string>();
  const store = await open();
  if (!store) return held;
  try {
    for (const request of await store.keys()) {
      if (current.has(request.url)) held.add(request.url);
      else void store.delete(request).catch(() => false);
    }
  } catch {
    // A store that cannot be read is as good as an empty one.
  }
  return held;
}

/** Whether there is a store at all, so that what is fetched will be there next time. */
export const keeps = async () => !!(await open());
