import { mat4, vec3, type Vec3 } from 'math';
import { LAMP_CHAIN } from '../../../dome/plan.ts';
import { BARS } from '../../../dome/cage.ts';
import { arc, type MeshBuilder, type Profile } from './geometry.ts';

const PI = Math.PI;
type Metals = { bronze: number; brass: number; glass: number };

/** Sweep a round wire up one side of a cage rib. The ends meet in the sockets on the rims. */
function bow(mesh: MeshBuilder, spread: number) {
  const path = (t: number): Vec3 => {
    const arch = Math.sin(PI * t);
    return [spread * arch ** 2, 0.302 * t - 0.151, 0.14 + 0.045 * arch];
  };
  function ring(t: number) {
    const centre = path(t);
    const up = vec3.normalize(
      vec3.create(),
      vec3.subtract(vec3.create(), path(t + 0.001), path(t - 0.001))
    );
    const side = vec3.normalize(vec3.create(), vec3.cross(vec3.create(), up, [0, 0, 1]));
    const face = vec3.cross(vec3.create(), side, up);
    const radius = 0.011 + 0.006 * Math.cos(t * PI) ** 6;
    return Array.from({ length: 8 }, (_, i) => {
      const a = (i * PI) / 4;
      const n = vec3.scale(vec3.create(), side, Math.cos(a));
      vec3.scaleAndAdd(n, n, face, Math.sin(a));
      const p = vec3.scaleAndAdd(vec3.create(), centre, n, radius);
      return { p, n };
    });
  }
  let previous = ring(0);
  for (let j = 1; j <= 20; j++) {
    const next = ring(j / 20);
    for (let i = 0; i < previous.length; i++) {
      const k = (i + 1) % previous.length;
      const a = previous[i]!,
        b = previous[k]!,
        c = next[k]!,
        d = next[i]!;
      mesh.patch([a.p, b.p, c.p, d.p], [a.n, b.n, c.n, d.n]);
    }
    previous = next;
  }
}

/** A vertical eye and oval links in alternating planes. Far above the lantern the links merge into a line. */
function hang(mesh: MeshBuilder) {
  function loop(y: number, turn: number, ring: Profile, stretch: number, segments: number) {
    const m = mat4.fromTranslation(mat4.create(), [0, y, 0]);
    mat4.rotateY(m, m, turn);
    mat4.rotateX(m, m, PI / 2);
    mesh.withTransform(m, () => {
      mesh.lathe(ring, { segments, radial: (angle, _, r) => r + stretch * Math.sin(angle) ** 2 });
    });
  }
  loop(0.4, 0, arc(0.038, 0, 0.009, -PI, PI, 9), 0.006, 24);
  const ring = arc(0.022, 0, 0.007, -PI, PI, 6);
  for (let i = 0; i < 36; i++) loop(0.467 + i * 0.056, ((i + 1) * PI) / 2, ring, 0.013, 12);
  mesh.lathe(
    [
      [0.009, 2.425],
      [0.009, LAMP_CHAIN],
      [0.009, 46],
    ],
    { segments: 8 }
  );
}

/** The middle of the glass is the swinging light. The chain points up the local y axis. */
export function addLantern(mesh: MeshBuilder, material: Metals) {
  const fluted = (angle: number, _: number, radius: number) =>
    radius * (1 + 0.046 * Math.cos(12 * angle));
  const bead = (r: number, y: number, size: number) => {
    mesh.setMaterial(material.brass);
    mesh.lathe(arc(r, y, size, -PI, PI, 8), { segments: 40 });
  };

  // A blown globe held between a pair of rolled lips.
  mesh.setMaterial(material.glass);
  mesh.lathe(
    [
      [0.103, -0.16],
      [0.13, -0.134],
      [0.15, -0.099],
      [0.16, -0.053],
      [0.163, -0.005],
      [0.16, 0.046],
      [0.149, 0.096],
      [0.13, 0.15],
    ],
    { segments: 56 }
  );

  // The oil reservoir, with a drop under its fluted bowl.
  mesh.setMaterial(material.bronze);
  mesh.lathe(
    [
      [0, -0.334],
      [0.021, -0.311],
      [0.028, -0.294],
      [0.024, -0.278],
      [0.013, -0.265],
      [0.025, -0.248],
      [0.045, -0.244],
      [0.048, -0.225],
    ],
    { segments: 24 }
  );
  mesh.lathe(
    [
      [0.035, -0.233],
      [0.081, -0.217],
      [0.123, -0.193],
      [0.139, -0.167],
    ],
    { segments: 72, radial: fluted }
  );
  mesh.lathe(
    [
      [0.109, -0.175],
      [0.148, -0.171],
      [0.157, -0.16],
      [0.157, -0.137],
      [0.145, -0.129],
      [0, -0.129],
    ],
    { segments: 40 }
  );
  bead(0.017, -0.269, 0.004);
  bead(0.045, -0.235, 0.007);
  bead(0.151, -0.166, 0.007);
  bead(0.157, -0.135, 0.008);

  // The shadow of each bar belongs to a pair of bowed wires with an opening between.
  for (const [at, half] of BARS) {
    mesh.withTransform(mat4.fromYRotation(mat4.create(), at), () => {
      mesh.setMaterial(material.bronze);
      bow(mesh, 0.13 * half);
      bow(mesh, -0.13 * half);
      mesh.setMaterial(material.brass);
      for (const y of [-0.133, 0.143]) {
        const depth = y > 0 ? 0.167 : 0.16;
        mesh.lathe(arc(0, 0, 0.019, -PI / 2, PI / 2, 6), { centre: [0, y, depth], segments: 12 });
      }
    });
  }

  // Light escapes between the upright teeth of the vent beneath the scalloped cap.
  mesh.setMaterial(material.bronze);
  mesh.lathe(
    [
      [0, 0.135],
      [0.166, 0.135],
      [0.166, 0.151],
      [0.134, 0.156],
    ],
    { segments: 40 }
  );
  mesh.setMaterial(material.glass);
  mesh.lathe(
    [
      [0.117, 0.15],
      [0.117, 0.203],
    ],
    { segments: 32 }
  );
  mesh.setMaterial(material.bronze);
  for (let i = 0; i < 16; i++) {
    const a = (i * PI) / 8;
    mesh.lathe(
      [
        [0.025, 0.15],
        [0.017, 0.162],
        [0.016, 0.178],
        [0.02, 0.188],
        [0.026, 0.194],
      ],
      {
        centre: [0.136 * Math.cos(a), 0, 0.136 * Math.sin(a)],
        segments: 10,
      }
    );
  }
  mesh.lathe(
    [
      [0, 0.193],
      [0.18, 0.193],
      [0.18, 0.206],
      [0.167, 0.213],
    ],
    { segments: 48 }
  );
  mesh.lathe(
    [
      [0.162, 0.2],
      [0.153, 0.223],
      [0.123, 0.247],
      [0.079, 0.269],
      [0.048, 0.294],
      [0.036, 0.315],
    ],
    { segments: 72, radial: fluted }
  );
  mesh.lathe(
    [
      [0.043, 0.306],
      [0.047, 0.321],
      [0.029, 0.33],
      [0.03, 0.355],
      [0.021, 0.369],
      [0, 0.37],
    ],
    { segments: 24 }
  );
  bead(0.163, 0.136, 0.007);
  bead(0.178, 0.201, 0.007);
  bead(0.045, 0.316, 0.007);
  mesh.setMaterial(material.bronze);
  hang(mesh);
}
