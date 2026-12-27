import { INTERMISSION, createWorld, raycastWorld, yawBox, type Material, type NavOptions, type PlayerSpawn, type Solid, type SpawnPoint, type Vec3, type World, type Zone, type ChargeSite } from '@duty-shooter/fps-core';
import { LIGHTING, type EndingShot, type Finish, type Lighting, type Look, type Stencil } from '@duty-shooter/fps-client/surfaces';
import { Builder, FRAME_PROUD, groundTiles, SINK, SLOPE_THICKNESS, type Opening, type Rect, type WallTrim } from './builder';
import { insidePolygon, mapSolids, type CameraKey, type CameraSpot, type IndoorZone, type MapDefinition, type Measured } from './definition';
import type { Label } from './map';
import { MAP_CATALOGUE } from './catalogue';
import { facingOpen } from './spawn-facing';

/**
 * Survival Town: a recreation of the original 2010 suburban test-site map
 * from public references (see survival-town-reference.ts for every source
 * and assumption). Two houses face each other across a cul-de-sac, each with
 * a garage, a back yard, a deck and an upper floor overlooking the centre;
 * a bus and two trucks sit in the middle. The street leaves to the east.
 *
 * Metres, x east, y up, z south; the origin is the cul-de-sac centre on the
 * street's axis. Each house is built once in terms of its distance `d` from
 * the street's axis and mirrored: the north house (z = -d) is team 1's, the
 * south house (z = +d) team 2's.
 */

/** Wall thicknesses: outside walls and inside partitions. */
const OUTER = 0.2;
const INNER = 0.12;
/** Ground and upper floor levels, and wall tops. */
const UPPER_FLOOR = 3.0;
const UPPER_TOP = 5.6;
/** Door openings: a little over the 80 in standard height, and wider than standard so the hull passes without snagging the frame. */
const DOOR_H = 2.15;
export const DOOR_W = 1.15;
/**
 * The ending's shot: from behind the west end of town, over the yards and
 * the cul-de-sac toward ground zero, pulling up and back while the siren
 * sounds and tilting up after the cloud as it climbs, then holding behind
 * the scoreboard.
 */
export const NUKE_SHOT: EndingShot = {
  from: [-30, 6, 12],
  to: [-42, 12, 20],
  lookFrom: [420, 20, -160],
  lookTo: [420, 130, -160],
  seconds: INTERMISSION.nuke + INTERMISSION.vote,
  fov: 62,
};
/** The cul-de-sac's radius, the street's half width and the playable street end. */
const CIRCLE_R = 8.75;
const STREET_HALF = 4.5;
const STREET_END = 20;
/** The road barricade across the street end stands this far inside it; its rails' and board's town-facing face is a little nearer the town. */
const BARRICADE_X = STREET_END - 0.6;
const BARRICADE_FACE = BARRICADE_X - 0.1;
/** The edge fences: their centre line's distance in from the playable edge, their thickness, and their posts' half width. */
const FENCE_INSET = 0.45;
const FENCE_T = 0.08;
const POST_HALF = 0.07;
/** Boundary clip reaches this high: out of reach of any jump or mantle. */
const SKY = 100;

/**
 * The playable edge's north half, from the street end round to the street's
 * axis on the west (x, z). The east side path runs on past the house into the
 * back yard, wide enough for a player all the way, with the raised bed and
 * the roof's eave inside the edge.
 */
const NORTH_EDGE: readonly (readonly [number, number])[] = [
  [STREET_END, -8.5],
  [9.5, -8.5],
  [10.25, -16],
  [9.25, -32],
  [4.25, -40],
  [2.75, -47.5],
  [1.75, -51.5],
  [-7, -51.5],
  [-13, -48],
  [-16, -43],
  [-25, -40],
  [-23, -32],
  [-19.75, -17.5],
  [-22, -13],
  [-23.5, -3],
];

/** The whole playable edge: the north half, then the south half mirrored back to the start. */
export const PLAY_AREA: readonly (readonly [number, number])[] = [...NORTH_EDGE, ...[...NORTH_EDGE].reverse().map(([x, z]) => [x, -z] as const)];

/**
 * The town's finishes: a 1950s palette of pastel siding with white trim,
 * shingle roofs, oak floors and cream plaster inside.
 */
/** Late sun down the main street: warm, low enough for long shadows. */
const TOWN_LIGHT: Lighting = {
  ...LIGHTING,
  sunDirection: [-0.6, 0.45, 0.66],
  sunColor: [1, 0.78, 0.54],
  sunIntensity: 3,
  skyZenith: [0.2, 0.37, 0.66],
  skyHorizon: [0.96, 0.78, 0.58],
};

/** The houses' windows: dark from the street, clear from the room. */
const WINDOW = { side: 'window', inside: 'window.inside' } as const;

/** The lawn round both houses and the street, and the desert past it. */
const LAWN = { x0: -27, x1: 21, z0: -53, z1: 53 } as const;
const DESERT = 0xc9a87c;

const FINISHES: Readonly<Record<string, Finish>> = {
  'north.siding': { family: 'siding', color: 0x9dcdb3 },
  'north.shutter': { family: 'louvre', color: 0x3d6b58 },
  'north.shutter.frame': { family: 'paint', color: 0x3d6b58 },
  'north.door': { family: 'paint', color: 0x3d6b58 },
  'south.siding': { family: 'siding', color: 0xecd9a0 },
  'south.shutter': { family: 'louvre', color: 0x8e4a3c },
  'south.shutter.frame': { family: 'paint', color: 0x8e4a3c },
  trim: { family: 'paint', color: 0xf3efe4 },
  // Window glass. From the street a room is far darker than the day outside, so the pane hides half of it and mirrors
  // the sky at a slant; seen square on, the bright plaster behind clear glass read as a milky sheet (review 2026-11-12d).
  // From inside, the glass is as clear as before. Curtains hang drawn back to each side, the same from either face.
  window: { family: 'glass', color: 0x161d22, opacity: 0.5, curtains: 0.4 },
  'window.inside': { family: 'glass', color: 0x9fc0cc, curtains: 0.25 },
  soffit: { family: 'paint', color: 0xe6e0d2 },
  shingles: { family: 'shingles', color: 0x6b6058, accent: 0x50473f },
  'roof.flat': { family: 'asphalt', color: 0x5d5853 },
  wall: { family: 'plaster', color: 0xeadfc6 },
  ceiling: { family: 'plaster', color: 0xf3efe6 },
  floor: { family: 'floor', color: 0xa87a4f, accent: 0x7d5634 },
  deck: { family: 'floor', color: 0x8f6a4a, accent: 0x6c4f37 },
  walk: { family: 'concrete', color: 0xc4bfb4, accent: 0x99948a },
  'garage.floor': { family: 'concrete', color: 0xa6a198, accent: 0x86827a },
  foundation: { family: 'concrete', color: 0x8f8b83, accent: 0x747068 },
  'foundation.cap': { family: 'concrete', color: 0xa8a399, accent: 0x8d887e },
  curb: { family: 'concrete', color: 0xb7b1a6, accent: 0x979287 },
  'door.threshold': { family: 'concrete', color: 0x54504a, accent: 0x3e3b36 },
  'door.recess': { family: 'paint', color: 0x3a3732, roughness: 0.78 },
  // The lawns thin out into the desert over a few metres, along a ragged line: a ruled edge read as a green rectangle pasted on the sand (review 2026-11-12d).
  // Muted sun-baked olive-sage with warm straw patches fits the 1955 Nevada test site instead of flat lime green.
  lawn: { family: 'grass', color: 0x6c7448, accent: 0x9b8e63, fringe: { rect: LAWN, width: 5, into: DESERT } },
  street: { family: 'asphalt', color: 0x47494c },
  desert: { family: 'sand', color: DESERT },
  brick: { family: 'brick', color: 0xa4573f, accent: 0xd2c8b8 },
  fence: { family: 'fence', color: 0xf0eee6, accent: 0xdcd8cc },
  sofa: { family: 'plastic', color: 0xd48f8a },
  bedspread: { family: 'plastic', color: 0x86a9cf },
  cabinet: { family: 'paint', color: 0xf0e9d8 },
  counter: { family: 'tile', color: 0x7fc6c0, accent: 0xf2f0ea },
  table: { family: 'floor', color: 0x9b6a42, accent: 0x83583a, roughness: 0.55 },
  linen: { family: 'plastic', color: 0xf2efe6, roughness: 0.9 },
  'ac.unit': { family: 'sheetMetal', color: 0xc4c9cc },
  soil: { family: 'dirt', color: 0x6f5841, accent: 0x5a4634 },
  // Vehicles and the boat.
  'bus.paint': { family: 'paint', color: 0xe3a92b, roughness: 0.35 },
  'bus.roof': { family: 'paint', color: 0xeeeae0 },
  'bus.trim': { family: 'paint', color: 0x26282b },
  'van.paint': { family: 'paint', color: 0xe7e3d8, roughness: 0.35 },
  'van.stripe': { family: 'paint', color: 0x2f8a87, roughness: 0.35 },
  'pickup.paint': { family: 'paint', color: 0x9a3a2f, roughness: 0.35 },
  'wagon.paint': { family: 'paint', color: 0x88aabd, roughness: 0.35 },
  'wagon.wood': { family: 'floor', color: 0x9a6a3f, accent: 0x7b5230 },
  'wagon.frame': { family: 'floor', color: 0xc9a36b, accent: 0xa8844f, roughness: 0.55 },
  'window.tint': { family: 'room', color: 0x2a3843 },
  // The vehicles' windows: a blue-grey tint over the sky beyond, as light through the far side's windows (see Finish.through).
  'auto.glass': { family: 'glass', color: 0x8aa2ad, through: 0.55 },
  tyre: { family: 'plastic', color: 0x1e1f21, roughness: 0.9 },
  whitewall: { family: 'plastic', color: 0xe8e4da, roughness: 0.75 },
  chrome: { family: 'sheetMetal', color: 0xc8ccd0, roughness: 0.18, metalness: 1 },
  underbody: { family: 'paint', color: 0x232426, roughness: 0.85, metalness: 0.2 },
  lamp: { family: 'plastic', color: 0xf3edd0, roughness: 0.15 },
  'lamp.warm': { family: 'lamp', color: 0xffd28a },
  'radio.chassis': { family: 'paint', color: 0x3b403c },
  'amber.lamp': { family: 'plastic', color: 0xe08a2a, roughness: 0.2 },
  'tail.lamp': { family: 'plastic', color: 0xb3362c, roughness: 0.2 },
  tarp: { family: 'plastic', color: 0x5e5b45, roughness: 0.95 },
  'boat.hull': { family: 'paint', color: 0xf1efe8 },
  'boat.stripe': { family: 'paint', color: 0x2b6f9e },
  'boat.deck': { family: 'floor', color: 0xb08355, accent: 0x8a6640 },
  trailer: { family: 'sheetMetal', color: 0x6f767c },
  // Mannequins: one skin, outfits in the houses' colours.
  mannequin: { family: 'plastic', color: 0xe6d2b8 },
  'outfit.blue': { family: 'plastic', color: 0x5f86a8 },
  'outfit.red': { family: 'plastic', color: 0xc65d4f },
  'outfit.green': { family: 'plastic', color: 0x6e9a72 },
  'outfit.mustard': { family: 'plastic', color: 0xd9b04e },
  'outfit.charcoal': { family: 'plastic', color: 0x3c4048 },
  'outfit.khaki': { family: 'plastic', color: 0x8a7658 },
  // The test site round the town.
  'site.paint': { family: 'paint', color: 0xd8d2c4 },
  'site.steel': { family: 'paint', color: 0x7b8085, roughness: 0.5, metalness: 0.6 },
  insulator: { family: 'glass', color: 0x6e8c7a, roughness: 0.15 },
  'site.red': { family: 'paint', color: 0xb04a33 },
  tank: { family: 'sheetMetal', color: 0xb7bcbf, roughness: 0.45, metalness: 0.6 },
  bunker: { family: 'concrete', color: 0xb9b2a4, accent: 0x9a9386 },
  pole: { family: 'floor', color: 0x6b5038, accent: 0x5a4330 },
  'barricade.white': { family: 'paint', color: 0xf2efe8 },
  'barricade.orange': { family: 'paint', color: 0xe06a2c },
  rock: { family: 'concrete', color: 0x86745f, accent: 0x6a5b4b },
  scrub: { family: 'grass', color: 0x8c8a55, accent: 0x6c6c42 },
  'lot.siding': { family: 'siding', color: 0xc9d3d6 },
  'lot.siding.warm': { family: 'siding', color: 0xe2c6b0 },
  // The population sign.
  'sign.board': { family: 'paint', color: 0xf2ead6 },
  'sign.post': { family: 'paint', color: 0x3c3f43 },
};

