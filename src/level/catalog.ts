import { bedroomSolids } from './bedroom.ts';
// What the level is made of, as plain data. Paths are relative to the assets folder.
// A frontend loads these in order, so an entry's position in its table is its id.

export type Color = [number, number, number];
export type Vector = [number, number, number];

export type MaterialDescription = {
  color?: string;
  normal?: string;
  roughness?: string;
  ao?: string;
  /** Occlusion, roughness and metalness packed into red, green and blue. Replaces roughness and ao. */
  arm?: string;
  tint?: Color;
  roughnessFactor?: number;
  metallic?: number;
  normalScale?: number;
  aoStrength?: number;
  /** 1 is a ceiling light panel, which takes its light from the cell it hangs in. */
  emission?: Color;
  emissiveKind?: 0 | 1;
  /** Metres covered by one repeat of the textures. */
  tile?: number;
  /**
   * Surface detail. 1 is striped paper, 2 is carpet wear, 3 is suspended ceiling tile. Then
   * what is past the way out: 4 is standing water, 5 is falling water, 6 is ground, 7 is a
   * leaf and 8 is rock. 9 is the view into the infinite office. 10 is a lampshade with the
   * light on inside it and 11 is the bulb. 12 is the shaft, 13 the baked bedroom,
   * 14 wet window glass and 15 the swinging door.
   */
  pattern?: 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 | 12 | 13 | 14 | 15;
  /** Drawn only where the colour map is opaque, as leaves are. */
  cutout?: boolean;
};

/** A box that blocks the player, in metres, in the model's own space after scaling. */
export type ProxyDescription = { center: Vector; halfExtents: Vector };

export type ModelDescription = {
  url: string;
  /** The nodes of the file to take, for one that holds several models side by side. */
  nodes?: string[];
  scale?: number;
  proxies: ProxyDescription[];
  /** The colour of a plain shape. */
  tint?: Color;
  /** For a lamp, how its shade looks with the light on, and the light that comes through it. */
  lamp?: { shade: Color; glow: Color };
  /** Made of wire a pixel or two wide, and closed, so that nobody can see its back faces. */
  wire?: boolean;
  /** In kilograms. With a mass the boxes move together as one body. */
  mass?: number;
  /** How wide a shadow it leaves on the floor under it, in metres from its middle. */
  footprint: number;
};

/** The radiance of a ceiling panel at full strength. */
export const PANEL_RADIANCE = 11;

/** What is left of the finishes once their detail is gone, and what comes after them. */
export const PIGMENTS = {
  Straw: [0.6, 0.5, 0.27],
  Umber: [0.36, 0.25, 0.12],
  Cream: [0.66, 0.61, 0.48],
  Red: [0.7, 0.07, 0.045],
  Blue: [0.045, 0.13, 0.56],
  Green: [0.05, 0.36, 0.13],
  Bone: [0.76, 0.75, 0.72],
} satisfies Record<string, Color>;
export type Pigment = keyof typeof PIGMENTS;

const wallpaper = {
  color: 'textures/Wallpaper001C/color.jpg',
  normal: 'textures/Wallpaper001C/normal.jpg',
  roughness: 'textures/Wallpaper001C/roughness.jpg',
  tint: [0.94, 0.78, 0.35],
  tile: 2.7,
  pattern: 1,
} satisfies MaterialDescription;
const carpet = {
  color: 'textures/Carpet016/color.jpg',
  normal: 'textures/Carpet016/normal.jpg',
  roughness: 'textures/Carpet016/roughness.jpg',
  ao: 'textures/Carpet016/ao.jpg',
  tint: [0.82, 0.72, 0.49],
  tile: 1.5,
  pattern: 2,
} satisfies MaterialDescription;

const plain = Object.fromEntries(
  Object.entries(PIGMENTS).map(([name, tint]) => [`plain${name}`, { tint, roughnessFactor: 0.95 }])
) as Record<`plain${Pigment}`, MaterialDescription>;

