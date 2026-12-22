import type { World } from 'koota';
import { Activity, LookInput, MoveInput } from '../input/traits.ts';
import { attachTouch } from './touch.ts';

const pressed = (keys: Set<string>, ...codes: string[]) =>
  codes.some((code) => keys.has(code)) ? 1 : 0;

/**
 * Mouse and keyboard, first-person style: a click on the target takes the pointer, and while it
 * is held the mouse turns the view and the keys walk. Fingers walk and turn without a pointer to
 * take. Writes the input traits and nothing else. onEngage runs inside the click or tap, for
 * whatever needs a gesture to start.
 */
export function attachControls(world: World, target: HTMLElement, onEngage?: () => void) {
  const keys = new Set<string>();
  const pointers = new Set<number>();
  let locked = document.pointerLockElement === target;

  function activity() {
    world.set(Activity, { changed: true, held: !!(keys.size || pointers.size) });
  }
  function down({ pointerId }: PointerEvent) {
    pointers.add(pointerId);
    activity();
  }
  function up({ pointerId }: PointerEvent) {
    if (pointers.delete(pointerId)) activity();
  }
  function writeMove() {
    activity();
    world.set(MoveInput, {
      x: pressed(keys, 'KeyD', 'ArrowRight') - pressed(keys, 'KeyA', 'ArrowLeft'),
      y: pressed(keys, 'KeyW', 'ArrowUp') - pressed(keys, 'KeyS', 'ArrowDown'),
      sprint: pressed(keys, 'ShiftLeft', 'ShiftRight') === 1,
    });
  }
  function release() {
    if (!keys.size && !pointers.size) return;
    keys.clear();
    pointers.clear();
    writeMove();
  }

  async function engage(event: PointerEvent) {
    // A tap can generate a click after the touch handler has already started the audio.
    if (event.pointerType === 'touch') return;
    activity();
    onEngage?.();
    // A phone has no pointer to lock.
    if (locked || !('requestPointerLock' in target)) return;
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
    activity();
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
    if (keys.delete(event.code)) writeMove();
  }

  const controller = new AbortController();
  const options = { signal: controller.signal };
  target.addEventListener('pointerdown', down, options);
  target.addEventListener('lostpointercapture', up, options);
  window.addEventListener('pointerup', up, options);
  window.addEventListener('pointercancel', up, options);
  target.addEventListener('click', (event) => void engage(event).catch(() => {}), options);
  document.addEventListener('pointerlockchange', changeLock, options);
  document.addEventListener('mousemove', look, options);
  window.addEventListener('keydown', press, options);
  window.addEventListener('keyup', lift, options);
  window.addEventListener('blur', release, options);
  document.addEventListener('visibilitychange', release, options);
  attachTouch(world, target, controller.signal, onEngage);
  return (keepLock = false) => {
    controller.abort();
    release();
    if (!keepLock && document.pointerLockElement === target) document.exitPointerLock();
  };
}
