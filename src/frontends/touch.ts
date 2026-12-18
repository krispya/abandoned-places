import type { World } from 'koota';
import { LookInput, MoveInput } from '../input/traits.ts';

// Thumb travel in CSS pixels from where it first touched the screen.
const STICK_RADIUS = 56;
const DEAD_ZONE = 7;
const TRAVEL = STICK_RADIUS - DEAD_ZONE;
const MAX_TURN_RATE = Math.PI * 0.6;
const SPRINT_RADIUS = 26;
// Reveal the runner 8px beyond the rim and start the hold at 20px.
const SPRINT_OFFSET = STICK_RADIUS + SPRINT_RADIUS + 20;
const SPRINT_REVEAL_RADIUS = SPRINT_RADIUS + 12;
const SPRINT_HOLD_MS = 140;
// A 250px swipe turns about 90 degrees in portrait.
const TOUCH_LOOK_GAIN = 3;

function axis(distance: number) {
  if (Math.abs(distance) <= DEAD_ZONE) return 0;
  return distance - Math.sign(distance) * DEAD_ZONE;
}

/** The stick steers until a second thumb takes the camera. */
export function getStickInput(dx: number, dy: number, mode: 'steer' | 'strafe', sprint = false) {
  const x = axis(dx);
  const y = axis(-dy);
  const speed = Math.min(1, axis(Math.hypot(dx, dy)) / TRAVEL);
  if (mode === 'steer') {
    // Ease into turns and leave a narrow band across the middle to turn in place.
    const turn = Math.max(-1, Math.min(1, x / TRAVEL));
    const forward = Math.sign(y) * Math.min(speed, (4 * Math.abs(y)) / TRAVEL);
    return { x: 0, y: sprint ? 1 : forward, turnRate: turn * Math.abs(turn) * MAX_TURN_RATE };
  }
  const length = Math.hypot(x, y) || 1;
  return { x: (x / length) * speed, y: sprint ? 1 : (y / length) * speed, turnRate: 0 };
}

/** Keep the runner above the rim, swinging it inwards when a thumb lands near the top. */
export function getSprintTarget(x: number, y: number, width: number) {
  const up = Math.min(SPRINT_OFFSET, y - SPRINT_RADIUS);
  const inward = Math.sqrt(SPRINT_OFFSET ** 2 - up ** 2);
  const side = Math.max(inward, SPRINT_RADIUS - Math.min(x, width - x));
  const dx = x < width / 2 ? side : -side;
  return {
    dx,
    dy: -up,
    proximity(horizontal: number, vertical: number) {
      const distance = Math.hypot(horizontal - dx, vertical + up);
      if (distance <= SPRINT_RADIUS) return 'inside';
      return distance <= SPRINT_REVEAL_RADIUS ? 'near' : 'far';
    },
  };
}

/** A swipe through the runner should keep walking. A short hold locks the whole gesture. */
export function createSprintLock(onLock: () => void) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let locked = false;

  function cancelHold() {
    if (timer === undefined) return;
    clearTimeout(timer);
    timer = undefined;
  }

  return {
    update(overRunner: boolean) {
      if (locked) return true;
      if (!overRunner) {
        cancelHold();
      } else if (timer === undefined) {
        timer = setTimeout(() => {
          timer = undefined;
          locked = true;
          onLock();
        }, SPRINT_HOLD_MS);
      }
      return false;
    },
    reset() {
      cancelHold();
      locked = false;
    },
  };
}

/** Keep the stick under the first thumb while the other thumb comes and goes. */
export function attachTouch(
  world: World,
  target: HTMLElement,
  signal: AbortSignal,
  onEngage?: () => void
) {
  const pad = document.createElement('div');
  pad.style.width = `${2 * STICK_RADIUS}px`;
  pad.setAttribute('aria-hidden', 'true');
  const thumb = document.createElement('span');
  const runner = document.createElement('div');
  runner.className = 'touch-sprint';
  runner.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor"
    stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round">
    <circle cx="16.5" cy="4" r="2.2" fill="currentColor" stroke="none"/>
    <path d="m6 10 3-3 5 1-4 6 5 2 1 5 M14 8l2.5 4H21 M10 14l-3 5H2.5"/>
  </svg>`;
  pad.append(thumb, runner);
  const lock = createSprintLock(() => {
    pad.classList.add('running');
    world.set(MoveInput, { y: 1, sprint: true });
  });
  let origin:
    | {
        id: number;
        x: number;
        y: number;
        dx: number;
        dy: number;
        runner: ReturnType<typeof getSprintTarget>;
      }
    | undefined;
  let look: { id: number; x: number; y: number } | undefined;

  // Reinterpret the held stick immediately, even if that thumb hasn't moved.
  function applyStick() {
    if (!origin) return;
    const { dx, dy } = origin;
    const proximity = origin.runner.proximity(dx, dy);
    pad.classList.toggle('near-sprint', proximity !== 'far');
    const aiming = proximity === 'inside';
    const sprint = lock.update(aiming);
    // A slightly off-centre hold on the runner should still go straight.
    const { x, y, turnRate } = aiming
      ? { x: 0, y: 1, turnRate: 0 }
      : getStickInput(dx, dy, look ? 'strafe' : 'steer', sprint);
    world.set(MoveInput, { x, y, sprint });
    world.set(LookInput, { turnRate });
  }

  function land(event: PointerEvent) {
    if (event.pointerType !== 'touch') return;
    event.preventDefault();
    const { pointerId: id, clientX: x, clientY: y } = event;
    if (origin) {
      if (!look) {
        look = { id, x, y };
        applyStick();
      }
      return;
    }
    origin = { id, x, y, dx: 0, dy: 0, runner: getSprintTarget(x, y, window.innerWidth) };
    pad.className = 'touch-pad';
    pad.style.translate = `${origin.x}px ${origin.y}px`;
    runner.style.translate = `${origin.runner.dx}px ${origin.runner.dy}px`;
    thumb.style.transform = '';
    target.after(pad);
  }

  function drag(event: PointerEvent) {
    if (look?.id === event.pointerId) {
      const input = world.get(LookInput)!;
      world.set(LookInput, {
        dx: input.dx + (event.clientX - look.x) * TOUCH_LOOK_GAIN,
        dy: input.dy + (event.clientY - look.y) * TOUCH_LOOK_GAIN,
      });
      look.x = event.clientX;
      look.y = event.clientY;
      return;
    }
    if (origin?.id !== event.pointerId) return;
    origin.dx = event.clientX - origin.x;
    origin.dy = event.clientY - origin.y;
    applyStick();
    const { dx, dy } = origin;
    const scale = STICK_RADIUS / Math.max(STICK_RADIUS, Math.hypot(dx, dy));
    thumb.style.transform = `translate(${dx * scale}px, ${dy * scale}px)`;
  }

  function stopMoving() {
    if (!origin) return;
    origin = undefined;
    lock.reset();
    pad.remove();
    world.set(MoveInput, { x: 0, y: 0, sprint: false });
    world.set(LookInput, { turnRate: 0 });
  }

  function reset() {
    stopMoving();
    if (look) world.set(LookInput, { dx: 0, dy: 0 });
    look = undefined;
  }

  function lift(event: PointerEvent) {
    if (origin?.id === event.pointerId) stopMoving();
    else if (look?.id === event.pointerId) {
      look = undefined;
      applyStick();
    } else return;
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
