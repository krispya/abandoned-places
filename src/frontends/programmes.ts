export const FILMS = ['bicycles', 'magic', 'cards'] as const;
export const PROGRAMME_SECONDS = 44;
export const FILM_FPS = 15;
type Film = (typeof FILMS)[number];
export type Programme = { film: Film; start: number };
export type Broadcast = { current: Programme; upcoming?: Programme };

/** The picture and sound tune into the same broadcast, even when the set is out of sight. */
export function createBroadcast(random = Math.random) {
  const bag: Film[] = [];
  let previous: Film | undefined;
  function draw(start: number): Programme {
    if (!bag.length) bag.push(...FILMS);
    const choices = bag.filter((film) => film !== previous);
    const film = choices[Math.floor(random() * choices.length)]!;
    bag.splice(bag.indexOf(film), 1);
    previous = film;
    return { film, start };
  }

  let current: Programme;
  let upcoming: Programme | undefined;
  return (now: number): Broadcast => {
    if (!current || now < current.start) {
      current = draw(Math.floor(now / PROGRAMME_SECONDS) * PROGRAMME_SECONDS);
      upcoming = undefined;
    }
    while (now >= current.start + PROGRAMME_SECONDS) {
      current = upcoming ?? draw(current.start + PROGRAMME_SECONDS);
      upcoming = undefined;
    }
    if (now >= current.start + PROGRAMME_SECONDS - 4)
      upcoming ??= draw(current.start + PROGRAMME_SECONDS);
    return { current, upcoming };
  };
}

/** Each receiver loads only within its own range. Release the old clip on a cut
 * and keep the incoming one, including any download already in flight. */
export function createReceiver<T>(load: (programme: Programme) => T, release: (track: T) => void) {
  const tracks = new Map<Programme, T>();
  function prepare(programme: Programme) {
    if (!tracks.has(programme)) tracks.set(programme, load(programme));
    return tracks.get(programme)!;
  }
  return {
    tune({ current, upcoming }: Broadcast) {
      for (const [programme, track] of tracks) {
        if (programme !== current && programme !== upcoming) {
          release(track);
          tracks.delete(programme);
        }
      }
      const active = prepare(current);
      if (upcoming) prepare(upcoming);
      return active;
    },
    clear() {
      for (const track of tracks.values()) release(track);
      tracks.clear();
    },
  };
}