export const MATERIALS = {
  carpet,
  wallpaper,
  // The same paper with its colour not quite remembered. The two only show side by side.
  wallpaperFaint: { ...wallpaper, tint: [0.915, 0.785, 0.38] },
  wallpaperFainter: { ...wallpaper, tint: [0.875, 0.79, 0.415] },
  ...plain,
  ceiling: {
    color: 'textures/OfficeCeiling001/color.jpg',
    normal: 'textures/OfficeCeiling001/normal.jpg',
    roughness: 'textures/OfficeCeiling001/roughness.jpg',
    ao: 'textures/OfficeCeiling001/ao.jpg',
    tint: [0.9, 0.88, 0.8],
    // Six tiles across the texture, each 0.6 m
    tile: 3.6,
    pattern: 3,
  },
  door: {
    color: 'textures/oak_veneer_01/color.jpg',
    normal: 'textures/oak_veneer_01/normal.jpg',
    arm: 'textures/oak_veneer_01/arm.jpg',
    metallic: 0,
    tint: [0.62, 0.5, 0.4],
    tile: 1.3,
  },
  trim: { tint: [0.19, 0.15, 0.11], roughnessFactor: 0.5 },
  frame: { tint: [0.52, 0.47, 0.38], roughnessFactor: 0.45 },
  metal: { tint: [0.56, 0.55, 0.52], roughnessFactor: 0.32, metallic: 1 },
  panel: { emissiveKind: 1 },
  infinity: { pattern: 9 },
  shaft: { ...wallpaper, pattern: 12 },
  glass: { tint: [0.75, 0.8, 0.8], emission: [1.75, 1.29, 0.85] },
  paper: { tint: [0.84, 0.79, 0.69] },
  manila: { tint: [0.66, 0.36, 0.13] },
  ink: { tint: [0.086, 0.12, 0.134] },
  pin: { tint: [0.48, 0.04, 0.018] },
  // What the walls, floors and ceilings turn to further in
  wallpaperStained: {
    color: 'textures/Wallpaper002B/color.jpg',
    normal: 'textures/Wallpaper002B/normal.jpg',
    roughness: 'textures/Wallpaper002B/roughness.jpg',
    tint: [0.88, 0.8, 0.62],
    tile: 2.7,
    pattern: 1,
  },
  wallpaperDecrepit: {
    color: 'textures/decrepit_wallpaper/color.jpg',
    normal: 'textures/decrepit_wallpaper/normal.jpg',
    arm: 'textures/decrepit_wallpaper/arm.jpg',
    metallic: 0,
    tile: 2.4,
  },
  panelling: {
    color: 'textures/oak_veneer_01/color.jpg',
    normal: 'textures/oak_veneer_01/normal.jpg',
    arm: 'textures/oak_veneer_01/arm.jpg',
    metallic: 0,
    tint: [0.5, 0.36, 0.25],
    tile: 1.2,
  },
  linoleum: {
    color: 'textures/linoleum_brown/color.jpg',
    normal: 'textures/linoleum_brown/normal.jpg',
    arm: 'textures/linoleum_brown/arm.jpg',
    metallic: 0,
    tile: 2,
  },
  // What the jungle lays over them
  forestFloor: {
    color: 'textures/brown_mud_leaves_01/color.jpg',
    normal: 'textures/brown_mud_leaves_01/normal.jpg',
    arm: 'textures/brown_mud_leaves_01/arm.jpg',
    metallic: 0,
    tint: [0.62, 0.66, 0.56],
    tile: 2.4,
    pattern: 6,
  },
  grass: {
    color: 'textures/forrest_ground_01/color.jpg',
    normal: 'textures/forrest_ground_01/normal.jpg',
    arm: 'textures/forrest_ground_01/arm.jpg',
    metallic: 0,
    tint: [0.5, 0.6, 0.36],
    tile: 2.4,
    pattern: 6,
  },
  mossyWall: {
    color: 'textures/worn_mossy_plasterwall/color.jpg',
    normal: 'textures/worn_mossy_plasterwall/normal.jpg',
    arm: 'textures/worn_mossy_plasterwall/arm.jpg',
    metallic: 0,
    tile: 2.4,
  },
  // What the ground past the way out is made of, besides those
  cliff: {
    color: 'textures/mossy_rock/color.jpg',
    normal: 'textures/mossy_rock/normal.jpg',
    arm: 'textures/mossy_rock/arm.jpg',
    metallic: 0,
    tint: [0.62, 0.68, 0.6],
    tile: 3.2,
    pattern: 8,
  },
  // The shader makes these two, and the tints are only what they give back to the light
  water: { tint: [0.02, 0.09, 0.08], roughnessFactor: 0.05, pattern: 4 },
  waterfall: { tint: [0.62, 0.8, 0.84], roughnessFactor: 0.3, pattern: 5, cutout: true },
  // The boards of the walk down to the water. Eight boards across the texture.
  planks: {
    color: 'textures/weathered_planks/color.jpg',
    normal: 'textures/weathered_planks/normal.jpg',
    arm: 'textures/weathered_planks/arm.jpg',
    metallic: 0,
    tint: [0.85, 0.8, 0.72],
  },
  // What the trail to the way out is made of
  vine: { tint: [0.075, 0.09, 0.04], roughnessFactor: 0.85 },
  leaf: { tint: [0.05, 0.12, 0.03], roughnessFactor: 0.55, pattern: 7, cutout: true },
  leafPale: { tint: [0.1, 0.18, 0.05], roughnessFactor: 0.55, pattern: 7, cutout: true },
} satisfies Record<string, MaterialDescription>;

