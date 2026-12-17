import type { World } from 'koota';
import { LookInput, MoveInput } from '../input/traits.ts';

// Thumb travel in CSS pixels from where it first touched the screen.
const STICK_RADIUS = 56;
const DEAD_ZONE = 7;
const SPRINT_REACH = STICK_RADIUS * 1.6;
const MAX_TURN_RATE = Math.PI * 0.6;

function axis(distance: number) {
  if (Math.abs(distance) <= DEAD_ZONE) return 0;
  const amount = (Math.abs(distance) - DEAD_ZONE) / (STICK_RADIUS - DEAD_ZONE);
  return Math.sign(distance) * Math.min(1, amount);
}

/** Independent axes let a thumb steer without losing walking speed or accidentally sprinting. */
export function getStickInput(dx: number, dy: number) {
  const turn = axis(dx);
  return {
    forward: axis(-dy),
    // Ease into turns so small corrections are possible in a narrow portrait view.
    turnRate: turn * Math.abs(turn) * MAX_TURN_RATE,
    sprint: -dy > SPRINT_REACH,
  };
}

/** One floating stick, anchored wherever the first thumb lands. */
export function attachTouch(
  world: World,
  target: HTMLElement,
  signal: AbortSignal,
  onEngage?: () => void
) {
  const pad = document.createElement('div');
  pad.style.width = `${2 * STICK_RADIUS}px`;
  const thumb = document.createElement('span');
  pad.append(thumb);
  let origin: { id: number; x: number; y: number } | undefined;

  function land(event: PointerEvent) {
    if (event.pointerType !== 'touch') return;
    event.preventDefault();
    if (origin) return;
    origin = { id: event.pointerId, x: event.clientX, y: event.clientY };
    pad.className = 'touch-pad';
    pad.style.translate = `${origin.x}px ${origin.y}px`;
    thumb.style.transform = '';
    target.after(pad);
  }

  function drag(event: PointerEvent) {
    if (origin?.id !== event.pointerId) return;
    const dx = event.clientX - origin.x;
    const dy = event.clientY - origin.y;
    const { forward, turnRate, sprint } = getStickInput(dx, dy);
    world.set(MoveInput, { x: 0, y: forward, sprint });
    world.set(LookInput, { turnRate });

    const scale = STICK_RADIUS / Math.max(STICK_RADIUS, Math.hypot(dx, dy));
    thumb.style.transform = `translate(${dx * scale}px, ${dy * scale}px)`;
    pad.classList.toggle('running', sprint);
  }

  function reset() {
    if (!origin) return;
    origin = undefined;
    pad.remove();
    world.set(MoveInput, { x: 0, y: 0, sprint: false });
    world.set(LookInput, { turnRate: 0 });
  }
  function lift(event: PointerEvent) {
    if (origin?.id !== event.pointerId) return;
    reset();
    // Browsers accept the end of a touch as a gesture for starting audio.
    if (event.type === 'pointerup') onEngage?.();
  }

  const options = { signal };
  target.addEventListener('pointerdown', land, options);
  target.addEventListener('lostpointercapture', lift, options);
  window.addEventListener('pointermove', drag, options);
  window.addEventListener('pointerup', lift, options);
  window.addEventListener('pointercancel', lift, options);
  window.addEventListener('blur', reset, options);
  document.addEventListener('visibilitychange', reset, options);
  signal.addEventListener('abort', reset);
}