/** Ground tiles by material. */
const GROUND: Partial<Record<Material, string>> = { wood: 'floor', concrete: 'walk', grass: 'lawn', asphalt: 'street', sand: 'desert' };

/** An outside wall: siding out, plaster in, trim on its ends, top and underside. */
const outsideWall = (siding: string): Look => ({ side: siding, inside: 'wall', edge: 'trim', top: 'trim', bottom: 'trim' });
const INSIDE_WALL: Look = { side: 'wall', edge: 'trim', top: 'trim', bottom: 'trim' };
const SLAB: Look = { side: 'trim', top: 'floor', bottom: 'ceiling' };
const CEILING: Look = { side: 'trim', top: 'ceiling', bottom: 'ceiling' };
const ROOF: Look = { side: 'trim', top: 'shingles', bottom: 'soffit' };

/** Yaw that looks from `p` toward the cul-de-sac centre. */
function faceCentre(x: number, z: number): number {
  return Math.atan2(x, z);
}

/** Yaw that looks along +x / -x / +z / -z. */
const LOOK = { east: -Math.PI / 2, west: Math.PI / 2, south: Math.PI, north: 0 } as const;

/** A house's own colours: its siding, its shutters' slats and their frames. */
interface Palette {
  readonly siding: string;
  readonly shutter: string;
  readonly shutterFrame: string;
}

const PALETTES = {
  north: { siding: 'north.siding', shutter: 'north.shutter', shutterFrame: 'north.shutter.frame' },
  south: { siding: 'south.siding', shutter: 'south.shutter', shutterFrame: 'south.shutter.frame' },
} as const satisfies Record<string, Palette>;

/**
 * Builds one house and its yard at distance `d` from the street axis, on the
 * side `s` (-1 north, +1 south), in that house's palette.
 */
class Side {
  readonly palette: Palette;

  constructor(
    readonly b: Builder,
    readonly s: -1 | 1,
  ) {
    this.palette = s === -1 ? PALETTES.north : PALETTES.south;
  }

  /** Paints what `fn` builds in `look`. */
  paint(look: Look | string, fn: () => void): void {
    this.b.paint(look, fn);
  }

  /**
   * Trim for a wall whose inside face looks toward `inside` (+1/-1 across its
   * thickness): frames and shutters outside, frames and baseboards inside.
   * An inside wall gets frames and baseboards on both faces.
   */
  trim(inside: 1 | -1 | 'both'): WallTrim[] {
    if (inside === 'both') return [1, -1].map((face) => ({ face: face as 1 | -1, frames: 'trim', baseboard: 'trim' }));
    return [
      { face: -inside as 1 | -1, frames: 'trim', shutters: this.palette.shutter, shutterFrame: this.palette.shutterFrame },
      { face: inside, frames: 'trim', baseboard: 'trim' },
    ];
  }

  z(d: number): number {
    return this.s * d;
  }

  /** Looking toward the street from this side's house (north house looks south). */
  get towardStreet(): number {
    return this.s === -1 ? LOOK.south : LOOK.north;
  }

  box(x0: number, y0: number, d0: number, x1: number, y1: number, d1: number, material: Material): Solid {
    return this.b.add([x0, y0, this.z(d0)], [x1, y1, this.z(d1)], material);
  }