const SHAPES = ['block', 'drum', 'ball'] as const;
/** The colours of the objects that have come down to shapes. */
const TONES = {
  Dark: [0.13, 0.125, 0.115],
  Cream: PIGMENTS.Cream,
  Leaf: [0.1, 0.17, 0.05],
  Red: PIGMENTS.Red,
  Blue: PIGMENTS.Blue,
  Green: PIGMENTS.Green,
} satisfies Record<string, Color>;
export type Tone = keyof typeof TONES;
const tones = Object.keys(TONES) as Tone[];
type ShapeName = `${(typeof SHAPES)[number]}${Tone}`;
/** Each a metre across, for a room to stretch to the size of what they stand for. */
const shapes = Object.fromEntries(
  SHAPES.flatMap((shape) =>
    tones.map((tone) => [
      shape + tone,
      {
        url: `models/plain/${shape}.gltf`,
        proxies: [{ center: [0, 0, 0], halfExtents: [0.5, 0.5, 0.5] }],
        footprint: 0.5,
        tint: TONES[tone],
      },
    ])
  )
) as unknown as Record<ShapeName, ModelDescription>;

export const MODELS = {
  bedroom: { url: 'models/bedroom/childhood.gltf', proxies: bedroomSolids, footprint: 0 },
  bedroomDoor: { url: 'models/bedroom/door.gltf', proxies: [], footprint: 0 },
  foldingStool: {
    url: 'models/everyday/stool.gltf',
    proxies: [{ center: [0, 0.22, 0], halfExtents: [0.25, 0.22, 0.24] }],
    footprint: 0.35,
  },
  suitcase: {
    url: 'models/everyday/case.gltf',
    proxies: [{ center: [0, 0.25, 0], halfExtents: [0.34, 0.25, 0.11] }],
    footprint: 0.36,
  },
  patioChair: {
    url: 'models/everyday/patio.gltf',
    proxies: [
      { center: [0, 0.23, 0], halfExtents: [0.29, 0.23, 0.28] },
      { center: [0, 0.65, -0.235], halfExtents: [0.24, 0.21, 0.055] },
    ],
    footprint: 0.4,
  },
  rainBoots: {
    url: 'models/everyday/boots.gltf',
    proxies: [{ center: [0, 0.17, 0], halfExtents: [0.13, 0.17, 0.14] }],
    footprint: 0.2,
  },
  wateringCan: {
    url: 'models/everyday/can.gltf',
    proxies: [{ center: [-0.11, 0.15, 0], halfExtents: [0.12, 0.15, 0.1] }],
    footprint: 0.23,
  },
  laundryBasket: {
    url: 'models/everyday/hamper.gltf',
    proxies: [{ center: [0, 0.28, 0], halfExtents: [0.22, 0.28, 0.21] }],
    footprint: 0.28,
  },
  shoppingCart: {
    url: 'models/shopping_cart/cart.gltf',
    wire: true,
    mass: 10,
    footprint: 0.48,
    // Open basket, handle, back, lower rack and the four casters. A wheel
    // can drop inside another basket or catch in the gap under it.
    proxies: [
      { center: [0, 0.507, -0.02], halfExtents: [0.24, 0.016, 0.36] },
      { center: [-0.253, 0.707, 0.015], halfExtents: [0.021, 0.21, 0.414] },
      { center: [0.253, 0.707, 0.015], halfExtents: [0.021, 0.21, 0.414] },
      { center: [0, 0.71, 0.393], halfExtents: [0.254, 0.209, 0.04] },
      { center: [0, 0.903, 0.513], halfExtents: [0.27, 0.02, 0.023] },
      { center: [0, 0.98, -0.518], halfExtents: [0.29, 0.039, 0.024] },
      { center: [0, 0.56, -0.378], halfExtents: [0.235, 0.4, 0.045] },
      { center: [0, 0.17, 0.046], halfExtents: [0.216, 0.055, 0.415] },
      { center: [-0.17, 0.07, 0.411], halfExtents: [0.025, 0.07, 0.055] },
      { center: [0.17, 0.07, 0.411], halfExtents: [0.025, 0.07, 0.055] },
      { center: [-0.24, 0.07, -0.35], halfExtents: [0.025, 0.07, 0.055] },
      { center: [0.24, 0.07, -0.35], halfExtents: [0.025, 0.07, 0.055] },
    ],
  },
  desk: {
    url: 'models/metal_office_desk/metal_office_desk.gltf',
    proxies: [{ center: [0, 0.395, 0], halfExtents: [1, 0.395, 0.475] }],
    footprint: 0.9,
  },
  chair: {
    url: 'models/SchoolChair_01/SchoolChair_01.gltf',
    proxies: [{ center: [0, 0.23, 0.05], halfExtents: [0.24, 0.23, 0.26] }],
    footprint: 0.34,
  },
  television: { url: 'models/television_02/television_02.gltf', proxies: [], footprint: 0.26 },
  floorLamp: {
    url: 'models/floor_lamp/floor_lamp.gltf',
    proxies: [{ center: [0, 0.775, 0], halfExtents: [0.09, 0.775, 0.09] }],
    footprint: 0.15,
    lamp: { shade: [1, 0.46, 0.12], glow: [0.7, 0.42, 0.19] },
  },
  fallingLamp: {
    url: 'models/floor_lamp/falling_lamp.gltf',
    proxies: [{ center: [0, 0.775, 0], halfExtents: [0.09, 0.775, 0.09] }],
    footprint: 0.15,
    lamp: { shade: [1, 0.05, 0.025], glow: [1.5, 0.1, 0.05] },
  },
  cardboardBox: {
    url: 'models/cardboard_box_01/cardboard_box_01.gltf',
    proxies: [{ center: [0, 0.17, 0.03], halfExtents: [0.19, 0.17, 0.26] }],
    footprint: 0.34,
  },
  wetFloorSign: {
    url: 'models/WetFloorSign_01/WetFloorSign_01.gltf',
    proxies: [{ center: [0, 0.31, -0.01], halfExtents: [0.15, 0.31, 0.18] }],
    footprint: 0.24,
  },
  shelves: {
    url: 'models/steel_frame_shelves_01/steel_frame_shelves_01.gltf',
    // Modelled ten times too large
    scale: 0.1,
    proxies: [{ center: [0, 1.07, 0], halfExtents: [0.55, 1.07, 0.25] }],
    footprint: 0.6,
  },
  wallClock: { url: 'models/wall_clock/wall_clock.gltf', proxies: [], footprint: 0 },
  pot: {
    url: 'models/terracotta/pot.gltf',
    proxies: [{ center: [0, 0.18, 0], halfExtents: [0.17, 0.18, 0.17] }],
    footprint: 0.22,
  },
  // Plant files contain several specimens. Select one by node name.
  tree: {
    url: 'models/pachira_aquatica_01/pachira_aquatica_01.gltf',
    nodes: ['pachira_aquatica_01_bark_d', 'pachira_aquatica_01_leaves_d'],
    proxies: [{ center: [0, 0.8, 0], halfExtents: [0.07, 0.8, 0.07] }],
    footprint: 0.5,
  },
  treeBroad: {
    url: 'models/pachira_aquatica_01/pachira_aquatica_01.gltf',
    nodes: ['pachira_aquatica_01_bark_c', 'pachira_aquatica_01_leaves_c'],
    proxies: [{ center: [0.05, 0.5, -0.1], halfExtents: [0.07, 0.5, 0.07] }],
    footprint: 0.5,
  },
  fern: { url: 'models/fern_02/fern_02.gltf', nodes: ['fern_02_b'], proxies: [], footprint: 0.4 },
  fernLow: { url: 'models/fern_02/fern_02.gltf', nodes: ['fern_02_a'], proxies: [], footprint: 0.3 },
  bush: {
    url: 'models/shrub_02/shrub_02.gltf',
    nodes: ['shrub_02_b'],
    proxies: [],
    footprint: 0.5,
  },
  weed: {
    url: 'models/weed_plant_02/weed_plant_02.gltf',
    nodes: ['weed_plant_02_a_LOD0'],
    proxies: [],
    footprint: 0.1,
  },
  boulder: {
    url: 'models/rock_moss_set_02/rock_moss_set_02.gltf',
    nodes: ['rock_moss_set_02_rock10'],
    proxies: [{ center: [0, 0.3, 0], halfExtents: [0.9, 0.3, 0.6] }],
    footprint: 1,
  },
  calathea: {
    url: 'models/calathea_orbifolia_01/calathea_orbifolia_01.gltf',
    nodes: ['calathea_orbifolia_01_a'],
    proxies: [],
    footprint: 0.3,
  },
  anthurium: {
    url: 'models/anthurium_botany_01/anthurium_botany_01.gltf',
    nodes: ['anthurium_botany_01_b'],
    proxies: [],
    footprint: 0.35,
  },
  shrub: {
    url: 'models/shrub_03/shrub_03.gltf',
    nodes: ['shrub_03_a'],
    proxies: [],
    footprint: 0.12,
  },
  rock: {
    url: 'models/rock_moss_set_01/rock_moss_set_01.gltf',
    nodes: ['rock_moss_set_01_rock02'],
    proxies: [{ center: [0, 0.3, 0], halfExtents: [0.9, 0.3, 1.1] }],
    footprint: 1.2,
  },
  ...shapes,
} satisfies Record<string, ModelDescription>;

