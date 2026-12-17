/**
 * A spinner and a percentage, shown over the canvas until the first frame is ready.
 * The percentage counts pieces of work out of `expected`, a guess made before the models
 * have named their images. It is only ever allowed to rise.
 */
export function showLoading(parent: HTMLElement, expected: number) {
  const element = document.createElement('div');
  element.className = 'loading';
  element.setAttribute('role', 'progressbar');
  const label = document.createElement('span');
  element.append(document.createElement('i'), label);
  parent.append(element);
  let total = 0;
  let finished = 0;
  let shown = 0;

  function update() {
    shown = Math.max(shown, Math.floor((100 * finished) / Math.max(total, expected)));
    label.textContent = `${shown}%`;
    element.setAttribute('aria-valuenow', String(shown));
  }
  update();

  return {
    /** Counts a piece of work towards the percentage. */
    track: <T>(work: Promise<T>): Promise<T> => {
      total++;
      const count = () => {
        finished++;
        update();
      };
      work.then(count, count);
      return work;
    },
    remove: () => element.remove(),
  };
}
