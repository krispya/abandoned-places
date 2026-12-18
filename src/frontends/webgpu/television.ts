import type { World } from 'koota';
import { IsActive, View } from '../../camera/traits.ts';
import { CELL, TV } from '../../level/maze.ts';
import { DoorCycle, FloorPlan, Television } from '../../level/traits.ts';
import { Transform } from '../../spatial/traits.ts';
import { AUDIBLE_RANGE, PROGRAMME_SECONDS, createTelevisionSound } from '../audio/television.ts';
import { Audio } from '../audio/traits.ts';

const FPS = 15;
const PHOSPHOR = [0.63, 0.95, 1.35];
const SIZE = { width: 320, height: 240 };

/** Sound travels farther than the picture. Keep the programme in sync on the approach.
 * The audio clock keeps running even when the picture is out of range. */
export function createTelevision(device: GPUDevice) {
  const texture = device.createTexture({
    size: SIZE,
    format: 'rgba8unorm-srgb',
    usage:
      GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT,
  });
  const uniforms = new Float32Array(12);
  let sound: ReturnType<typeof createTelevisionSound> | undefined;
  let video: HTMLVideoElement | undefined;
  let averages: Uint8Array | undefined;
  let last = -1;

  function tuneIn() {
    const element = document.createElement('video');
    element.muted = true;
    element.preload = 'auto';
    element.playsInline = true;
    element.loop = true;
    element.src = 'assets/television/kitchen.mp4';
    // One RGB triplet per frame, so the room can follow the picture without GPU readback.
    void fetch('assets/television/kitchen.bin')
      .then(async (response) => {
        if (response.ok) averages = new Uint8Array(await response.arrayBuffer());
      })
      .catch(() => {});
    return element;
  }

  let playing = false;
  function pause() {
    if (!playing) return;
    playing = false;
    video?.pause();
    last = -1;
  }

  function picture(time: number) {
    video ??= tuneIn();
    if (!playing) {
      playing = true;
      // If autoplay is unavailable, step the muted picture by seeking instead.
      void video.play().catch(() => {});
    }
    if (video.readyState < 1 || video.seeking) return;
    const drift = Math.abs(time - video.currentTime);
    // Seek before uploading the first frame after returning to the set.
    const behind = Math.min(drift, PROGRAMME_SECONDS - drift);
    if (behind > 0.15 && !video.paused) {
      video.currentTime = time;
      return;
    }
    if (video.readyState < 2) return;
    const frame = Math.floor(video.currentTime * FPS);
    if (last !== frame) {
      device.queue.copyExternalImageToTexture({ source: video }, { texture }, SIZE);
      last = frame;
      for (let i = 0; i < 3; i++) {
        const mean = averages?.[3 * frame + i] ?? 72;
        uniforms[8 + i] = (mean / 84) ** 1.55 * PHOSPHOR[i]!;
      }
    }
    if (video.paused && behind > 1 / FPS) video.currentTime = time;
  }

  function stop() {
    sound?.stop();
    pause();
    uniforms[3] = 0;
  }

  function visibility() {
    if (document.hidden) stop();
  }
  document.addEventListener('visibilitychange', visibility);

  function update(world: World) {
    if (document.hidden) return;
    const [x, , z] = world.queryFirst(View, IsActive)!.get(View)!.position;
    const plan = world.get(FloorPlan)!;
    // Keep the arrival in the office quiet and free of media requests.
    const here = plan.at(Math.floor(x / CELL), Math.floor(z / CELL)).room;
    if (here.kind === 'office' && !world.get(DoorCycle)!.locked) return stop();
    const position = world.queryFirst(Television, Transform)?.get(Transform)?.position;
    if (!position) return stop();
    const tx = position[0],
      tz = position[2] + TV.inset;
    const distance = Math.hypot(tx - x, tz - z);
    if (distance >= AUDIBLE_RANGE) return stop();

    const rig = world.get(Audio);
    if (rig?.context.state === 'running') {
      sound ??= createTelevisionSound(rig);
      sound.update(plan, { x, z }, { x: tx, z: tz });
    }
    if (distance > 18 && here.kind !== 'television') {
      uniforms[3] = 0;
      return pause();
    }
    const room = plan.at(Math.floor(tx / CELL), Math.floor(tz / CELL)).room;
    // Centre of the glass relative to the model's origin at the foot of its cabinet.
    uniforms.set([
      tx - 0.0018 * TV.scale,
      TV.shelf + 0.2588 * TV.scale,
      tz + 0.122 * TV.scale,
      TV.scale,
      room.x * CELL,
      room.z * CELL,
      (room.x + room.width) * CELL,
      (room.z + room.length) * CELL,
    ]);
    const clock =
      rig?.context.state === 'running' ? rig.context.currentTime : performance.now() / 1000;
    picture(clock % PROGRAMME_SECONDS);
  }

  return {
    texture,
    uniforms,
    update,
    destroy() {
      document.removeEventListener('visibilitychange', visibility);
      stop();
      if (video) {
        video.removeAttribute('src');
        video.load();
      }
      texture.destroy();
    },
  };
}