export type MaterialName = keyof typeof MATERIALS;
export type ModelName = keyof typeof MODELS;

// Load only the surfaces and props used by the rooms.
const materialNames: MaterialName[] = [
  'carpet',
  'wallpaper',
  'ceiling',
  'door',
  'trim',
  'frame',
  'metal',
  'panel',
  'infinity',
  'glass',
  'paper',
  'manila',
  'ink',
  'pin',
  'wallpaperStained',
  'panelling',
  'linoleum',
  'wallpaperFaint',
  'wallpaperFainter',
  ...(Object.keys(plain) as (keyof typeof plain)[]),
  'shaft',
];
const modelNames: ModelName[] = [
  'bedroom',
  'bedroomDoor',
  'desk',
  'chair',
  'television',
  'cardboardBox',
  'shelves',
  'wallClock',
  'wetFloorSign',
  'tree',
  'treeBroad',
  'fern',
  'calathea',
  'anthurium',
  'pot',
  'shoppingCart',
  'foldingStool',
  'suitcase',
  'patioChair',
  'rainBoots',
  'wateringCan',
  'laundryBasket',
  'floorLamp',
  'fallingLamp',
  ...(Object.keys(shapes) as ShapeName[]),
];

export const materialId = (name: MaterialName) => materialNames.indexOf(name);
export const modelId = (name: ModelName) => modelNames.indexOf(name);

/** The catalog in id order, for a frontend to load. */
export const materialList: MaterialDescription[] = materialNames.map((name) => MATERIALS[name]);
export const modelList: ModelDescription[] = modelNames.map((name) => MODELS[name]);
