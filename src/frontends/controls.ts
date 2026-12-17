import type { World } from 'koota';
import { LookInput, MoveInput } from '../input/traits.ts';

const pressed = (keys: Set<string>, ...codes: string[]) =>
  codes.some((code) => keys.has(code)) ? 1 : 0;

/**
 * Mouse and keyboard, first-person style: a click on the target takes the pointer, and while it
 * is held the mouse turns the view and the keys walk. Writes the input traits and nothing else.
 * onEngage runs inside the click, for whatever needs a gesture to start.
 */
export function attachControls(world: World, target: HTMLElement, onEngage?: () => void) {
  const keys = new Set<string>();
  let locked = document.pointerLockElement === target;

  function writeMove() {
    world.set(MoveInput, {
      x: pressed(keys, 'KeyD', 'ArrowRight') - pressed(keys, 'KeyA', 'ArrowLeft'),
      y: pressed(keys, 'KeyW', 'ArrowUp') - pressed(keys, 'KeyS', 'ArrowDown'),
      sprint: pressed(keys, 'ShiftLeft', 'ShiftRight') === 1,
    });
  }
  function release() {
    keys.clear();
    writeMove();
  }

  async function engage() {
    onEngage?.();
    if (locked) return;
    try {
      // The raw mouse, without the system's acceleration, where the browser has it
      await target.requestPointerLock({ unadjustedMovement: true });
    } catch {
      await target.requestPointerLock();
    }
  }
  function changeLock() {
    locked = document.pointerLockElement === target;
    if (!locked) release();
  }
  function look({ movementX, movementY }: MouseEvent) {
    if (!locked) return;
    const input = world.get(LookInput)!;
    world.set(LookInput, { dx: input.dx + movementX, dy: input.dy + movementY });
  }
  function press(event: KeyboardEvent) {
    if (!locked) return;
    keys.add(event.code);
    writeMove();
    if (event.code.startsWith('Arrow') || event.code === 'Space') event.preventDefault();
  }
  function lift(event: KeyboardEvent) {
    keys.delete(event.code);
    writeMove();
  }

  const controller = new AbortController();
  const options = { signal: controller.signal };
  target.addEventListener('click', () => void engage().catch(() => {}), options);
  document.addEventListener('pointerlockchange', changeLock, options);
  document.addEventListener('mousemove', look, options);
  window.addEventListener('keydown', press, options);
  window.addEventListener('keyup', lift, options);
  window.addEventListener('blur', release, options);
  return (keepLock = false) => {
    controller.abort();
    if (!keepLock && document.pointerLockElement === target) document.exitPointerLock();
  };
}
