import type { World } from 'koota';
import { IsActive, View } from '../../camera/traits.ts';
import { CELL, TV } from '../../level/maze.ts';
import { DoorCycle, FloorPlan, Television } from '../../level/traits.ts';
import { Transform } from '../../spatial/traits.ts';
import { AUDIBLE_RANGE, createTelevisionSound } from '../audio/television.ts';
import { Audio } from '../audio/traits.ts';
import {
  createBroadcast,
  createReceiver,
  FILM_FPS,
  type Broadcast,
  type Programme,
} from '../programmes.ts';

// The tube has a slight blue cast. The light it casts on the walls still
// follows the colours of the individual film frames.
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
  const broadcast = createBroadcast();
  const pictures = createReceiver(
    ({ film }: Programme) => {
      const video = document.createElement('video');
      video.muted = true;
      video.preload = 'auto';
      video.playsInline = true;
      video.src = `assets/television/${film}.mp4`;
      const track: { video: HTMLVideoElement; averages?: Uint8Array } = { video };
      // One RGB triplet per frame, so the room can follow the picture without GPU readback.
      void fetch(`assets/television/${film}.bin`)
        .then(async (response) => {
          if (response.ok) track.averages = new Uint8Array(await response.arrayBuffer());
        })
        .catch(() => {});
      return track;
    },
    ({ video }) => {
      video.pause();
      video.removeAttribute('src');
      video.load();
    }
  );

  let playing: HTMLVideoElement | undefined;
  let last = -1;
  function pause() {
    if (!playing) return;
    pictures.clear();
    playing = undefined;
  }

  function picture(show: Broadcast, now: number) {
    const { video, averages } = pictures.tune(show);
    const time = now - show.current.start;
    if (playing !== video) {
      playing = video;
      last = -1;
      // If autoplay is unavailable, step the muted picture by seeking instead.
      void video.play().catch(() => {});
    }
    if (video.readyState < 1 || video.seeking) return;
    const behind = Math.abs(time - video.currentTime);
    // Seek before uploading the first frame after returning to the set.
    if (behind > 0.15 && !video.paused) {
      video.currentTime = time;
      return;
    }
    if (video.readyState < 2) return;
    const frame = Math.floor(video.currentTime * FILM_FPS);
    if (last !== frame) {
      device.queue.copyExternalImageToTexture({ source: video }, { texture }, SIZE);
      last = frame;
      for (let i = 0; i < 3; i++) {
        const mean = averages?.[3 * frame + i] ?? 72;
        uniforms[8 + i] = (mean / 106) ** 1.55 * PHOSPHOR[i]!;
      }
    }
    if (video.paused && behind > 1 / FILM_FPS) video.currentTime = time;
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
    const now = rig?.context.state === 'running' ? rig.context.currentTime : performance.now() / 1000;
    const show = broadcast(now);
    if (rig?.context.state === 'running') {
      sound ??= createTelevisionSound(rig);
      sound.update(plan, { x, z }, { x: tx, z: tz }, show);
    }
    if (distance > (playing ? 20 : 18) && here.kind !== 'television') {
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
    picture(show, now);
  }

  return {
    texture,
    uniforms,
    update,
    destroy() {
      document.removeEventListener('visibilitychange', visibility);
      stop();
      texture.destroy();
    },
  };
}
