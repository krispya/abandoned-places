import { cartPile } from './cart-pile.ts';
import type { ModelName } from './catalog.ts';
import { furnishEveryday } from './everyday.ts';
import { chairsOf, lampsOf } from './lamps.ts';
import type { Cell, Prop } from './maze.ts';
import { CELL, centre, Edge, rand, underPanel, type Layout, type Room } from './layout.ts';

const pi = Math.PI;

const boxChance = 0.1;
const furnitureRoll = (layout: Layout, x: number, z: number) => rand(layout, x, z, 87);

/** Furniture is authored relative to the thresholds. Keep the centre of each doorway clear. */
export function furnish(cell: Cell, room: Room, col: number, z: number, layout: Layout) {
  // Keep the same six groups of furniture against the walls when the office grows.
  if (room.kind === 'office' && room.width > 3) {
    const dx = col - centre(room.x, room.width);
    const dz = z - centre(room.z, room.length);
    const edge = (room.width - 1) / 2;
    if (Math.abs(dx) !== edge || (dz !== 0 && Math.abs(dz) !== edge)) return;
    const ox = Math.sign(dx),
      oz = Math.sign(dz);
    furnish(cell, { ...room, x: -1, z: -2, width: 3, length: 3 }, ox, oz - 1, layout);
    const scale = room.width / 3;
    for (const prop of cell.props) {
      prop.x = (prop.x + ox * CELL) * scale - dx * CELL;
      prop.z = (prop.z + oz * CELL) * scale - dz * CELL;
      prop.scale = (prop.scale ?? 1) * scale;
      prop.y = (prop.y ?? 0) * scale;
    }
    if (cell.detail) cell.detailScale = scale;
    return;
  }
  const x = col - centre(room.x, room.width);
  const row = room.z + room.length - 1 - z;
  const last = z === room.z;
  const side = Math.abs(x);
  const sign = Math.sign(x);
  const roll = furnitureRoll(layout, col, z);
  const wall = layout.at(col, z - 1).north === Edge.wall;
  const inner = col > room.x && col < room.x + room.width - 1;
  const add = (name: ModelName, dx: number, dz: number, options: Partial<Prop> = {}) => {
    cell.props.push({ name, x: dx, z: dz, ...options });
  };
  // Seat the root flare just below the soil, 32 cm up the unscaled pot.
  const potted = (name: 'tree' | 'calathea', dx: number, dz: number, scale: number, y = 0) => {
    const solid = y === 0;
    add('pot', dx, dz, { y, scale, solid });
    add(name, dx, dz, { y: y + 0.3 * scale, scale: (name === 'tree' ? 0.91 : 1.6) * scale, solid });
  };
  if (room.cartWall !== undefined) {
    // One chunk owns the pile, even when the carts straddle a seam.
    if (col === room.cartWall && last) {
      for (const [dx, y, dz, rotation] of cartPile) {
        add('shoppingCart', dx + CELL / 2, dz - CELL / 2, { y, rotation });
      }
    }
    return;
  }
  if (cell.lamp) {
    // Turn the pull chain into the room.
    // One that falls over leaves nothing solid behind where it stood.
    const { x: dx, z: dz, y, rotation, tips } = cell.lamp;
    if (tips) add('fallingLamp', dx, dz, { yaw: roll * 2 * pi, tips, solid: false });
    else add('floorLamp', dx, dz, { yaw: roll * 2 * pi, y, rotation });
    return;
  }
  // A room whose lamp falls has the chairs around it and nothing else to be fallen on.
  const chairs = chairsOf(layout, room, cell.wear);
  if (chairs.length) {
    for (const chair of chairs) {
      if (chair.col === col && chair.row === z) add('chair', chair.x, chair.z, { yaw: chair.yaw });
    }
    return;
  }
  if (room.kind === 'planter') {
    if (x === 0 && z === centre(room.z, room.length)) {
      // The middle of an even span falls on a cell boundary.
      const dx = room.width % 2 ? 0 : -CELL / 2;
      const dz = room.length % 2 ? 0 : -CELL / 2;
      // Only half the saucer breaks the surface of the carpet.
      const scale = 1.75;
      const tilt = 0.155;
      const base = -0.08;
      add('pot', dx, dz, { scale, y: base, yaw: pi / 4, roll: tilt });

      // The office plant remembered twice, down to the angle of each leaf.
      // Centre the two upright stems in the tilted soil.
      const lean = 0.32 * scale * Math.sin(tilt);
      const root = base + 0.3 * scale * Math.cos(tilt);
      for (const stem of [-0.12, 0.12]) {
        const offset = (stem - lean) * Math.SQRT1_2;
        add('tree', dx + offset, dz - offset, { y: root, scale: 1.48 });
      }
    }
    return;
  }
  // A waiting area on the wrong side of the room. Leave the lights, exits
  // and headroom clear, even when walking directly below the chair backs.
  if (
    room.stage === 0 &&
    room.crossings === 4 &&
    row === 0 &&
    x === 0 &&
    cell.north === Edge.wall &&
    cell.light === 0 &&
    cell.height >= 2.65
  ) {
    for (const seat of [-1, 0, 1]) {
      add('chair', seat * 0.64, 0.74, {
        y: cell.height,
        scale: 0.8,
        roll: pi,
        yaw: pi,
        solid: false,
      });
    }
    add('wallClock', 0, 1.105, {
      y: cell.height - 1.89,
      yaw: pi,
      roll: pi,
      scale: 1.3,
      solid: false,
    });
  }
  const shelf = (dx: number, dz: number, yaw: number) => {
    add('shelves', dx, dz, { yaw });
    for (let i = 0; i < 4; i++) {
      if (i === 2 && roll < 0.5) continue;
      const offset = (i % 2 ? 1 : -1) * 0.23;
      add('cardboardBox', dx + Math.cos(yaw) * offset, dz - Math.sin(yaw) * offset, {
        y: 0.11 + i * 0.51,
        yaw: yaw + pi / 2,
        solid: false,
      });
    }
  };
  switch (room.kind) {
    case 'anteroom':
      if (layout.anteroom === 'records' && row === 1 && x <= 0) {
        for (const unit of [-1, 1]) {
          const dx = unit * 0.57;
          add('shelves', dx, -0.83);
          // Two spaces per shelf, with a few boxes checked out. Leave the
          // aisle in front clear even if there's an exit on the left.
          for (let slot = 0; slot < 8; slot++) {
            const stock = rand(layout, col, z, 180 + unit * 8 + slot);
            if (stock < 0.29) continue;
            add('cardboardBox', dx + (slot % 2 ? 0.25 : -0.25), -0.84 + 0.09 * stock, {
              y: 0.11 + Math.floor(slot / 2) * 0.51,
              scale: 0.84,
              yaw: pi / 2 + (stock - 0.65) * 0.28,
              solid: false,
            });
          }
        }
      }
      if (layout.anteroom === 'waiting' && row === 2 && !side) {
        for (const seat of [-1, 0, 1]) {
          add('chair', seat * 0.73, -0.65, { yaw: seat * 0.1 });
          add('wallClock', seat * 0.73, -1.105, { y: 1.83, scale: 1.56, roll: (seat * pi) / 2 });
        }
      }
      break;
    case 'office':
      if (x === -1 && row === 1) {
        cell.detail = 'window';
        potted('tree', -0.56, -0.65, 1);
      }
      if (x === -1 && last) {
        cell.detail = 'workstation';
        add('desk', 0.22, -0.53, { yaw: pi });
        add('chair', 0.46, 0.54, { yaw: pi - 0.38 });
      }
      if (x === 1 && last) {
        shelf(0.39, -0.84, 0);
        add('cardboardBox', -0.38, -0.48, { yaw: 0.31 });
        add('cardboardBox', -0.4, -0.48, { y: 0.345, yaw: 0.16 });
        add('wallClock', -0.67, -1.105, { y: 1.94, scale: 1.38 });
      }
      if (x === 1 && row === 1) {
        add('desk', 0.58, 0, { yaw: pi / 2 });
        add('chair', -0.52, 0.15, { yaw: pi / 2 + 0.28 });
        potted('calathea', 0.8, 0.63, 0.36, 0.788);
      }
      if (row === 0 && x === 1) shelf(0.81, 0.15, -pi / 2);
      if (row === 0 && x === -1) {
        add('cardboardBox', -0.28, 0.81);
        add('cardboardBox', 0.16, 0.78, { yaw: 0.09 });
        add('cardboardBox', -0.14, 0.8, { y: 0.345, yaw: -0.2 });
      }
      break;
    case 'passage':
    case 'tunnel':
      break;
    case 'chroma':
      // One seat in the middle of the floor, to give the room and its colour a scale.
      if (x === 0 && z === centre(room.z, room.length)) {
        add('chair', room.width % 2 ? 0 : -CELL / 2, room.length % 2 ? 0 : -CELL / 2, {
          yaw: (room.variant % 8) * (pi / 4),
        });
      }
      break;
    case 'bay':
      if (last && wall && inner && room.variant % 5 === 0 && x === 0) {
        add('wallClock', 0, -1.105, { y: 1.9, scale: 1.23 });
      }
      if (last && wall && !inner && roll < boxChance)
        add('cardboardBox', sign * 0.57, -0.79, { yaw: roll });
      // Reserve the whole room for clocks, boxes and inverted seats, even if
      // their cells are in a chunk we haven't loaded yet.
      if (room.variant % 5 === 0 || (room.stage === 0 && room.crossings === 4)) break;
      // A room with a lamp in it is left to the lamp.
      if (lampsOf(layout, room, cell.wear).length) break;
      // The chosen spot still needs a clear floor and space to walk past.
      if (rand(layout, room.x, room.z, 480) >= 0.4) break;
      if (
        furnitureRoll(layout, room.x, room.z) < boxChance ||
        furnitureRoll(layout, room.x + room.width - 1, room.z) < boxChance
      )
        break;
      furnishEveryday(cell, room, col, z, layout);
      break;
    case 'alcove':
    case 'waiting': {
      // The same objects as the office, displaced by a few rooms. Leave
      // the middle of each cell free, including both sides of every opening.
      if (!wall || !inner || !last) break;
      if (room.kind === 'waiting' && side <= 1) {
        add('chair', 0, -0.69, { yaw: room.variant % 2 === 0 ? 0 : pi });
        add('wallClock', 0, -1.105, { y: 1.86, scale: 1.18, roll: x * 0.13 });
      } else if (x === 0) {
        if (room.variant % 3 === 0) shelf(0, -0.81, 0);
        else if (room.variant % 3 === 1) {
          add('desk', 0, -0.6, { yaw: pi });
          add('wallClock', 0.43, -1.105, { y: 1.93, scale: 1.38 });
        } else add('chair', 0, -0.66, { yaw: roll * 0.44 });
      }
      break;
    }
    case 'gallery':
      if (last && wall && inner && x % 3 === 0) add('desk', 0, -0.6, { yaw: pi });
      if (x === 0 && row === 1) add('wetFloorSign', 0.48, 0.15, { yaw: -0.31 });
      break;
    case 'atrium':
      if (!inner && row > 0 && !last && row % 3 === 1) {
        const closed = sign > 0 ? cell.east === Edge.wall : layout.at(col - 1, z).east === Edge.wall;
        if (closed) add('tree', sign * 0.68, 0, { scale: 1.03 });
      }
      if (!side && row === 2) {
        add('chair', 0.44, 0, { yaw: -0.26 });
        add('chair', 0.37, -0.2, { y: 4.12, yaw: 0.34, roll: pi, drift: 0.14, solid: false });
      }
      if (side === 1 && last && wall)
        add('wallClock', 0, -1.1, { scale: 2.8, roll: (sign * pi) / 2, y: 1.73 });
      break;
    case 'garden': {
      const closed = sign > 0 ? cell.east === Edge.wall : layout.at(col - 1, z).east === Edge.wall;
      if (!inner && closed) {
        const turn = (sign * pi) / 2;
        const tree = row % 3 === 1;
        add(tree ? 'treeBroad' : 'calathea', sign * 1.11, 0, {
          y: tree ? 1.98 : 1.5,
          roll: turn,
          scale: tree ? 0.64 : 1.19,
          solid: false,
        });
        add('fern', sign * 1.11, -0.79, { y: 0.61, roll: turn, scale: 1.2, solid: false });
      }
      if (cell.height && side === 1 && row % 4 === 1)
        add('fern', 0, 0, { y: cell.height, roll: pi, scale: 1.12, solid: false });
      if (cell.height && side === 0 && last)
        add('chair', 0, -0.1, { y: cell.height, roll: pi, solid: false });
      break;
    }
    case 'horizon':
      if (underPanel(room, col, z)) {
        add('desk', 0, 0, { yaw: pi });
        add('chair', 0.29, 0.98, { yaw: pi - 0.32 });
      }
      if (side >= 2 && side % 2 === 0 && inner && row % 2 === 1 && !last) {
        const y = 2.48 + (side - 2) * 0.59;
        add('chair', 0, 0, {
          y: y + 0.17 * row,
          roll: sign * row * 0.58,
          yaw: pi + sign * row * 0.24,
          drift: 0.32,
          solid: false,
        });
        if (side >= 4) add('desk', 0, 0, { y: y - 0.42, yaw: pi, solid: false, drift: 0.16 });
      }
      break;
  }
}