  /** Options for a wall: its look, and which way its inside faces (in distance terms for wallX: toward larger d is +1). */
  #dress(look: Look | undefined, inside: 1 | -1 | 'both' | undefined, flip: boolean): { look?: Look; trim?: WallTrim[] } {
    if (!look) return {};
    const face = inside === undefined || inside === 'both' ? inside : flip ? ((inside * this.s) as 1 | -1) : inside;
    return { look, ...(face === undefined ? {} : { trim: this.trim(face) }) };
  }

  /** A wall running along x at distance d; `inside` is the side of it that is indoors (+1: toward larger d). Returns its full-height pieces, west to east. */
  wallX(d: number, x0: number, x1: number, bottom: number, height: number, material: Material, thickness: number, openings: readonly Opening[] = [], look?: Look, inside?: 1 | -1 | 'both'): Solid[] {
    return this.b.wall({ along: 'x', at: this.z(d), from: x0, to: x1, thickness, bottom, height, material, openings, ...this.#dress(look, inside, true) });
  }

  /** A wall running along z at x, from distance d0 to d1, with openings given in distances; `inside` is +1 toward +x. */
  wallD(x: number, d0: number, d1: number, bottom: number, height: number, material: Material, thickness: number, openings: readonly Opening[] = [], look?: Look, inside?: 1 | -1 | 'both'): Solid[] {
    const mapped = openings.map((o) => ({ ...o, from: Math.min(this.z(o.from), this.z(o.to)), to: Math.max(this.z(o.from), this.z(o.to)) }));
    return this.b.wall({ along: 'z', at: x, from: this.z(d0), to: this.z(d1), thickness, bottom, height, material, openings: mapped, ...this.#dress(look, inside, false) });
  }

  /**
   * White corner boards where an x wall ends at an outside corner: one on
   * its outside face (looking `out`, +1 toward larger d), one on its end.
   */
  corner(piece: Solid | undefined, end: 'west' | 'east', out: 1 | -1): void {
    if (!piece) return;
    const ex = end === 'east' ? 1 : -1;
    const xe = end === 'east' ? piece.max[0] : piece.min[0];
    const fo = out * this.s;
    const zf = fo > 0 ? piece.max[2] : piece.min[2];
    const zb = fo > 0 ? piece.min[2] : piece.max[2];
    const [y0, y1] = [piece.min[1], piece.max[1]];
    const sort = (a: number, b: number): [number, number] => (a < b ? [a, b] : [b, a]);
    const [fx0, fx1] = sort(xe - ex * 0.12, xe + ex * FRAME_PROUD);
    const [fz0, fz1] = sort(zf - fo * SINK, zf + fo * FRAME_PROUD);
    this.b.decorateBox(piece, [fx0, y0, fz0], [fx1, y1, fz1], 'trim');
    const [sx0, sx1] = sort(xe - ex * SINK, xe + ex * FRAME_PROUD);
    const [sz0, sz1] = sort(zb, zf + fo * FRAME_PROUD);
    this.b.decorateBox(piece, [sx0, y0, sz0], [sx1, y1, sz1], 'trim');
  }

  /**
   * A Blender model (an asset of the map's model file) drawn over the box from
   * (x0, y0, d0) to (x1, y1, d1), its origin at the box's bottom centre. The
   * assets are made for the north house; `mirror` turns one that is not
   * symmetric across z (its back toward larger d) about for the south house.
   */
  furnish(asset: string, x0: number, y0: number, d0: number, x1: number, y1: number, d1: number, material: Material, mirror = false): void {
    const yaw = mirror && this.s === 1 ? Math.PI : 0;
    this.b.model(asset, [(x0 + x1) / 2, y0, this.z((d0 + d1) / 2)], yaw, () => this.b.paint('underbody', () => this.box(x0, y0, d0, x1, y1, d1, material)));
  }

  rectD(x0: number, x1: number, d0: number, d1: number): Rect {
    const a = this.z(d0);
    const c = this.z(d1);
    return { x0, x1, z0: Math.min(a, c), z1: Math.max(a, c) };
  }
}

/** Where things are, per house, in distances from the street axis (shared by building, spawns, spots and measurements). */
const HOUSE = {
  /** Main block walls (centre lines) and the upper storey's west wall. */
  main: { x0: -8, x1: 6, d0: 14, d1: 31.75, upperX0: -2 },
  garage: { x0: -17, x1: -8, d0: 12.5, d1: 27.5, partition: 20 },
  stairs: { x0: -2 + OUTER / 2, x1: -0.8, d0: 16, d1: 21.6 },
  /** The upstairs front window ("the window"). */
  window: { x0: 0.5, x1: 4, sill: 0.6, top: 2.45 },
  frontDoor: { x0: 0.5 },
  porch: { x0: -1, x1: 5, d0: 12, top: 2.7 },
  deck: { x0: -7, x1: 2, d1: 35.25, stairsX0: -12.4 },
  /** Roof heights. */
  roof: { mainPeak: 7.0, denHigh: 4.0, garagePeak: 4.5, eave: 0.4 },
} as const;

/**
 * A deck's balustrade 1 m tall, across from `at` to `at` + 8 cm (an x for a
 * run along d, a distance for a run along x), along from `from` to `to`:
 * posts at the ends and at most 1.6 m apart, a top and a bottom rail, and
 * square spindles about 15 cm apart in each bay between the posts. The posts and rails stop players
 * and shots; the spindles stop shots only, and a hidden player clip closes
 * the gaps between them, so the deck's edge holds a player as the board wall
 * did while a shot or a look between the spindles goes through. Without a
 * `last` post the rails stop at the post of the run it meets at `to`.
 */
function balustrade(side: Side, along: 'x' | 'd', at: number, from: number, to: number, last = true): void {
  const T = 0.08;
  const top = UPPER_FLOOR + 1;
  const piece = (a0: number, y0: number, a1: number, y1: number, inset: number, blocks?: 'bullets'): void => {
    const [c0, c1] = [at + inset, at + T - inset];
    const [x0, d0, x1, d1] = along === 'x' ? [a0, c0, a1, c1] : [c0, a0, c1, a1];
    side.b.add([x0, y0, side.z(d0)], [x1, y1, side.z(d1)], 'wood', blocks ? { blocks } : {});
  };
  side.paint('trim', () => {
    const posts = Math.ceil((to - from) / 1.6 - 1e-9);
    const P = 0.1;
    // Where each post starts; without a last post the last bay runs to `to`.
    const at0 = Array.from({ length: posts + 1 }, (_, i) => Math.min(to - P, Math.max(from, from + ((to - from) * i) / posts - P / 2)));
    for (const a of last ? at0 : at0.slice(0, -1)) piece(a, UPPER_FLOOR, a + P, top + 0.04, -0.01);
    // The rails' ends stop inside the end posts, clear of their faces.
    const end = last ? to - 0.02 : to - 0.01;
    piece(from + 0.02, top - 0.06, end, top, -0.005);
    piece(from + 0.02, UPPER_FLOOR + 0.06, end, UPPER_FLOOR + 0.12, 0.015);
    const S = 0.04;
    for (let i = 0; i < posts; i++) {
      const b0 = at0[i]! + P;
      const b1 = i === posts - 1 && !last ? to : at0[i + 1]!;
      const n = Math.round((b1 - b0) / 0.15);
      for (let j = 1; j < n; j++) {
        const a = b0 + ((b1 - b0) * j) / n;
        piece(a - S / 2, UPPER_FLOOR + 0.12, a + S / 2, top - 0.06, 0.02, 'bullets');
      }
    }
  });
  const [x0, d0, x1, d1] = along === 'x' ? [from, at, to, at + T] : [at, from, at + T, to];
  const [z0, z1] = [side.z(d0), side.z(d1)].sort((p, q) => p - q) as [number, number];
  side.b.hidden.push(yawBox({ center: [(x0 + x1) / 2, UPPER_FLOOR + 0.5, (z0 + z1) / 2], size: [x1 - x0, 1, z1 - z0], yaw: 0, material: 'wood', blocks: 'players' }));
}

function buildHouse(side: Side): void {
  const { b } = side;
  const M = HOUSE.main;
  const G = HOUSE.garage;
  const h = OUTER / 2;
  const glass = (from: number, to: number, bottom = 0.9, top = 2.1): Opening => ({ from, to, bottom, top, pane: 'glass', paneLook: WINDOW, sash: 'trim' });
  const door = (from: number): Opening => ({ from, to: from + DOOR_W, bottom: 0, top: DOOR_H });

  const out = outsideWall(side.palette.siding);

  // Main block, ground floor (wood frame walls with siding).
  const front = side.wallX(M.d0, M.x0 - h, M.x1 + h, 0, UPPER_FLOOR, 'wood', OUTER, [glass(-6, -3.5), door(HOUSE.frontDoor.x0), glass(3, 5)], out, 1);
  const back = side.wallX(M.d1, M.x0 - h, M.x1 + h, 0, UPPER_FLOOR, 'wood', OUTER, [door(-4), glass(1, 4, 1.0)], out, -1);
  const east = side.wallD(M.x1, M.d0 + h, M.d1 - h, 0, UPPER_FLOOR, 'wood', OUTER, [glass(17, 19.5), glass(26, 28)], out, -1);
  const west = side.wallD(M.x0, M.d0 + h, M.d1 - h, 0, UPPER_FLOOR, 'wood', OUTER, [door(16), door(25), glass(29, 30.5)], out, 1);
  side.corner(front[0], 'west', -1);
  side.corner(front.at(-1), 'east', -1);
  side.corner(back[0], 'west', 1);
  side.corner(back.at(-1), 'east', 1);

  // Concrete foundation plinths & water-table drip caps wrapping the lower 34 cm of every exterior ground-floor wall.
  const plinth = (pieces: readonly Solid[], axis: 'x' | 'z', outDir: 1 | -1) => {
    const face = axis === 'x' ? outDir * side.s : outDir;
    for (const p of pieces) {
      if (p.min[1] > 0.05) continue;
      if (axis === 'x') {
        const zf = face > 0 ? p.max[2] : p.min[2];
        const z0 = Math.min(zf - face * SINK, zf + face * 0.034);
        const z1 = Math.max(zf - face * SINK, zf + face * 0.034);
        const c0 = Math.min(zf - face * SINK, zf + face * 0.042);
        const c1 = Math.max(zf - face * SINK, zf + face * 0.042);
        b.decorateBox(p, [p.min[0] - 0.02, 0.002, z0], [p.max[0] + 0.02, 0.34, z1], 'foundation');
        b.decorateBox(p, [p.min[0] - 0.025, 0.31, c0], [p.max[0] + 0.025, 0.365, c1], 'foundation.cap');
      } else {
        const xf = face > 0 ? p.max[0] : p.min[0];
        const x0 = Math.min(xf - face * SINK, xf + face * 0.034);
        const x1 = Math.max(xf - face * SINK, xf + face * 0.034);
        const c0 = Math.min(xf - face * SINK, xf + face * 0.042);
        const c1 = Math.max(xf - face * SINK, xf + face * 0.042);
        b.decorateBox(p, [x0, 0.002, p.min[2] - 0.02], [x1, 0.34, p.max[2] + 0.02], 'foundation');
        b.decorateBox(p, [c0, 0.31, p.min[2] - 0.025], [c1, 0.365, p.max[2] + 0.025], 'foundation.cap');
      }
    }
  };
  plinth(front, 'x', -1);
  plinth(back, 'x', 1);
  plinth(east, 'z', 1);
  plinth(west, 'z', -1);

  // Recessed dark shadow-reveal doorway jamb trim on exterior front & back entries (visual-only within 3 cm of jamb solids).
  const doorReveal = (left: Solid | undefined, right: Solid | undefined) => {
    if (left) {
      b.decorateBox(left, [left.max[0] - 0.012, 0.01, left.min[2] + 0.025], [left.max[0] + 0.028, DOOR_H - 0.02, left.max[2] - 0.025], 'door.recess');
    }
    if (right) {
      b.decorateBox(right, [right.min[0] - 0.028, 0.01, right.min[2] + 0.025], [right.min[0] + 0.012, DOOR_H - 0.02, right.max[2] - 0.025], 'door.recess');
    }
  };
  doorReveal(front[1], front[2]);
  doorReveal(back[0], back[1]);

  // Inside stairs to the upper floor, climbing away from the street: painted risers, wooden treads, and a side plastered
  // like the room's walls (each step's long faces are its `edge`); in trim paint the side was a flat off-white sawtooth.
  const S = HOUSE.stairs;
  let steps: Solid[] = [];
  side.paint({ side: 'trim', edge: 'wall', top: 'floor' }, () => (steps = b.stairs({ along: 'z', from: side.z(S.d0), to: side.z(S.d1), across: [S.x0, S.x1], bottom: 0, top: UPPER_FLOOR, material: 'wood' })));
  // A painted skirt board along the open side, cut to the steps: without it the plastered side melts into the wall behind.
  for (const step of steps) b.decorateBox(step, [S.x1 - SINK, step.max[1] - 0.1, step.min[2]], [S.x1 + 0.012, step.max[1], step.max[2]], 'trim');

  // Upper floor: a slab over the two-storey part with the stairwell left open, and the den's ceiling beside it.
  const slab = UPPER_FLOOR - 0.2;
  side.paint(SLAB, () => {
    side.box(S.x1, slab, M.d0 + h, M.x1 - h, UPPER_FLOOR, M.d1 - h, 'wood');
    side.box(M.upperX0, slab, M.d0 + h, S.x1, UPPER_FLOOR, S.d0, 'wood');
    side.box(M.upperX0, slab, S.d1, S.x1, UPPER_FLOOR, M.d1 - h, 'wood');
  });
  side.paint(CEILING, () => side.box(M.x0 + h, slab, M.d0 + h, M.upperX0, UPPER_FLOOR, M.d1 - h, 'plaster'));
  // Railing round the stairwell.
  side.paint('trim', () => {
    side.box(S.x1, UPPER_FLOOR, S.d0, S.x1 + 0.08, UPPER_FLOOR + 1, S.d1, 'wood');
    side.box(S.x0, UPPER_FLOOR, S.d0, S.x1, UPPER_FLOOR + 1, S.d0 + 0.08, 'wood');
  });

  // Upper storey walls, the front window open to the street.
  const upper = UPPER_TOP - UPPER_FLOOR;
  const W = HOUSE.window;
  const upperFront = side.wallX(M.d0, M.upperX0 - h, M.x1 + h, UPPER_FLOOR, upper, 'wood', OUTER, [{ from: W.x0, to: W.x1, bottom: W.sill, top: W.top }], out, 1);
  const upperBack = side.wallX(M.d1, M.upperX0 - h, M.x1 + h, UPPER_FLOOR, upper, 'wood', OUTER, [door(0), glass(3, 5)], out, -1);
  side.wallD(M.x1, M.d0 + h, M.d1 - h, UPPER_FLOOR, upper, 'wood', OUTER, [glass(18, 20)], out, -1);
  side.wallD(M.upperX0, M.d0 + h, M.d1 - h, UPPER_FLOOR, upper, 'wood', OUTER, [], out, 1);
  side.corner(upperFront[0], 'west', -1);
  side.corner(upperFront.at(-1), 'east', -1);
  side.corner(upperBack[0], 'west', 1);
  side.corner(upperBack.at(-1), 'east', 1);
  // Partitions stop under the ceiling slabs.
  side.wallX(24, M.upperX0 + h, M.x1 - h, UPPER_FLOOR, upper - 0.2, 'plaster', INNER, [door(3)], INSIDE_WALL, 'both');
  side.paint(CEILING, () => side.box(M.upperX0 + h, UPPER_TOP - 0.2, M.d0 + h, M.x1 - h, UPPER_TOP, M.d1 - h, 'plaster'));

  // Garage block: the garage at the front, open to the driveway, and a utility room behind it.
  const garageFront = side.wallX(G.d0, G.x0 - h, G.x1 + h, 0, UPPER_FLOOR, 'wood', OUTER, [{ from: -15.5, to: -9.5, bottom: 0, top: 2.4 }], out, 1);
  const garageBack = side.wallX(G.d1, G.x0 - h, G.x1 - h, 0, UPPER_FLOOR, 'wood', OUTER, [door(-12)], out, -1);
  const garageWest = side.wallD(G.x0, G.d0 + h, G.d1 - h, 0, UPPER_FLOOR, 'wood', OUTER, [glass(23, 24.5)], out, 1);
  const garageEast = side.wallD(G.x1, G.d0 + h, M.d0 - h, 0, UPPER_FLOOR, 'wood', OUTER, [], out, -1);
  plinth(garageFront, 'x', -1);
  plinth(garageBack, 'x', 1);
  plinth(garageWest, 'z', -1);
  plinth(garageEast, 'z', 1);
  side.corner(garageFront[0], 'west', -1);
  side.corner(garageFront.at(-1), 'east', -1);
  side.corner(garageBack[0], 'west', 1);
  side.wallX(G.partition, G.x0 + h, G.x1 - h, 0, slab, 'plaster', INNER, [door(-14)], INSIDE_WALL, 'both');
  side.paint(CEILING, () => side.box(G.x0 + h, slab, G.d0 + h, G.x1 - h, UPPER_FLOOR, G.d1 - h, 'plaster'));

  // Roofs: the two-storey gable, the den's lean-to against it and the garage's gable across it.
  const R = HOUSE.roof;
  const eave = R.eave;
  const roofLooks = { looks: { roof: ROOF, gable: out } };
  const [mz0, mz1] = [side.z(M.d0 - h - eave), side.z(M.d1 + h + eave)].sort((p, q) => p - q) as [number, number];
  b.gableRoof({
    x0: M.upperX0 - h - eave,
    x1: M.x1 + h + eave,
    z0: mz0,
    z1: mz1,
    ridge: 'z',
    base: UPPER_TOP,
    eave: UPPER_TOP,
    peak: R.mainPeak,
    material: 'wood',
    gables: { at: [side.z(M.d0), side.z(M.d1)], thickness: OUTER, material: 'wood', overhang: eave },
    ...roofLooks,
  });
  const [dz0, dz1] = [side.z(M.d0 - h - eave), side.z(M.d1 + h)].sort((p, q) => p - q) as [number, number];
  side.paint(ROOF, () => b.slope({ from: [M.x0 - h, 0], to: [M.upperX0 - h, 0], along: 'x', across: [dz0, dz1], base: UPPER_FLOOR, low: UPPER_FLOOR, high: R.denHigh, material: 'wood' }));
  // The lean-to's two ends closed in siding over the front and back walls, in bands under the slope.
  const leanRun = M.upperX0 - M.x0;
  const under = SLOPE_THICKNESS / Math.cos(Math.atan2(R.denHigh - UPPER_FLOOR, leanRun));
  side.paint(out, () => {
    for (let y = UPPER_FLOOR; y < R.denHigh - 1e-6; y += 0.1) {
      const x0 = M.x0 - h + ((y + 0.1 + under - UPPER_FLOOR) / (R.denHigh - UPPER_FLOOR)) * leanRun;
      if (x0 > M.upperX0 - h - 0.02) break;
      for (const d of [M.d0, M.d1]) side.box(Math.max(M.x0 - h, x0), y, d - h, M.upperX0 - h, y + 0.1, d + h, 'wood');
    }
  });
  const [gz0, gz1] = [side.z(G.d0 - h - eave), side.z(G.d1 + h + eave)].sort((p, q) => p - q) as [number, number];
  b.gableRoof({
    x0: G.x0 - h - eave,
    x1: G.x1 - h,
    z0: gz0,
    z1: gz1,
    ridge: 'x',
    base: UPPER_FLOOR,
    eave: UPPER_FLOOR,
    peak: R.garagePeak,
    material: 'wood',
    gables: { at: [G.x0, G.x1], thickness: OUTER, material: 'wood', overhang: eave },
    ...roofLooks,
  });

  // Front porch: a flat roof on two posts over the front door, climbable from the planter beside it.
  const P = HOUSE.porch;
  side.paint({ side: 'trim', top: 'roof.flat', bottom: 'soffit' }, () => side.box(P.x0, P.top - 0.15, P.d0, P.x1, P.top, M.d0 - h, 'wood'));
  side.paint('trim', () => {
    side.box(P.x0, 0, P.d0, P.x0 + 0.15, P.top - 0.15, P.d0 + 0.15, 'wood');
    side.box(P.x1 - 0.15, 0, P.d0, P.x1, P.top - 0.15, P.d0 + 0.15, 'wood');
  });
  side.paint({ side: 'brick', top: 'soil' }, () => {
    const p1 = side.box(3, 0, 10.8, 4.6, 0.8, 11.9, 'brick');
    const p2 = side.box(-4.75, 0, 12.2, -1.6, 0.6, 13.6, 'brick');
    // Concrete coping caps & base trim grounding the brick planters into the yard.
    for (const planter of [p1, p2]) {
      b.decorateBox(planter, [planter.min[0] - 0.035, planter.max[1] - 0.06, planter.min[2] - 0.035], [planter.max[0] + 0.035, planter.max[1] + 0.035, planter.max[2] + 0.035], 'foundation.cap');
      b.decorateBox(planter, [planter.min[0] - 0.025, 0.002, planter.min[2] - 0.025], [planter.max[0] + 0.025, 0.09, planter.max[2] + 0.025], 'foundation');
    }
  });

  // Back deck at the upper floor, with outdoor stairs up from the yard.
  const D = HOUSE.deck;
  const deckD0 = M.d1 + h;
  side.paint({ side: 'trim', top: 'deck', bottom: 'deck' }, () => side.box(D.x0, slab, deckD0, D.x1, UPPER_FLOOR, D.d1, 'wood'));
  side.paint('trim', () => {
    for (const x of [D.x0, -2.6, D.x1 - 0.15]) side.box(x, 0, D.d1 - 0.15, x + 0.15, slab, D.d1, 'wood');
  });
  // An open balustrade round the deck: a solid board wall there read as a slab from the yard (review 2026-11-12f).
  balustrade(side, 'x', D.d1 - 0.08, D.x0, D.x1 + 0.01);
  balustrade(side, 'd', D.x1 - 0.08, deckD0, D.d1 - 0.08, false);
  balustrade(side, 'd', D.x0, deckD0, D.d1 - 1.4);
  const [sz0, sz1] = [side.z(D.d1 - 1.4), side.z(D.d1)].sort((p, q) => p - q) as [number, number];
  // An open timber flight in the deck's boards: boxed in to the ground it read as a dark sawtooth slab across the yard (review 2026-11-12d).
  side.paint('deck', () => b.openStairs({ along: 'x', from: D.stairsX0, to: D.x0, across: [sz0, sz1], bottom: 0, top: UPPER_FLOOR, material: 'wood', rail: 'trim' }));

  // Furniture (modelled): cover inside, gaps either a body wide or closed.
  side.furnish('sofa', 2, 0, 21, 5, 0.85, 22, 'wood', true);
  side.furnish('counter', 5, 0, 25, M.x1 - h, 0.9, 30, 'wood'); // kitchen counter
  side.furnish('island', 1, 0, 27, 3.5, 0.9, 28.2, 'wood'); // kitchen island
  side.furnish('den-table', -6, 0, 18, -4, 0.75, 19.5, 'wood');
  side.furnish('workbench', G.x0 + h, 0, 14, -16.2, 0.9, 18, 'wood');
  side.furnish('bed', 4, UPPER_FLOOR, 15, M.x1 - h, UPPER_FLOOR + 0.6, 17, 'wood'); // front bedroom
  side.furnish('bed-large', 3.5, UPPER_FLOOR, 27, M.x1 - h, UPPER_FLOOR + 0.6, 29.5, 'wood'); // back bedroom
  side.furnish('dresser', -1.5, UPPER_FLOOR, 22.9, 0, UPPER_FLOOR + 1.2, 23.9, 'wood', true);

  // Living-room coffee table & kitchen upper wall shelf (batched static geometry, clear of all doorways & spawns).
  side.paint('table', () => {
    const coffee = side.box(2.35, 0, 18.85, 4.65, 0.42, 19.65, 'wood');
    b.decorateBox(coffee, [2.75, 0.42, Math.min(side.z(19.0), side.z(19.5))], [3.55, 0.455, Math.max(side.z(19.0), side.z(19.5))], 'trim');
    const shelf = side.box(5.48, 1.66, 25.3, M.x1 - h - 0.01, 1.94, 29.7, 'wood');
    // Subtle warm under-cabinet practical strip above the kitchen counter.
    b.decorateBox(shelf, [5.56, 1.62, Math.min(side.z(25.8), side.z(29.2))], [5.78, 1.66, Math.max(side.z(25.8), side.z(29.2))], 'lamp.warm');
  });

  // Upstairs radio desk (tabletop + side legs + lower shelf) with vintage radio & warm glowing practical lamp.
  side.paint('table', () => {
    side.box(-1.88, UPPER_FLOOR + 0.72, 25.2, -1.18, UPPER_FLOOR + 0.78, 27.2, 'wood');
    side.box(-1.86, UPPER_FLOOR, 25.24, -1.2, UPPER_FLOOR + 0.72, 25.34, 'wood');
    side.box(-1.86, UPPER_FLOOR, 27.06, -1.2, UPPER_FLOOR + 0.72, 27.16, 'wood');
    side.box(-1.84, UPPER_FLOOR + 0.22, 25.34, -1.32, UPPER_FLOOR + 0.27, 27.06, 'wood');
  });
  side.paint('radio.chassis', () => {
    side.box(-1.82, UPPER_FLOOR + 0.78, 25.55, -1.42, UPPER_FLOOR + 1.06, 26.25, 'metal');
    side.box(-1.62, UPPER_FLOOR + 0.78, 26.67, -1.54, UPPER_FLOOR + 1.04, 26.73, 'metal');
  });
  side.paint('lamp.warm', () => {
    side.box(-1.42, UPPER_FLOOR + 0.86, 25.63, -1.4, UPPER_FLOOR + 0.98, 26.17, 'plastic');
    side.box(-1.72, UPPER_FLOOR + 1.02, 26.55, -1.44, UPPER_FLOOR + 1.24, 26.85, 'plastic');
  });

  // The yard: an air-conditioning unit behind the garage (a step up to its roof) and a raised bed along the east side.
  side.furnish('ac-unit', -15.5, 0, G.d1 + h, -14.5, 1.2, G.d1 + h + 1, 'metal');
  side.paint({ side: 'deck', top: 'soil' }, () => {
    const bed = side.box(6.2, 0, 17, 7.6, 0.3, 29, 'dirt');
    b.decorateBox(bed, [bed.min[0] - 0.03, bed.max[1] - 0.05, bed.min[2] - 0.03], [bed.max[0] + 0.03, bed.max[1] + 0.03, bed.max[2] + 0.03], 'curb');
  });
}

/** The asphalt cul-de-sac: strips across z that stay inside the circle, the middle ones running on down the street. */
function circleStrips(): Rect[] {
  const strips: Rect[] = [];
  const step = 0.1;
  for (let z0 = -CIRCLE_R; z0 < CIRCLE_R - 1e-9; z0 += step) {
    const z1 = z0 + step;
    const m = Math.max(Math.abs(z0), Math.abs(z1));
    const w = Math.sqrt(Math.max(0, CIRCLE_R * CIRCLE_R - m * m));
    if (w < 0.05) continue;
    strips.push({ x0: -w, x1: z0 >= -STREET_HALF - 1e-9 && z1 <= STREET_HALF + 1e-9 ? 90 : w, z0, z1 });
  }
  return strips;
}

function buildGround(b: Builder, sides: readonly Side[]): void {
  const layers: { rect: Rect; material: Material; look?: string }[] = [];
  for (const side of sides) {
    const M = HOUSE.main;
    const G = HOUSE.garage;
    // Subtle darkened interior-threshold sill plates at the front, back, and garage rear doorways.
    layers.push({ rect: side.rectD(HOUSE.frontDoor.x0 - 0.05, HOUSE.frontDoor.x0 + DOOR_W + 0.05, M.d0 - 0.28, M.d0 + 0.42), material: 'concrete', look: 'door.threshold' });
    layers.push({ rect: side.rectD(-4.05, -4 + DOOR_W + 0.05, M.d1 - 0.42, M.d1 + 0.28), material: 'concrete', look: 'door.threshold' });
    layers.push({ rect: side.rectD(-12.05, -12 + DOOR_W + 0.05, G.d1 - 0.36, G.d1 + 0.24), material: 'concrete', look: 'door.threshold' });
    layers.push({ rect: side.rectD(M.x0 - OUTER / 2, M.x1 + OUTER / 2, M.d0 - OUTER / 2, M.d1 + OUTER / 2), material: 'wood' });
    layers.push({ rect: side.rectD(G.x0 - OUTER / 2, G.x1 + OUTER / 2, G.d0 - OUTER / 2, G.d1 + OUTER / 2), material: 'concrete', look: 'garage.floor' });
  }
  for (const rect of circleStrips()) layers.push({ rect, material: 'asphalt' });
  for (const side of sides) {
    layers.push({ rect: side.rectD(HOUSE.porch.x0, HOUSE.porch.x1, HOUSE.porch.d0, HOUSE.main.d0), material: 'concrete' });
    layers.push({ rect: side.rectD(0, 2, CIRCLE_R, HOUSE.porch.d0), material: 'concrete' }); // front walk
    layers.push({ rect: side.rectD(-15.5, -9.5, 3.5, HOUSE.garage.d0), material: 'concrete' }); // driveway
    layers.push({ rect: side.rectD(8, 90, STREET_HALF, STREET_HALF + 1.5), material: 'concrete' }); // sidewalk
    // Concrete stair landing pads and back-door aprons so outdoor stairs and doorways sit on poured slabs instead of bare grass.
    layers.push({ rect: side.rectD(-13.8, -11.6, 33.6, 35.6), material: 'concrete' }); // back deck stair landing pad
    layers.push({ rect: side.rectD(-4.6, -2.2, HOUSE.main.d1 + OUTER / 2, 33.5), material: 'concrete' }); // back door landing pad
    layers.push({ rect: side.rectD(-12.8, -10.2, HOUSE.garage.d1 + OUTER / 2, 29.1), material: 'concrete' }); // garage back door pad
  }
  layers.push({ rect: LAWN, material: 'grass' });
  layers.push({ rect: { x0: -90, x1: 90, z0: -90, z1: 90 }, material: 'sand' });
  for (const { rect, material, look: own } of groundTiles(layers)) {
    const look = own ?? GROUND[material];
    b.add([rect.x0, -0.5, rect.z0], [rect.x1, 0, rect.z1], material, look ? { look } : {});
  }
  // Low concrete walkway & porch edging curbs (walkable without a step, like the cul-de-sac curb).
  for (const side of sides) {
    side.paint('curb', () => {
      // Front walkway side curbs
      side.box(-0.14, 0, 8.95, 0, CURB_H, HOUSE.porch.d0, 'concrete');
      side.box(2.0, 0, 8.95, 2.14, CURB_H, HOUSE.porch.d0, 'concrete');
      // Front porch front apron border curb (flanking the walk and clear of the brick planter at x=3..4.6, d=10.8..11.9)
      side.box(HOUSE.porch.x0, 0, HOUSE.porch.d0 - 0.14, -0.14, CURB_H, HOUSE.porch.d0, 'concrete');
      side.box(2.14, 0, HOUSE.porch.d0 - 0.14, 2.98, CURB_H, HOUSE.porch.d0, 'concrete');
      side.box(4.62, 0, HOUSE.porch.d0 - 0.14, HOUSE.porch.x1, CURB_H, HOUSE.porch.d0, 'concrete');
      // Driveway edge curbs
      side.box(-15.64, 0, 8.4, -15.5, CURB_H, HOUSE.garage.d0 - OUTER / 2, 'concrete');
      side.box(-9.5, 0, 8.4, -9.36, CURB_H, HOUSE.garage.d0 - OUTER / 2, 'concrete');
    });
  }
  // A low curb round the cul-de-sac, over the asphalt strips' stepped ends, open where the street leaves.
  const n = 64;
  const r = CIRCLE_R - 0.05;
  const length = 2 * r * Math.tan(Math.PI / n) + 0.02;
  for (let i = 0; i < n; i++) {
    const a = ((i + 0.5) / n) * Math.PI * 2;
    const x = Math.cos(a) * r;
    const z = Math.sin(a) * r;
    if (x > 0 && Math.abs(z) < STREET_HALF + 0.3) continue;
    b.turned([x, CURB_H / 2, z], [0.3, CURB_H, length], -a, 'concrete');
  }
}

/** The cul-de-sac's curb height: low enough to walk over without a step. */
const CURB_H = 0.06;

/** One box of a vehicle (or a mannequin): from `from` to `to` along its length, `width` across and `height` up from `bottom`. */
interface Part {
  readonly from: number;
  readonly to: number;
  readonly width: number;
  readonly height: number;
  readonly bottom?: number;
  readonly material: Material;
  readonly look: Look | string;
}

/**
 * Something built in its own frame, turned `yaw` about a centre on the
 * ground: positions along it (a), up (y) and across to its left (c). The
 * vehicles, the boat and the mannequins collide as boxes laid out this way.
 */
class Frame {
  readonly #c: readonly [number, number];
  readonly #u: readonly [number, number];
  readonly #v: readonly [number, number];

  constructor(
    readonly b: Builder,
    center: readonly [number, number],
    readonly yaw: number,
  ) {
    this.#c = center;
    this.#u = [Math.cos(yaw), -Math.sin(yaw)];
    this.#v = [Math.sin(yaw), Math.cos(yaw)];
  }

  /** The world point `a` along, `y` up and `c` across. */
  at(a: number, y: number, c: number): Vec3 {
    return [this.#c[0] + this.#u[0] * a + this.#v[0] * c, y, this.#c[1] + this.#u[1] * a + this.#v[1] * c];
  }

  part(p: Part): Solid {
    const bottom = p.bottom ?? 0;
    return this.b.turned(this.at((p.from + p.to) / 2, bottom + p.height / 2, 0), [p.to - p.from, p.height, p.width], this.yaw, p.material, p.look);
  }
}

const BUS = { center: [5.4, 2.2] as const, yaw: 0.28, length: 12.2 };

/**
 * The cul-de-sac's vehicles: a school bus, a moving van, a pickup and a
 * station wagon, all original designs, modelled in Blender
 * (tools/map/survival-town.py) over the boxes they collide as.
 */
function buildStreet(b: Builder): void {
  const vehicle = (asset: string, center: readonly [number, number], yaw: number, parts: readonly Omit<Part, 'look'>[]) => {
    const f = new Frame(b, center, yaw);
    b.model(asset, [center[0], 0, center[1]], yaw, () => {
      for (const p of parts) f.part({ ...p, look: 'underbody' });
    });
  };
  // The school bus, nose to the east: body and engine hood.
  const half = BUS.length / 2;
  vehicle('bus', BUS.center, BUS.yaw, [
    { from: -half, to: half - 1.8, width: 2.5, height: 3.1, material: 'sheetMetal' },
    { from: half - 1.8, to: half, width: 2.2, height: 1.45, material: 'metal' },
  ]);
  // The moving van, its cab toward the pickup: box, cab and hood.
  vehicle('van', [-6.3, -3.0], 0.05, [
    { from: -4.2, to: 1.8, width: 2.5, height: 3.4, material: 'sheetMetal' },
    { from: 1.8, to: 3.6, width: 2.3, height: 2.3, material: 'metal' },
    { from: 3.6, to: 4.4, width: 2.0, height: 1.3, material: 'metal' },
  ]);
  // The pickup truck: bed, cab and hood.
  vehicle('pickup', [2.2, -3.6], -0.1, [
    { from: -2.7, to: -0.4, width: 2.0, height: 1.0, material: 'sheetMetal' },
    { from: -0.4, to: 1.3, width: 2.0, height: 1.8, material: 'metal' },
    { from: 1.3, to: 2.7, width: 1.9, height: 1.15, material: 'metal' },
  ]);
  // A woody station wagon parked across the street end: the body, and the glasshouse back from the windscreen.
  vehicle('wagon', [15.75, -0.75], Math.PI / 2 + 0.06, [
    { from: -2.4, to: 2.4, width: 1.9, height: 0.95, material: 'sheetMetal' },
    { from: -2.4, to: 1.05, width: 1.8, height: 0.5, bottom: 0.95, material: 'glass' },
  ]);
}

function buildYards(b: Builder): void {
  const north = new Side(b, -1);
  const south = new Side(b, 1);
  // North yard: a garden shed by the back fence and a picnic table.
  north.furnish('shed', -5, 0, 48, -1, 2.4, 50.5, 'wood');
  north.furnish('picnic-table', -11, 0, 44.5, -9, 0.75, 45.5, 'wood');
  // South yard: a boat on its trailer, along the west fence, and its own picnic table.
  const boat = new Frame(b, [-20.4, 36], 1.33);
  b.model('boat', [-20.4, 0, 36], 1.33, () => {
    boat.part({ from: -2.5, to: 2.5, width: 2.0, height: 0.5, material: 'metal', look: 'trailer' });
    boat.part({ from: -2.4, to: 2.4, width: 1.9, height: 1.1, bottom: 0.5, material: 'wood', look: 'boat.hull' });
  });
  south.furnish('picnic-table', -11, 0, 44.5, -9, 0.75, 45.5, 'wood');
}

/**
 * Picket fences just inside the whole playable edge, with posts at the
 * corners and every few metres: round both houses and yards from the street
 * end's barricade on one side to the barricade on the other. The boundary
 * stands just in front of them, so they can't be climbed onto.
 */
function buildFences(b: Builder): void {
  const inner = PLAY_AREA.map((_, i) => insetVertex(PLAY_AREA, i, FENCE_INSET));
  // The two ends meet the barricade across the street end.
  inner[0] = [BARRICADE_X, inner[0]![1]];
  inner[inner.length - 1] = [BARRICADE_X, inner.at(-1)![1]];
  const posts: (readonly [number, number])[] = [inner[0]!];
  for (let i = 0; i < inner.length - 1; i++) {
    const [ax, az] = inner[i]!;
    const [bx, bz] = inner[i + 1]!;
    const len = Math.hypot(bx - ax, bz - az);
    const yaw = Math.atan2(-(bz - az), bx - ax);
    // Panels between posts at most 4 m apart.
    const n = Math.ceil(len / 4);
    for (let k = 0; k < n; k++) {
      const p = [ax + ((bx - ax) * k) / n, az + ((bz - az) * k) / n] as const;
      const q = [ax + ((bx - ax) * (k + 1)) / n, az + ((bz - az) * (k + 1)) / n] as const;
      b.turned([(p[0] + q[0]) / 2, 0.5, (p[1] + q[1]) / 2], [len / n - 0.14, 1.0, FENCE_T], yaw, 'wood', { side: 'fence', top: 'trim' });
      posts.push(q);
    }
  }
  for (const [x, z] of posts) b.add([x - POST_HALF, 0, z - POST_HALF], [x + POST_HALF, 1.1, z + POST_HALF], 'wood', { look: 'trim' });
}

/**
 * The barricade closing the street end: striped road barricades on posts
 * from fence to fence, across the lawns, sidewalks and the road, with a
 * "road closed" board over the middle.
 */
function buildBarricade(b: Builder): Label[] {
  const x = BARRICADE_X;
  // Clear of the fences' end posts.
  const span = 7.95;
  const sections = 7;
  const w = (2 * span) / sections;
  const rails = [0.3, 0.7, 1.1];
  const rail = { h: 0.22 };
  const stripe = 0.3;
  for (let i = 0; i < sections; i++) {
    const z0 = -span + i * w;
    const z1 = z0 + w;
    const middle = i === (sections - 1) / 2;
    // A post at each end, inside the fence's end post at the edges, the middle pair carrying the board.
    for (const z of [z0 + 0.12, z1 - 0.2]) b.add([x - 0.04, 0, z], [x + 0.04, middle ? 2.2 : 1.4, z + 0.08], 'metal', { look: 'site.steel' });
    for (const y of rails) {
      const r = b.add([BARRICADE_FACE, y, z0 + 0.04], [x - 0.04, y + rail.h, z1 - 0.04], 'wood', { look: 'barricade.white' });
      // Orange bands across the town-facing side, alternating with the white.
      // Each band wraps a hair over the rail's top and bottom, so no face shares the rail's plane.
      const face = BARRICADE_FACE;
      for (let z = z0 + 0.04 + stripe / 2; z + stripe <= z1 - 0.04 + 1e-6; z += 2 * stripe) {
        b.decorateBox(r, [face - 0.012, y - 0.003, z], [face + SINK, y + rail.h + 0.003, z + stripe], 'barricade.orange');
      }
    }
    if (middle) b.add([BARRICADE_FACE, 1.55, z0 + 0.04], [x - 0.04, 2.15, z1 - 0.04], 'wood', { look: 'barricade.white' });
  }
  return [{ text: 'ROAD CLOSED', position: [BARRICADE_FACE - 0.006, 1.85, 0], yaw: -Math.PI / 2, size: 0.38 }];
}

/** Mannequin heads are props named like this, numbered from 0. */
export const MANNEQUIN_HEAD = 'mannequin-head-';

/** How many outfits the mannequins' models come in (tools/map/survival-town.py: `mannequin-0`...). */
const OUTFITS = 4;

/**
 * A shop-window mannequin standing at (x, z) on a floor at `floor`, facing
 * `yaw`: legs and a torso that collide, modelled with arms and a neck in one
 * of the outfits, and a head that is a prop (bullets pass through it and
 * knock it off).
 */
function mannequin(b: Builder, x: number, z: number, floor: number, yaw: number, outfit: number, id: string): void {
  const f = new Frame(b, [x, z], yaw);
  b.model(`mannequin-${outfit % OUTFITS}`, [x, floor, z], yaw, () => {
    f.part({ from: -0.17, to: 0.17, width: 0.22, height: 0.86, bottom: floor, material: 'plastic', look: 'mannequin' });
    f.part({ from: -0.23, to: 0.23, width: 0.26, height: 0.56, bottom: floor + 0.86, material: 'plastic', look: 'mannequin' });
  });
  b.add([x - 0.105, floor + 1.45, z - 0.115], [x + 0.105, floor + 1.72, z + 0.115], 'plastic', { prop: id, look: 'mannequin' });
}

/**
 * The mannequins, after the original's: on both front lawns and in both back
 * yards, in the living rooms, kitchens and front bedrooms, and two out by the
 * vehicles. (x, distance from the street axis, floor, indoors).
 */
const HOUSE_MANNEQUINS: readonly (readonly [number, number, number, boolean])[] = [
  [-7, 10.2, 0, false],
  [6.6, 10, 0, false],
  [5.2, 19.4, 0, true],
  [2.2, 30.9, 0, true],
  [-1.3, 15, UPPER_FLOOR, true],
  [-19.5, 31, 0, false],
  [1.5, 36.6, 0, false],
];

function buildMannequins(b: Builder, sides: readonly Side[]): void {
  let n = 0;
  for (const side of sides) {
    for (const [x, d, floor, indoors] of HOUSE_MANNEQUINS) {
      const z = side.z(d);
      mannequin(b, x, z, floor, indoors ? side.towardStreet : faceCentre(x, z), n, `${MANNEQUIN_HEAD}${n}`);
      n++;
    }
  }
  for (const [x, z] of [
    [-1.5, -6],
    [8.6, 4.7],
  ] as const) {
    mannequin(b, x, z, 0, faceCentre(x, z), n, `${MANNEQUIN_HEAD}${n}`);
    n++;
  }
}

/**
 * The population sign at the town's entrance, facing down the street: a
 * board on two posts. Returns where its live display goes (the board's front
 * face).
 */
function buildSign(b: Builder): NonNullable<MapDefinition['populationSign']> {
  const [x0, x1] = [11.4, 14.6];
  const [y0, y1] = [1.15, 2.55];
  const [z0, z1] = [-7.27, -7.17];
  b.add([x0, y0, z0], [x1, y1, z1], 'wood', { look: { side: 'sign.board', edge: 'sign.post', top: 'sign.post', bottom: 'sign.post' } });
  for (const x of [x0 + 0.15, x1 - 0.3]) b.add([x, 0, z0 - 0.13], [x + 0.15, y1 + 0.1, z0], 'wood', { look: 'sign.post' });
  return { center: [(x0 + x1) / 2, (y0 + y1) / 2, z1], yaw: 0, width: x1 - x0 - 0.2, height: y1 - y0 - 0.2 };
}

/** Where the end-of-match bomb goes off, out on the range east-north-east of town. */
const GROUND_ZERO: Vec3 = [420, 0, -160];
/** Stencil paint: lamp black for the structure numbers, the site's red oxide for the survey marks. */
const STENCIL_BLACK = 0x2a2623;
const STENCIL_RED = 0x8e3624;

/** A face's bearing (whole degrees, north is -z) and distance (feet, to the nearest ten) to ground zero. */
function toGroundZero(x: number, z: number): { bearing: string; feet: string } {
  const dx = GROUND_ZERO[0] - x;
  const dz = GROUND_ZERO[2] - z;
  const bearing = Math.round(((Math.atan2(dx, -dz) * 180) / Math.PI + 360) % 360);
  const feet = Math.round((Math.hypot(dx, dz) * 3.2808) / 10) * 10;
  return { bearing: `GZ ${String(bearing).padStart(3, '0')}°`, feet: `${feet.toLocaleString('en-US')} FT` };
}

/**
 * Each house marked up as a test structure, in stencil on the two faces players see most: on the street front, its number
 * over the garage door and its bearing and distance to ground zero beside the upstairs window; on the back, facing the
 * spawn behind it, the number large at the west end of the garage's back wall and the survey mark under the deck.
 */
function buildStencils(sides: readonly Side[]): Stencil[] {
  const M = HOUSE.main;
  const G = HOUSE.garage;
  const h = OUTER / 2;
  return sides.flatMap((side, i) => {
    const on = FINISHES[side.palette.siding]!.color;
    // The street front looks toward the street: +z for the north house, -z for the south; the back the other way.
    const front = side.s === -1 ? 0 : Math.PI;
    const back = front + Math.PI;
    const paint = (center: Vec3, yaw: number, width: number, height: number, lines: Stencil['lines'], ink: number, seed: number): Stencil => ({ center, yaw, width, height, lines, ink, on, seed: seed + i });
    const survey = (x: number, d: number, size: number): Stencil['lines'] => {
      const { bearing, feet } = toGroundZero(x, side.z(d));
      return [
        { text: bearing, size },
        { text: feet, size },
      ];
    };
    const name = `STRUCTURE ${i + 1}`;
    // Under the deck, tucked between the middle deck post's sightline from spawn (-1.34 on this wall) and the window's left shutter (0.45).
    const backMark = -0.45;
    return [
      // Over the garage door: between its frame's head (2.48) and the wall's top trim.
      paint([(-15.5 + -9.5) / 2, 2.73, side.z(G.d0 - h)], front, 5, 0.4, [{ text: name, size: 0.24 }], STENCIL_BLACK, 101),
      // Left of the upstairs window, clear of the corner board and the window's shutter.
      paint([(M.upperX0 + 0.25 + -0.2) / 2, 4.35, side.z(M.d0 - h)], front, 1.55, 1.4, survey((M.x0 + M.x1) / 2, M.d0 - h, 0.22), STENCIL_RED, 201),
      // High on the garage's back wall at its west end, over the air conditioner and clear of the deck stairs in front: the
      // number large enough to read from the spawn behind the house, 20 m off.
      paint([-15.2, 2.42, side.z(G.d1 + h)], back, 3.6, 0.8, [{ text: name, size: 0.38 }], STENCIL_BLACK, 301),
      // Under the deck, clear of the deck support post and the window's shutter.
      paint([backMark, 1.75, side.z(M.d1 + h)], back, 1.75, 1.1, survey(backMark, M.d1 + h, 0.24), STENCIL_RED, 401),
    ];
  });
}

/**
 * The school bus marked as a test vehicle, on both flanks in the band between its rub rails (1.19 to 1.62 m up): from the
 * rear to short of the curb side's door, so it reads the right way round from either side of the street.
 */
function busStencils(): Stencil[] {
  const face = 1.24;
  const [cx, cz] = BUS.center;
  const at = (along: number, s: number): Vec3 => [cx + Math.cos(BUS.yaw) * along + Math.sin(BUS.yaw) * face * s, 1.405, cz - Math.sin(BUS.yaw) * along + Math.cos(BUS.yaw) * face * s];
  return ([1, -1] as const).map((s, i) => ({
    center: at(-2.05, s),
    yaw: s === 1 ? BUS.yaw : BUS.yaw + Math.PI,
    width: 7.6,
    height: 0.38,
    lines: [{ text: 'CIVIL EFFECTS TEST · VEHICLE 14', size: 0.24 }],
    ink: STENCIL_BLACK,
    on: FINISHES['bus.paint']!.color,
    seed: 501 + i,
  }));
}

/** Four square legs `size` apart (centre to centre) and `thick` thick, from the ground to `top`, with braces every `brace` m. */
function legs(b: Builder, x: number, z: number, size: number, thick: number, top: number, brace: number): void {
  const h = size / 2;
  const t = thick / 2;
  b.paint('site.steel', () => {
    for (const [dx, dz] of [
      [-h, -h],
      [h, -h],
      [-h, h],
      [h, h],
    ] as const) {
      b.add([x + dx - t, 0, z + dz - t], [x + dx + t, top, z + dz + t], 'metal');
    }
    // Braces between the legs, all round.
    for (let y = brace; y < top - 0.5; y += brace) {
      b.add([x - h + t, y, z - h - 0.06], [x + h - t, y + 0.12, z - h + 0.06], 'metal');
      b.add([x - h + t, y, z + h - 0.06], [x + h - t, y + 0.12, z + h + 0.06], 'metal');
      b.add([x - h - 0.06, y, z - h + t], [x - h + 0.06, y + 0.12, z + h - t], 'metal');
      b.add([x + h - 0.06, y, z - h + t], [x + h + 0.06, y + 0.12, z + h - t], 'metal');
    }
  });
}

/**
 * The test site beyond the boundary: a water tower, two instrument towers,
 * bunkers, sheds and the power line down the street. Out of reach, but
 * solid, so shots that leave the town land on them like anything else.
 */
function buildScenery(b: Builder): void {
  // The town's water tower, west of the houses: a round tank with a catwalk on a lattice of legs.
  b.model('water-tower', [-46, 0, 14], 0, () => {
    legs(b, -46, 14, 4.4, 0.35, 14, 4.5);
    b.add([-49, 14, 11], [-43, 19, 17], 'sheetMetal', { look: 'tank' });
  });
  // Instrument towers out in the desert: a cabin on a railed platform, a mast on its roof.
  for (const [x, z] of [
    [-30, -68],
    [34, 44],
  ] as const) {
    b.model('instrument-tower', [x, 0, z], 0, () => {
      legs(b, x, z, 3, 0.3, 18, 4.5);
      b.paint('site.paint', () => {
        b.add([x - 2.2, 18, z - 2.2], [x + 2.2, 18.3, z + 2.2], 'metal');
        b.add([x - 1.8, 18.3, z - 1.8], [x + 1.8, 20.9, z + 1.8], 'sheetMetal');
        b.add([x + 0.84, 20.9, z + 0.84], [x + 0.96, 23, z + 0.96], 'metal');
        for (const s of [-1, 1]) {
          b.add([x - 2.2, 18.3, z + s * 2.17 - 0.03], [x + 2.2, 19.3, z + s * 2.17 + 0.03], 'metal');
          b.add([x + s * 2.17 - 0.03, 18.3, z - 2.2], [x + s * 2.17 + 0.03, 19.3, z + 2.2], 'metal');
        }
      });
    });
  }
  // Concrete bunkers, low and long, and two corrugated sheds, their doors toward the street.
  b.paint('bunker', () => {
    b.model('bunker-a', [-44, 0, -36.5], 0, () => b.add([-49, 0, -40], [-39, 3, -33], 'concrete'));
    b.model('bunker-b', [40, 0, -35], 0, () => b.add([36, 0, -38], [44, 2.5, -32], 'concrete'));
  });
  b.paint('site.paint', () => {
    b.model('hangar-a', [60, 0, -20], 0, () => b.add([54, 0, -24], [66, 5, -16], 'sheetMetal'));
    b.model('hangar-b', [-60, 0, -10], 0, () => b.add([-65, 0, -15], [-55, 4, -5], 'sheetMetal'));
  });
  // The power line along the street's north side, east of the street end: poles, crossarms and insulators.
  b.paint('pole', () => {
    for (const x of [26, 40, 54, 68, 82]) {
      b.model('power-pole', [x, 0, -7.5], 0, () => {
        b.add([x - 0.15, 0, -7.65], [x + 0.15, 9, -7.35], 'wood');
        b.add([x - 0.08, 8.2, -8.7], [x + 0.08, 8.35, -6.3], 'wood');
        for (const z of INSULATORS) b.add([x - 0.07, 8.35, -7.5 + z - 0.07], [x + 0.07, 8.6, -7.5 + z + 0.07], 'glass');
      });
    }
  });
}

/** Where a power pole's insulators stand along its crossarm (tools/map/survival-town.py). */
const INSULATORS = [-1, 0.3, 1] as const;

/**
 * The test town carries on past the barricade: a checkpoint on the road
 * with a guard hut and a boom gate, and two more houses on the south side of
 * the street. They keep south of the line from the town to the nuke's ground
 * zero, so the bomb stays in view.
 */
function buildOutskirts(b: Builder): void {
  // The guard hut on the north verge, a window toward the road and one toward the town.
  b.model('guard-hut', [34.2, 0, -8.7], 0, () => {
    b.add([33, 0, -9.8], [35.4, 2.6, -7.6], 'sheetMetal', { look: 'site.paint' });
    b.add([32.8, 2.6, -10], [35.6, 2.75, -7.4], 'metal', { look: 'site.steel' });
  });
  // The boom gate: a post on the north sidewalk, a striped arm down across the road onto a rest on the south side.
  const gx = 36;
  b.paint('site.steel', () => {
    b.add([gx - 0.15, 0, -5.6], [gx + 0.15, 1.15, -5.3], 'metal');
    b.add([gx - 0.15, 0, 5.0], [gx + 0.15, 0.95, 5.3], 'metal');
    b.add([gx - 0.12, 0.9, -6.2], [gx + 0.12, 1.2, -5.6], 'metal');
  });
  const arm = b.add([gx - 0.08, 0.95, -5.3], [gx + 0.08, 1.1, 5.25], 'wood', { look: 'barricade.white' });
  for (let z = -5.3 + 0.3; z + 0.3 < 5.0; z += 0.6) {
    for (const f of [-1, 1]) {
      const xf = gx + f * 0.08;
      b.decorateBox(arm, [Math.min(xf - f * SINK, xf + f * 0.012), 0.947, z], [Math.max(xf - f * SINK, xf + f * 0.012), 1.103, z + 0.3], 'barricade.orange');
    }
  }
  // Two houses down the street, closed up: a foundation, the walls, a gable roof out of anyone's reach.
  for (const [x0, x1, siding] of [
    [41, 51, 'lot.siding'],
    [58, 67, 'lot.siding.warm'],
  ] as const) {
    const [z0, z1] = [13, 21];
    b.add([x0 - 0.15, 0, z0 - 0.15], [x1 + 0.15, 0.3, z1 + 0.15], 'concrete', { look: 'walk' });
    const house = b.add([x0, 0.3, z0], [x1, 3.1, z1], 'wood', { look: { side: siding, top: 'roof.flat' } });
    // Windows and a door on the front, toward the street.
    // Each frame stands a little proud of the wall, and its pane a little prouder, so the frame shows as a border.
    const front = (a0: number, a1: number, y0: number, y1: number, proud: number, finish: string) => b.decorateBox(house, [a0, y0, z0 - proud], [a1, y1, z0 + SINK], finish);
    for (const a of [x0 + 1.2, x1 - 3.2]) {
      front(a - 0.08, a + 2.08, 1.12, 2.38, 0.015, 'trim');
      front(a, a + 2, 1.2, 2.3, 0.025, 'window.tint');
    }
    const door = (x0 + x1) / 2 - 0.45;
    front(door - 0.08, door + 0.99, 0.3, 2.41, 0.015, 'trim');
    front(door, door + 0.91, 0.31, 2.33, 0.025, 'north.door');
    b.gableRoof({
      x0: x0 - 0.4,
      x1: x1 + 0.4,
      z0: z0 - 0.4,
      z1: z1 + 0.4,
      ridge: 'x',
      base: 3.1,
      eave: 3.1,
      peak: 4.9,
      material: 'wood',
      walkable: false,
      gables: { at: [x0 + 0.1, x1 - 0.1], thickness: 0.2, material: 'wood', overhang: 0.4 },
      looks: { roof: ROOF, gable: { side: siding } },
    });
  }
}

/** The modelled rocks' sizes (tools/map/survival-town.py `ROCKS`): the boulder's width, height and depth, and its stone's scale. */
const ROCKS: readonly (readonly [number, number, number, number])[] = [
  [2.4, 1.1, 1.7, 0.6],
  [1.6, 0.7, 1.2, 0.75],
  [2.0, 0.9, 1.5, 0.5],
  [1.3, 0.55, 0.9, 0.8],
];
/** The modelled scrub clumps' sizes (`SCRUBS`): width and height of the low tuft. */
const SCRUBS: readonly (readonly [number, number])[] = [
  [1.2, 0.55],
  [0.9, 0.4],
  [1.1, 0.48],
];

/** Desert rocks and scrub scattered round the town, clear of the lawns, the road and the scenery. */
function buildDesert(b: Builder): void {
  // A fixed seed, so the desert is the same every build (mulberry32).
  let seed = 0x5eed;
  const random = () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  // Keep-out rectangles (x0, z0, x1, z1): the lawns, the road and its verges, and every piece of scenery.
  const keepOut: readonly (readonly [number, number, number, number])[] = [
    [-30, -56, 24, 56],
    [18, -11, 90, 11],
    [-52, 8, -40, 20],
    [-35, -73, -25, -63],
    [29, 39, 39, 49],
    [-52, -43, -36, -30],
    [33, -41, 47, -29],
    [51, -27, 69, -13],
    [-68, -18, -52, -2],
    [38, 10, 70, 24],
    // Open ground round the point the far ground takes its light from.
    [-84, -84, -76, -76],
  ];
  const clear = (x: number, z: number, r: number) => keepOut.every(([x0, z0, x1, z1]) => x < x0 - r || x > x1 + r || z < z0 - r || z > z1 + r);
  let rocks = 0;
  let scrub = 0;
  for (let tries = 0; tries < 2000 && (rocks < 26 || scrub < 40); tries++) {
    const x = -86 + random() * 172;
    const z = -86 + random() * 172;
    const yaw = random() * Math.PI;
    if (rocks < 26 && clear(x, z, 2.5)) {
      // A boulder and a smaller stone beside it, in one of the modelled sizes.
      const k = Math.floor(random() * ROCKS.length);
      const [w, h, d, s] = ROCKS[k]!;
      b.model(`rock-${k}`, [x, 0, z], yaw, () => {
        b.turned([x, h / 2, z], [w, h, d], yaw, 'concrete', 'rock');
        b.turned([x + Math.cos(yaw) * w * 0.55, (h * s) / 2, z - Math.sin(yaw) * w * 0.55], [w * s, h * s, w * s * 0.7], yaw + 0.6, 'concrete', 'rock');
      });
      rocks++;
    } else if (scrub < 40 && clear(x, z, 1.5)) {
      // A clump of scrub: a low tuft under a smaller one turned across it, in one of the modelled sizes.
      const k = Math.floor(random() * SCRUBS.length);
      const [w, h] = SCRUBS[k]!;
      b.model(`scrub-${k}`, [x, 0, z], yaw, () => {
        b.turned([x, h / 2, z], [w, h, w * 0.8], yaw, 'grass', 'scrub');
        b.turned([x, (h * 1.45) / 2, z], [w * 0.6, h * 1.45, w * 0.55], yaw + Math.PI / 4, 'grass', 'scrub');
      });
      scrub++;
    }
  }
}

/** The unit normal of edge a-c that points into the playable area. */
function inwardNormal(a: readonly [number, number], c: readonly [number, number]): [number, number] {
  const l = Math.hypot(c[0] - a[0], c[1] - a[1]);
  const n: [number, number] = [-(c[1] - a[1]) / l, (c[0] - a[0]) / l];
  const mx = (a[0] + c[0]) / 2;
  const mz = (a[1] + c[1]) / 2;
  return inside(mx + n[0] * 0.1, mz + n[1] * 0.1) ? n : [-n[0], -n[1]];
}

/** Vertex i of a polyline along the edge, moved `inset` into the playable area (mitred, so each edge moves by `inset`). */
function insetVertex(line: readonly (readonly [number, number])[], i: number, inset: number): readonly [number, number] {
  const p = line[i]!;
  const prev = line[i - 1];
  const next = line[i + 1];
  const ns = [prev ? inwardNormal(prev, p) : null, next ? inwardNormal(p, next) : null].filter((n): n is [number, number] => n !== null);
  if (ns.length === 1) return [p[0] + ns[0]![0] * inset, p[1] + ns[0]![1] * inset];
  const [n1, n2] = ns as [[number, number], [number, number]];
  const k = inset / (1 + n1[0] * n2[0] + n1[1] * n2[1]);
  return [p[0] + (n1[0] + n2[0]) * k, p[1] + (n1[1] + n2[1]) * k];
}

/**
 * Where the boundary's player clip stands: against the edge fences (in front
 * of their square posts' corners, a few centimetres off the panels, where a
 * fence runs on the slant) and flush with the barricade's face across the
 * street end. So whatever stops a player at the edge is drawn right there,
 * and nobody stands on a fence or post with an invisible wall beyond it.
 * (x, z), the same way round as the playable edge.
 */
export const BOUNDARY: readonly (readonly [number, number])[] = (() => {
  const line = PLAY_AREA.map((_, i) => insetVertex(PLAY_AREA, i, FENCE_INSET + POST_HALF * Math.SQRT2));
  line[0] = [BARRICADE_FACE, line[0]![1]];
  line[line.length - 1] = [BARRICADE_FACE, line.at(-1)![1]];
  return line;
})();

/**
 * Player clip along every edge of the boundary, from the ground into the
 * sky, just outside it. Each slab runs on past an outside corner to close
 * it, but stops at an inside corner, where running on would stand inside.
 */
function buildBoundary(b: Builder): void {
  const n = BOUNDARY.length;
  const thickness = 1;
  const within = (x: number, z: number) => insidePolygon(BOUNDARY, x, z);
  for (let i = 0; i < n; i++) {
    const [ax, az] = BOUNDARY[i]!;
    const [bx, bz] = BOUNDARY[(i + 1) % n]!;
    const len = Math.hypot(bx - ax, bz - az);
    const dx = (bx - ax) / len;
    const dz = (bz - az) / len;
    // Outward normal: the side the polygon's inside is not on.
    let nx = -dz;
    let nz = dx;
    if (within((ax + bx) / 2 + nx * 0.1, (az + bz) / 2 + nz * 0.1)) {
      nx = -nx;
      nz = -nz;
    }
    // How far the slab runs on past each end: on past an outside corner, and
    // short of an inside one (where the neighbouring edge heads outward), by
    // as much as its outer face would cross that edge.
    const past = (x: number, z: number, along: 1 | -1, [ox, oz]: readonly [number, number]) => {
      if ((ox - x) * nx + (oz - z) * nz <= 0) return thickness / 2;
      let s = 0;
      while (s < len / 2 && within(x - dx * along * s + nx * thickness, z - dz * along * s + nz * thickness)) s += 0.01;
      return -s;
    };
    const back = past(ax, az, -1, BOUNDARY[(i + n - 1) % n]!);
    const on = past(bx, bz, 1, BOUNDARY[(i + 2) % n]!);
    const mid = (on - back) / 2;
    b.hidden.push(
      yawBox({
        center: [(ax + bx) / 2 + dx * mid + (nx * thickness) / 2, SKY / 2 - 1, (az + bz) / 2 + dz * mid + (nz * thickness) / 2],
        size: [len + back + on, SKY, thickness],
        yaw: Math.atan2(-dz, dx),
        material: 'concrete',
        blocks: 'players',
      }),
    );
  }
}

function inside(x: number, z: number): boolean {
  let hit = false;
  for (let i = 0, j = PLAY_AREA.length - 1; i < PLAY_AREA.length; j = i++) {
    const [xi, zi] = PLAY_AREA[i]!;
    const [xj, zj] = PLAY_AREA[j]!;
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) hit = !hit;
  }
  return hit;
}

/** Team spawns in each back yard (distance, x), facing the house. */
const YARD_SPAWNS: readonly (readonly [number, number])[] = [
  [-18, 38],
  [-13.5, 39.5],
  [-9, 41],
  [-4, 40],
  [0.5, 38.5],
  [-2, 45],
  [-7.5, 45.5],
  [-12, 44.5],
];

/**
 * Outposts: two zones, both on the street's axis so each is as far from
 * either team's yard: the west lawn between the garages, and the street end
 * past the bus's nose, before the wagon: one on each flank, with the
 * cul-de-sac between them.
 */
const ZONES: readonly Zone[] = [
  { id: 'A', name: 'West lawn', center: [-16, 0, 0], radius: 4, height: 3 },
  { id: 'B', name: 'Street end', center: [13, 0, 0], radius: 3.5, height: 3 },
];

/**
 * Charge: both sites are at the south house, on the second team set's side,
 * where the defenders start: A in the living room, B in the back half of the
 * garage. The attackers come from the north yard, across the street.
 */
const SITES: readonly ChargeSite[] = [
  { id: 'A', name: 'Living room', min: [0.5, 0, 21], max: [5.5, UPPER_FLOOR - 0.4, 28] },
  { id: 'B', name: 'Garage', min: [-16.5, 0, 20.5], max: [-8.5, UPPER_FLOOR - 0.4, 27] },
];

function spawnSets(): { ffa: SpawnPoint[]; teams: [SpawnPoint[], SpawnPoint[]] } {
  const team = (s: -1 | 1) => YARD_SPAWNS.map(([x, d]): SpawnPoint => ({ position: [x, 0, s * d], yaw: faceCentre(x, s * d) }));
  const ffa: SpawnPoint[] = [];
  for (const s of [-1, 1] as const) {
    // Along the side paths, facing down them toward the street rather than into the house wall beside them.
    const alongPath = s > 0 ? 0 : Math.PI;
    for (const [x, d, yaw] of [
      [-18, 38, null],
      [-4, 40, null],
      [-7.5, 45.5, null],
      [-19.9, 24, alongPath], // west side yard, clear of the fence
      [8.5, 18.5, null], // east side path
      [-19, 6, null], // front lawn, west
      [-12.5, 16.5, null], // inside the garage
      [8.15, 30.5, alongPath], // east side path, past the raised bed
      [15, 4.5, null], // by the street end, beside the bus and the truck
    ] as const) {
      ffa.push({ position: [x, 0, s * d], yaw: yaw ?? faceCentre(x, s * d) });
    }
  }
  return { ffa, teams: [team(-1), team(1)] };
}

/**
 * Where the nav grid needs help, per house (x, height, distance): both sides
 * of every door, the stairs, and each step of the climbs (planter, porch roof
 * and window; the air conditioner and garage roof; the deck and roofs). The
 * heights are hints; each node stands on the surface at or below its hint.
 */
const DOOR_MID = DOOR_W / 2;
const HOUSE_NAV_HINTS: readonly (readonly [number, number, number])[] = [
  // Front door, back door and the deck door upstairs.
  [0.5 + DOOR_MID, 0, 15.0], [0.5 + DOOR_MID, 0, 12.6], [-4 + DOOR_MID, 0, 29.5], [-4 + DOOR_MID, 0, 33], [DOOR_MID, 3, 30], [DOOR_MID, 3, 33.3],
  // The doors between the garage and the house, and through the garage.
  [-9.2, 0, 16 + DOOR_MID], [-6.5, 0, 16 + DOOR_MID], [-9.2, 0, 25 + DOOR_MID], [-6.5, 0, 25 + DOOR_MID],
  [-14 + DOOR_MID, 0, 18.5], [-14 + DOOR_MID, 0, 21.5], [-12 + DOOR_MID, 0, 25.5], [-12 + DOOR_MID, 0, 29.5], [-12.5, 0, 15], [-12.5, 0, 10],
  // Upstairs: the partition door, the stairs top and bottom, the front bedroom.
  [3 + DOOR_MID, 3, 25], [3 + DOOR_MID, 3, 22.8], [-0.2, 3, 22.3], [-1.35, 3, 22.3], [-1.35, 1.6, 18.8], [-1.35, 0, 15.2], [2.25, 3, 16],
  // Yard stairs to the deck.
  [-14, 0, 34.55], [-12.7, 0, 34.55], [-9.9, 1.6, 34.55], [-7.3, 3, 34.55], [-5, 3, 33.5],
  // The window climb: planter, porch roof, in through the window.
  [3.8, 0, 9.6], [3.8, 0.8, 11.4], [3.5, 2.7, 13.2], [3.0, 3, 15.5],
  // The air conditioner up onto the garage roof and along its ridge.
  [-15, 0, 31], [-15, 1.2, 28.1], [-15, 4, 26.5], [-12, 4.5, 20],
  // The den roof up to the main ridge, and across to the garage roof.
  [-5, 4, 30], [-3.2, 4, 25], [-1, 6, 25], [2, 7, 25], [-6, 4, 22], [-10, 4.5, 22],
];

/** Nav hints along the bus and the van: the ground at the front, up the hood, onto the roof. */
function vehicleNavHints(): Vec3[] {
  const along = (c: readonly [number, number], yaw: number, ks: readonly [number, number][]) =>
    ks.map(([k, y]): Vec3 => [c[0] + Math.cos(yaw) * k, y, c[1] - Math.sin(yaw) * k]);
  return [
    ...along([5.4, 2.2], 0.28, [[7.5, 0], [5.2, 1.5], [3.0, 3.2], [-1, 3.2], [-4, 3.2]]),
    ...along([-6.3, -3.0], 0.05, [[5.6, 0], [4.0, 1.4], [2.7, 2.4], [0, 3.5], [-3, 3.5]]),
  ];
}

/** How the nav graph is generated for the town: inside the boundary, on a 2 m grid, with the hints. */
function navOptions(): NavOptions {
  const hints: Vec3[] = [...vehicleNavHints()];
  for (const s of [-1, 1] as const) for (const [x, y, d] of HOUSE_NAV_HINTS) hints.push([x, y, s * d]);
  return { area: BOUNDARY, spacing: 2, hints, ceiling: 8 };
}

function indoorZones(): IndoorZone[] {
  const zones: IndoorZone[] = [];
  const M = HOUSE.main;
  const G = HOUSE.garage;
  for (const [s, name] of [
    [-1, 'north'],
    [1, 'south'],
  ] as const) {
    const zr = (d0: number, d1: number): [number, number] => [Math.min(s * d0, s * d1), Math.max(s * d0, s * d1)];
    const [a, c] = zr(M.d0, M.d1);
    const [ga, gc] = zr(G.d0, G.d1);
    zones.push({ name: `${name} house`, min: [M.x0, 0, a], max: [M.x1, UPPER_FLOOR, c] });
    zones.push({ name: `${name} upstairs`, min: [M.upperX0, UPPER_FLOOR, a], max: [M.x1, UPPER_TOP, c] });
    zones.push({ name: `${name} garage`, min: [G.x0, 0, ga], max: [G.x1, UPPER_FLOOR, gc] });
  }
  return zones;
}

/** The wind, birds on the poles and towers round the town, the population sign creaking and a radio in the north living room. */
function ambience(sign: NonNullable<MapDefinition['populationSign']>): MapDefinition['ambience'] {
  const perches: Vec3[] = [[26, 9, -7.5], [54, 9, -7.5], [82, 9, -7.5], [-46, 19.5, 14], [-30, 21, -68], [34, 21, 44]];
  return [{ kind: 'wind' }, ...perches.map((position) => ({ kind: 'birds' as const, position })), { kind: 'sign', position: sign.center }, { kind: 'radio', position: [5, 1, -26] }];
}

const EYE = 1.6;

function referenceSpots(): CameraSpot[] {
  const spots: CameraSpot[] = [];
  for (const [s, name] of [
    [-1, 'north'],
    [1, 'south'],
  ] as const) {
    const toStreet = s === -1 ? LOOK.south : LOOK.north;
    spots.push({ name: `${name} spawn`, position: [-4, EYE, s * 40], yaw: faceCentre(-4, s * 40), pitch: -0.05 });
    spots.push({ name: `${name} window`, position: [2.25, UPPER_FLOOR + EYE, s * 15.2], yaw: toStreet, pitch: -0.12 });
    spots.push({ name: `${name} roof`, position: [2, HOUSE.roof.mainPeak + EYE, s * 20], yaw: toStreet, pitch: -0.3 });
    spots.push({ name: `${name} garage`, position: [-12.5, EYE, s * 18.5], yaw: toStreet, pitch: 0 });
    spots.push({ name: `${name} deck`, position: [-3, UPPER_FLOOR + EYE, s * 34], yaw: faceCentre(-3, s * 34), pitch: -0.1 });
    spots.push({ name: `${name} living room`, position: [4.5, EYE, s * 23], yaw: toStreet, pitch: 0 });
  }
  spots.push({ name: 'bus', position: [3, EYE, 8.2], yaw: LOOK.east + 0.35, pitch: 0 });
  spots.push({ name: 'cul-de-sac', position: [-3, EYE, 0.6], yaw: LOOK.east, pitch: 0 });
  spots.push({ name: 'street end', position: [18.5, EYE, 2.5], yaw: LOOK.west, pitch: -0.02 });
  spots.push({ name: 'overview', position: [-30, 34, 0], yaw: LOOK.east, pitch: -0.75 });
  return spots;
}

/** Through the north house top to bottom, across the cul-de-sac, through the south house and round the west yards. */
function benchmarkPath(): CameraKey[] {
  const k = (x: number, y: number, z: number, yaw: number, pitch = 0): CameraKey => ({ position: [x, y, z], yaw, pitch });
  const up = UPPER_FLOOR + EYE;
  return [
    k(-4, EYE, -44, LOOK.south),
    k(-11, EYE, -40, LOOK.south),
    k(-13.5, EYE, -34.5, LOOK.east),
    k(-6.5, up, -34.5, LOOK.east),
    k(0.45, up, -34, LOOK.south),
    k(0.45, up, -29, LOOK.south),
    k(3.45, up, -25, LOOK.south),
    k(3.45, up, -22, LOOK.south),
    k(2.25, up, -15.6, LOOK.south),
    k(-0.2, up, -22.6, LOOK.west),
    k(-1.4, up, -22.6, LOOK.south),
    k(-1.4, EYE, -15.3, LOOK.south),
    k(0.95, EYE, -14.6, LOOK.south),
    k(0.95, EYE, -11, LOOK.south),
    k(-2, EYE, 0.8, LOOK.east),
    k(10, EYE, -0.5, LOOK.east),
    k(14, EYE, 6, LOOK.south),
    k(0.95, EYE, 11, LOOK.south),
    k(0.95, EYE, 15, LOOK.south),
    k(0.3, EYE, 23, LOOK.south),
    k(-3.5, EYE, 26, LOOK.south),
    k(-3.55, EYE, 33.5, LOOK.south),
    k(-10, EYE, 42, LOOK.west),
    k(-17.5, EYE, 31, LOOK.north),
    k(-20.5, EYE, 18, LOOK.north),
    k(-20, EYE, 0, LOOK.north),
    k(-20.5, EYE, -18, LOOK.north),
    k(-20, EYE, -34, LOOK.east),
    k(-4, EYE, -44, LOOK.south),
  ];
}

/** A slow circle above the town, looking in at the cul-de-sac. */
function flyThrough(): CameraKey[] {
  const keys: CameraKey[] = [];
  const n = 24;
  for (let i = 0; i <= n; i++) {
    const a = (i / n) * Math.PI * 2;
    const x = Math.sin(a) * 42;
    const z = Math.cos(a) * 52;
    const y = 16 + Math.sin(a * 2) * 3;
    keys.push({ position: [x, y, z], yaw: faceCentre(x, z), pitch: -Math.atan2(y - 2, Math.hypot(x, z)) });
  }
  return keys;
}

/** Distance along a ray to the first solid that stops bullets, or NaN. */
function rayDistance(world: World, from: Vec3, dir: Vec3, max = 80): number {
  const to: Vec3 = [from[0] + dir[0] * max, from[1] + dir[1] * max, from[2] + dir[2] * max];
  const hit = raycastWorld(world, from, to);
  return hit ? hit.t * max : Number.NaN;
}

/** The map's own value for every reference entry, measured from its solids. */
function measure(solids: readonly Solid[]): Measured[] {
  const world = createWorld(solids);
  const y = 1.5;
  // House width: in from the west side yard and in from the east side path, at the garage partition's depth.
  const d = -HOUSE.garage.partition - 0.5;
  const west = -30 + rayDistance(world, [-30, y, d], [1, 0, 0]);
  const east = 30 - rayDistance(world, [30, y, d], [-1, 0, 0]);
  // Depth: in from the front lawn and in from the back yard, beside the den's windows and the deck stairs.
  const front = -(8 + rayDistance(world, [-6.5, y, -8], [0, 0, -1]));
  const back = -(45 - rayDistance(world, [-6.5, y, -45], [0, 0, 1]));
  const southFront = 8 + rayDistance(world, [-6.5, y, 8], [0, 0, 1]);
  const garageFront = -(8 + rayDistance(world, [-16.5, y, -8], [0, 0, -1]));
  const garageBack = -(45 - rayDistance(world, [-16.5, y, -45], [0, 0, 1]));
  // The front door: up from the threshold to the head.
  const door = rayDistance(world, [HOUSE.frontDoor.x0 + DOOR_W / 2, 0.01, -HOUSE.main.d0], [0, 1, 0], 5) + 0.01;
  // The cul-de-sac: the asphalt strip widest across x.
  const asphalt = solids.filter((s) => s.material === 'asphalt' && s.max[1] === 0 && s.min[2] >= -CIRCLE_R - 1e-6 && s.max[2] <= CIRCLE_R + 1e-6);
  const radius = Math.max(...asphalt.map((s) => -s.min[0]));
  // The street end opening, the far ends and the bus, from the boundary and vehicle solids.
  const clipXs = PLAY_AREA.map(([x]) => x);
  const streetEnd = PLAY_AREA.filter(([x]) => x === Math.max(...clipXs)).map(([, z]) => z);
  const bus = solids.filter((s) => s.orientation && Math.abs(s.orientation.yaw - BUS.yaw) < 1e-9);
  const busAxis: Vec3 = [Math.cos(BUS.yaw), 0, -Math.sin(BUS.yaw)];
  const along = bus.flatMap((s) => {
    const o = s.orientation!;
    const c = o.center[0] * busAxis[0] + o.center[2] * busAxis[2];
    return [c - o.half[0], c + o.half[0]];
  });
  return [
    { id: 'house.width', value: east - west },
    { id: 'house.depth', value: front - back },
    { id: 'garage.depth', value: garageFront - garageBack },
    { id: 'house.frontGap', value: southFront - front },
    { id: 'door.height', value: door },
    { id: 'culdesac.radius', value: radius },
    { id: 'street.width', value: Math.max(...streetEnd) - Math.min(...streetEnd) },
    { id: 'map.northExtent', value: -Math.min(...PLAY_AREA.map(([, z]) => z)) },
    { id: 'map.westExtent', value: -Math.min(...clipXs) },
    { id: 'map.eastExtent', value: Math.max(...clipXs) },
    { id: 'bus.length', value: Math.max(...along) - Math.min(...along) },
  ];
}

export function buildSurvivalTown(): MapDefinition {
  const b = new Builder();
  const sides = [new Side(b, -1), new Side(b, 1)];
  buildGround(b, sides);
  for (const side of sides) buildHouse(side);
  buildStreet(b);
  buildYards(b);
  buildFences(b);
  buildMannequins(b, sides);
  const populationSign = buildSign(b);
  const labels = buildBarricade(b);
  buildScenery(b);
  buildOutskirts(b);
  buildDesert(b);
  buildBoundary(b);
  const spawns = facingOpen(spawnSets(), [...b.solids, ...b.hidden], PLAY_AREA);
  const dummies: PlayerSpawn[] = [];
  return {
    id: 'survival-town',
    name: MAP_CATALOGUE['survival-town'].name,
    solids: b.solids,
    hiddenSolids: b.hidden,
    finishes: FINISHES,
    looks: b.looks,
    decorations: b.decorations,
    models: { url: 'models/survival-town.glb', placements: b.models },
    ramps: [],
    labels,
    populationSign,
    stencils: [...buildStencils(sides), ...busStencils()],
    horizon: { ground: 'desert', inner: { x0: -90, x1: 90, z0: -90, z1: 90 }, light: [-80, -80] },
    // Out on the test range east-north-east of town, in full view over the rooftops; the siren is on the water tower.
    lighting: TOWN_LIGHT,
    scatter: { on: ['desert', 'soil'], within: { x0: -90, x1: 90, z0: -90, z1: 90 }, open: 160, walls: 40, seed: 7321 },
    lamps: [
      { position: [-1.52, UPPER_FLOOR + 1.28, -26.7], color: [1.0, 0.72, 0.36], intensity: 14, range: 5.5 },
      { position: [-1.52, UPPER_FLOOR + 1.28, 26.7], color: [1.0, 0.72, 0.36], intensity: 14, range: 5.5 },
    ],
    nuke: { groundZero: GROUND_ZERO, siren: [-46, 19.5, 14], shot: NUKE_SHOT },
    train: null,
    ambience: ambience(populationSign),
    spawns,
    zones: ZONES,
    sites: SITES,
    offlineSpawn: spawns.teams[0][3]!,
    overview: { name: 'overview', position: [-30, 34, 0], yaw: LOOK.east, pitch: -0.75 },
    dummies,
    loadoutStation: null,
    rangeLanesWestOf: null,
    indoorZones: indoorZones(),
    referenceSpots: referenceSpots(),
    benchmarkPath: benchmarkPath(),
    flyThrough: flyThrough(),
    playArea: PLAY_AREA,
    nav: navOptions(),
    measurements: measure(mapSolids({ solids: b.solids, hiddenSolids: b.hidden })),
  };
}

export { HOUSE, UPPER_FLOOR, UPPER_TOP, CIRCLE_R };
