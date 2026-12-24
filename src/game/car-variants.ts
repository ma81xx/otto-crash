import * as THREE from "three";
import { clamp, clamp01, lerp, smoothstep } from "./math";
import { pipeGeo, placeGeo, softBlob, torusGeo } from "./car-geometry";
import type { CarModelId } from "./car-models";
import type {
  CarVisual,
  DeformablePanel,
  GlassPane,
  PanelZone,
  SimplePart,
  WheelVisual,
} from "./car-model";

// ─────────────────────────── Contratto con car-model.ts ───────────────────────────

export interface MaterialStyle {
  rimColor?: number;
  accentColor?: number;
}

export interface BeamOptions {
  zNear?: number;
  zFar?: number;
  halfNear?: number;
  halfFar?: number;
  cx?: number;
}

export interface VariantMaterials {
  paint: THREE.MeshPhysicalMaterial;
  paintPlain: THREE.MeshPhysicalMaterial;
  carbon: THREE.MeshStandardMaterial;
  metal: THREE.MeshStandardMaterial;
  darkMetal: THREE.MeshStandardMaterial;
  interior: THREE.MeshStandardMaterial;
  tubMat: THREE.MeshStandardMaterial;
  seatMat: THREE.MeshStandardMaterial;
  engineAccent: THREE.MeshStandardMaterial;
  rubber: THREE.MeshStandardMaterial;
  rimMat: THREE.MeshStandardMaterial;
  rimBed: THREE.MeshStandardMaterial;
  glassMaterial: THREE.MeshPhysicalMaterial;
  shardMaterial: THREE.MeshPhysicalMaterial;
  lightWhite: THREE.MeshStandardMaterial;
  lightRed: THREE.MeshStandardMaterial;
  lightHousing: THREE.MeshStandardMaterial;
  headlightBeamMaterial: THREE.MeshBasicMaterial;
  archMat: THREE.MeshStandardMaterial;
}

export interface PanelParams {
  detachable?: boolean;
  mass: number;
  dentRadius: number;
  maxDisplacement: number;
  toughness: number;
  detachThreshold: number;
}

export interface GridLike {
  nu: number;
  nv: number;
  point: (u: number, v: number, out: THREE.Vector3) => void;
  outwardHint: THREE.Vector3;
  color?: (u: number, v: number, out: THREE.Color) => void;
}

export interface VariantKit {
  createMaterials(bodyPaint: number, style?: MaterialStyle): VariantMaterials;
  grid(opts: GridLike): THREE.BufferGeometry;
  glassGrid(nu: number, nv: number, point: (u: number, v: number, out: THREE.Vector3) => void, hint: THREE.Vector3): THREE.BufferGeometry;
  makePanel(id: string, label: string, zone: PanelZone, geo: THREE.BufferGeometry, material: THREE.Material, params: PanelParams): DeformablePanel;
  makeGlassPane(id: string, label: string, zone: PanelZone, geo: THREE.BufferGeometry, columns: number, rows: number, material: THREE.Material, shatterThreshold: number): GlassPane;
  makeSimplePart(id: string, label: string, zone: PanelZone, geo: THREE.BufferGeometry, material: THREE.Material, mass: number, detachThreshold: number): SimplePart;
  merge(parts: THREE.BufferGeometry[]): THREE.BufferGeometry;
  box(w: number, h: number, d: number, x?: number, y?: number, z?: number, rx?: number, ry?: number, rz?: number): THREE.BufferGeometry;
  cylinder(radiusTop: number, radiusBottom: number, height: number, segments: number, x?: number, y?: number, z?: number, rx?: number, ry?: number, rz?: number): THREE.BufferGeometry;
  beam(a: THREE.Vector3, b: THREE.Vector3, w: number, h: number): THREE.BufferGeometry;
  beamGeometry(opts: BeamOptions): THREE.BufferGeometry;
}

// ─────────────────────────── Profili e specifiche ───────────────────────────

type Profile = ReadonlyArray<readonly [number, number]>;
type ColorFn = (u: number, v: number, out: THREE.Color) => void;

interface WheelStyle {
  spokes: number;
  spokeWidth: number;
  ringTube: number;
  ringRadius: number;
  bedRadius: number;
  capRadius: number;
  capDepth: number;
  rimColor: number;
  accentColor?: number;
}

interface SideGlassSpec {
  bottomZ0: number;
  bottomZ1: number;
  topZ0: number;
  topZ1: number;
  bulge: number;
  bottomInset: number;
  topInset: number;
  pillars: number[];
  threshold: number;
}

interface VariantSpec {
  paint: number;
  zNose: number;
  zFenderEnd: number;
  zCowl: number;
  zDoorRear: number;
  zRoofFront: number;
  zRoofRear: number;
  zRearGlassBase: number;
  zRearDeckEnd: number;
  zTail: number;
  bodyHW: Profile;
  hoodHW: Profile;
  roofHW: Profile;
  deckHW: Profile;
  shoulderY: Profile;
  hoodCY: Profile;
  deckCY: Profile;
  roofEdgeY: Profile;
  hoodDrop: number;
  hoodDome: number;
  roofCrown: number;
  roofWiden: number;
  sideRound: number;
  sideBulge: number;
  haunch: number;
  fenderFlare: number;
  bottomY: number;
  frontBottomY: number;
  rearBottomY: number;
  frontAngMax: number;
  rearAngMax: number;
  frontTurn: number;
  rearTurn: number;
  frontEdge: number;
  rearEdge: number;
  frontRecess: number;
  rearRecess: number;
  windshield: { widen: number; pinch: number; bow: number; bulge: number };
  rearGlass: { inset: number; pinch: number; bow: number; bulge: number };
  sideGlass: SideGlassSpec;
  glassThresholds: { windshield: number; rear: number };
  wheel: WheelStyle;
  wheelOutset: number;
  archRadius: number;
  archX?: number;
  beam: BeamOptions;
  colors: {
    hood?: ColorFn;
    front?: ColorFn;
    rear?: ColorFn;
    door?: ColorFn;
    quarter?: ColorFn;
    fender?: ColorFn;
    roof?: ColorFn;
    deck?: ColorFn;
  };
  lip: { depth: number; width: number; yOffset: number };
  diffuser: { depth: number; width: number; yOffset: number };
  mirrorZ?: number;
  mirrorYOffset: number;
  mirrorMat: "carbon" | "body";
  mirrorSize: { w: number; h: number; d: number };
  pillarMat: "carbon" | "body";
  railMat: "carbon" | "body";
  engine: "mid" | "rear" | "front";
  cabinFill: boolean;
  rearSeats: boolean;
}

type VariantInput = Partial<Omit<VariantSpec, "wheel">> & { wheel?: Partial<WheelStyle> } &
  Pick<
    VariantSpec,
    | "paint"
    | "zNose"
    | "zFenderEnd"
    | "zCowl"
    | "zDoorRear"
    | "zRoofFront"
    | "zRoofRear"
    | "zRearGlassBase"
    | "zRearDeckEnd"
    | "zTail"
    | "bodyHW"
    | "hoodHW"
    | "roofHW"
    | "deckHW"
    | "shoulderY"
    | "hoodCY"
    | "deckCY"
    | "roofEdgeY"
  >;

const DEFAULT_WHEEL: WheelStyle = {
  spokes: 5,
  spokeWidth: 0.058,
  ringTube: 0.027,
  ringRadius: 0.238,
  bedRadius: 0.228,
  capRadius: 0.03,
  capDepth: 0.026,
  rimColor: 0xd5deee,
};

function makeSpec(input: VariantInput): VariantSpec {
  return {
    hoodDrop: 0.055,
    hoodDome: 0.01,
    roofCrown: 0.13,
    roofWiden: 0,
    sideRound: 0.85,
    sideBulge: 0.03,
    haunch: 0.015,
    fenderFlare: 0,
    bottomY: -0.32,
    frontBottomY: -0.33,
    rearBottomY: -0.33,
    frontAngMax: 1.16,
    rearAngMax: 1.12,
    frontTurn: 0.95,
    rearTurn: 0.9,
    frontEdge: 0.28,
    rearEdge: 0.3,
    frontRecess: 0.6,
    rearRecess: 0.62,
    windshield: { widen: 0.015, pinch: 0.01, bow: 0.03, bulge: 0.008 },
    rearGlass: { inset: 0.012, pinch: 0.012, bow: 0.028, bulge: 0.006 },
    sideGlass: {
      bottomZ0: 0,
      bottomZ1: 0,
      topZ0: 0,
      topZ1: 0,
      bulge: 0.03,
      bottomInset: 0.008,
      topInset: 0.01,
      pillars: [],
      threshold: 0.85,
    },
    glassThresholds: { windshield: 1.7, rear: 1.9 },
    wheelOutset: 0.012,
    archRadius: 0.375,
    beam: {},
    colors: {},
    lip: { depth: 0.2, width: 0.98, yOffset: 0.004 },
    diffuser: { depth: 0.22, width: 0.92, yOffset: 0.01 },
    mirrorYOffset: 0.06,
    mirrorMat: "carbon",
    mirrorSize: { w: 0.17, h: 0.085, d: 0.12 },
    pillarMat: "carbon",
    railMat: "carbon",
    engine: "mid",
    cabinFill: true,
    rearSeats: false,
    ...input,
    wheel: { ...DEFAULT_WHEEL, ...(input.wheel ?? {}) },
  };
}

/** Strisce sportive lungo l'asse del veicolo, riutilizzabili su più pannelli. */
function racingStripe(u: number): number {
  const uc = Math.abs(u * 2 - 1);
  const center = 1 - smoothstep(0.1, 0.18, uc);
  const side = smoothstep(0.52, 0.57, uc) * (1 - smoothstep(0.64, 0.69, uc));
  return Math.max(center, side);
}

const VARIANTS: Record<Exclude<CarModelId, "originale">, VariantSpec> = {
  gt3: makeSpec({
    paint: 0xf2f1ec,
    zNose: 2.25,
    zFenderEnd: 1.95,
    zCowl: 0.78,
    zDoorRear: -0.62,
    zRoofFront: 0.3,
    zRoofRear: -0.55,
    zRearGlassBase: -1.58,
    zRearDeckEnd: -1.98,
    zTail: -2.15,
    bodyHW: [
      [-2.15, 0.76],
      [-1.92, 0.9],
      [-1.34, 0.95],
      [-0.66, 0.9],
      [0.0, 0.88],
      [0.78, 0.88],
      [1.34, 0.95],
      [1.82, 0.9],
      [2.1, 0.82],
    ],
    hoodHW: [
      [0.78, 0.68],
      [1.3, 0.63],
      [1.95, 0.55],
    ],
    roofHW: [
      [-0.55, 0.6],
      [-0.2, 0.605],
      [0.3, 0.56],
    ],
    deckHW: [
      [-1.98, 0.83],
      [-1.58, 0.8],
    ],
    shoulderY: [
      [-2.15, 0.25],
      [-1.8, 0.29],
      [-1.34, 0.34],
      [-0.62, 0.3],
      [0.0, 0.27],
      [0.78, 0.25],
      [1.34, 0.29],
      [1.8, 0.24],
      [2.1, 0.18],
    ],
    hoodCY: [
      [0.78, 0.22],
      [1.2, 0.17],
      [1.6, 0.11],
      [1.95, 0.075],
    ],
    deckCY: [
      [-1.98, 0.27],
      [-1.58, 0.34],
    ],
    roofEdgeY: [
      [-0.55, 0.35],
      [-0.15, 0.39],
      [0.3, 0.36],
    ],
    hoodDrop: 0.07,
    roofCrown: 0.18,
    sideRound: 0.82,
    sideBulge: 0.022,
    haunch: 0.03,
    fenderFlare: 0.015,
    sideGlass: {
      bottomZ0: -0.8,
      bottomZ1: 0.64,
      topZ0: -0.47,
      topZ1: 0.29,
      bulge: 0.035,
      bottomInset: 0.008,
      topInset: 0.01,
      pillars: [],
      threshold: 0.85,
    },
    wheel: { rimColor: 0xd7b55f, spokes: 5, spokeWidth: 0.062, ringTube: 0.03, capRadius: 0.045, capDepth: 0.03 },
    wheelOutset: 0.022,
    beam: { halfNear: 0.72, halfFar: 2.7, cx: 0.65 },
    colors: {
      hood: (u, v, out) => {
        const vent = Math.abs(u * 2 - 1) > 0.28 && Math.abs(u * 2 - 1) < 0.5 && v > 0.62 ? 0.9 : 0;
        out.copy(WHITE_C).lerp(DARK_C, Math.max(racingStripe(u), vent));
      },
      roof: (u, _v, out) => out.copy(WHITE_C).lerp(DARK_C, racingStripe(u)),
      deck: (u, v, out) => {
        const louver = Math.abs(u * 2 - 1) < 0.48 && v > 0.14 && v < 0.86 ? 0.42 + 0.3 * Math.sin(v * 85) : 0;
        out.copy(WHITE_C).lerp(DARK_C, Math.max(racingStripe(u) * 0.95, louver));
      },
      door: (u, v, out) => {
        const stripe = smoothstep(0.68, 0.74, u) * (1 - smoothstep(0.8, 0.86, u)) * smoothstep(0.04, 0.14, v);
        out.copy(WHITE_C).lerp(DARK_C, stripe * 0.9);
      },
      quarter: (u, v, out) => {
        const stripe = smoothstep(0.68, 0.74, u) * (1 - smoothstep(0.8, 0.86, u)) * (1 - smoothstep(0.86, 0.96, v));
        out.copy(WHITE_C).lerp(DARK_C, stripe * 0.9);
      },
      front: (u, v, out) => {
        const uc = Math.abs(u * 2 - 1);
        let d = 0;
        if (uc > 0.5 && uc < 0.9 && v > 0.42 && v < 0.8) d = 0.95;
        if (v > 0.82) d = 0.95;
        out.copy(WHITE_C).lerp(DARK_C, d);
      },
      rear: (u, v, out) => {
        const uc = Math.abs(u * 2 - 1);
        let d = 0;
        if (v > 0.56 && uc < 0.56) d = 0.95;
        if (v > 0.84) d = 0.96;
        out.copy(WHITE_C).lerp(DARK_C, d);
      },
    },
    lip: { depth: 0.26, width: 1.0, yOffset: 0.004 },
    diffuser: { depth: 0.24, width: 0.95, yOffset: 0.012 },
    engine: "rear",
    cabinFill: false,
    rearSeats: false,
  }),
  lambo: makeSpec({
    paint: 0x9bdc24,
    zNose: 2.34,
    zFenderEnd: 1.98,
    zCowl: 0.55,
    zDoorRear: -0.52,
    zRoofFront: 0.03,
    zRoofRear: -0.52,
    zRearGlassBase: -1.15,
    zRearDeckEnd: -2.08,
    zTail: -2.32,
    bodyHW: [
      [-2.32, 0.82],
      [-2.0, 0.94],
      [-1.34, 0.98],
      [-0.58, 0.94],
      [0.0, 0.91],
      [0.55, 0.92],
      [1.34, 0.96],
      [1.9, 0.92],
      [2.25, 0.8],
    ],
    hoodHW: [
      [0.55, 0.89],
      [1.25, 0.78],
      [1.98, 0.55],
    ],
    roofHW: [
      [-0.52, 0.54],
      [-0.2, 0.56],
      [0.03, 0.52],
    ],
    deckHW: [
      [-2.08, 0.86],
      [-1.15, 0.8],
    ],
    shoulderY: [
      [-2.32, 0.22],
      [-1.8, 0.27],
      [-1.34, 0.33],
      [-0.58, 0.28],
      [0.0, 0.25],
      [0.55, 0.23],
      [1.34, 0.24],
      [1.9, 0.16],
      [2.28, 0.11],
    ],
    hoodCY: [
      [0.55, 0.22],
      [1.0, 0.16],
      [1.5, 0.1],
      [1.98, 0.05],
    ],
    deckCY: [
      [-2.08, 0.235],
      [-1.15, 0.33],
    ],
    roofEdgeY: [
      [-0.52, 0.35],
      [-0.25, 0.39],
      [0.03, 0.35],
    ],
    hoodDrop: 0.06,
    roofCrown: 0.11,
    sideRound: 0.55,
    sideBulge: 0.04,
    haunch: 0.03,
    fenderFlare: 0.012,
    sideGlass: {
      bottomZ0: -0.53,
      bottomZ1: 0.37,
      topZ0: -0.48,
      topZ1: 0.0,
      bulge: 0.03,
      bottomInset: 0.008,
      topInset: 0.01,
      pillars: [],
      threshold: 0.85,
    },
    wheel: { rimColor: 0x262a31, spokes: 6, spokeWidth: 0.07, ringTube: 0.032, ringRadius: 0.24, capRadius: 0.045 },
    wheelOutset: 0.03,
    beam: { halfNear: 0.78, halfFar: 2.75, cx: 0.7 },
    colors: {
      hood: (u, v, out) => {
        const uc = Math.abs(u * 2 - 1);
        const center = 1 - smoothstep(0.2, 0.27, uc);
        const vent = uc > 0.3 && uc < 0.52 && v > 0.56 && v < 0.82 ? 0.9 : 0;
        out.copy(WHITE_C).lerp(DARK_C, Math.max(center, vent));
      },
      roof: (_u, _v, out) => out.copy(WHITE_C).lerp(DARK_C, 0.88),
      deck: (u, v, out) => {
        const uc = Math.abs(u * 2 - 1);
        const band = smoothstep(0.62, 0.5, uc) * smoothstep(0.08, 0.2, v) * (1 - smoothstep(0.86, 0.96, v));
        out.copy(WHITE_C).lerp(DARK_C, band * 0.9);
      },
      quarter: (u, v, out) => {
        const band =
          smoothstep(0.34, 0.44, u) * (1 - smoothstep(0.76, 0.86, u)) * smoothstep(0.55, 0.66, v) * (1 - smoothstep(0.9, 0.98, v));
        out.copy(WHITE_C).lerp(DARK_C, band * 0.86);
      },
      front: (u, v, out) => {
        const uc = Math.abs(u * 2 - 1);
        let d = 0;
        if (uc > 0.5 && uc < 0.9 && v > 0.34 && v < 0.76) d = 0.95;
        if (v > 0.82) d = 0.95;
        if (uc < 0.2 && v > 0.22 && v < 0.5) d = 0.85;
        out.copy(WHITE_C).lerp(DARK_C, d);
      },
      rear: (u, v, out) => {
        const uc = Math.abs(u * 2 - 1);
        let d = 0;
        if (uc < 0.58 && v > 0.24 && v < 0.66) d = 0.95;
        if (v > 0.8) d = 0.96;
        out.copy(WHITE_C).lerp(DARK_C, d);
      },
    },
    lip: { depth: 0.25, width: 1.0, yOffset: 0.004 },
    diffuser: { depth: 0.26, width: 0.96, yOffset: 0.012 },
    engine: "mid",
    cabinFill: false,
  }),
  ferrari: makeSpec({
    paint: 0xd4161e,
    zNose: 2.24,
    zFenderEnd: 1.9,
    zCowl: 0.68,
    zDoorRear: -0.58,
    zRoofFront: 0.08,
    zRoofRear: -0.52,
    zRearGlassBase: -1.05,
    zRearDeckEnd: -1.98,
    zTail: -2.22,
    bodyHW: [
      [-2.22, 0.8],
      [-1.95, 0.95],
      [-1.34, 1.0],
      [-0.6, 0.94],
      [0.0, 0.9],
      [0.68, 0.9],
      [1.34, 0.96],
      [1.8, 0.9],
      [2.1, 0.76],
    ],
    hoodHW: [
      [0.68, 0.68],
      [1.2, 0.64],
      [1.9, 0.57],
    ],
    roofHW: [
      [-0.52, 0.57],
      [-0.2, 0.59],
      [0.08, 0.53],
    ],
    deckHW: [
      [-1.98, 0.86],
      [-1.05, 0.8],
    ],
    shoulderY: [
      [-2.22, 0.22],
      [-1.8, 0.3],
      [-1.34, 0.34],
      [-0.6, 0.28],
      [0.0, 0.25],
      [0.68, 0.23],
      [1.34, 0.3],
      [1.8, 0.22],
      [2.1, 0.14],
    ],
    hoodCY: [
      [0.68, 0.22],
      [1.15, 0.17],
      [1.55, 0.1],
      [1.9, 0.06],
    ],
    deckCY: [
      [-1.98, 0.25],
      [-1.05, 0.33],
    ],
    roofEdgeY: [
      [-0.52, 0.36],
      [-0.2, 0.41],
      [0.08, 0.35],
    ],
    hoodDrop: 0.07,
    roofCrown: 0.14,
    sideRound: 0.95,
    sideBulge: 0.045,
    haunch: 0.035,
    fenderFlare: 0.02,
    sideGlass: {
      bottomZ0: -0.68,
      bottomZ1: 0.56,
      topZ0: -0.47,
      topZ1: 0.06,
      bulge: 0.045,
      bottomInset: 0.008,
      topInset: 0.01,
      pillars: [],
      threshold: 0.85,
    },
    wheel: { rimColor: 0xd8dadd, spokes: 5, spokeWidth: 0.055, ringTube: 0.026, accentColor: 0xf2c51c },
    wheelOutset: 0.03,
    beam: { halfNear: 0.76, halfFar: 2.7, cx: 0.68 },
    colors: {
      hood: (u, v, out) => {
        const uc = Math.abs(u * 2 - 1);
        const vent = uc > 0.22 && uc < 0.46 && v > 0.64 ? 0.85 : 0;
        out.copy(WHITE_C).lerp(DARK_C, vent);
      },
      door: (u, v, out) => {
        const groove = smoothstep(0.25, 0.36, u) * (1 - smoothstep(0.43, 0.53, u)) * smoothstep(0.08, 0.2, v) * (1 - smoothstep(0.82, 0.95, v));
        out.copy(WHITE_C).lerp(DARK_C, groove * 0.7);
      },
      quarter: (u, v, out) => {
        const pocket = smoothstep(0.3, 0.42, u) * (1 - smoothstep(0.74, 0.86, u)) * smoothstep(0.5, 0.64, v) * (1 - smoothstep(0.9, 0.98, v));
        out.copy(WHITE_C).lerp(DARK_C, pocket * 0.85);
      },
      front: (u, v, out) => {
        const uc = Math.abs(u * 2 - 1);
        let d = 0;
        if (uc > 0.56 && uc < 0.91 && v > 0.34 && v < 0.72) d = 0.95;
        if (uc < 0.44 && v > 0.52) d = 0.94;
        if (v > 0.82) d = 0.95;
        out.copy(WHITE_C).lerp(DARK_C, d);
      },
      rear: (u, v, out) => {
        const uc = Math.abs(u * 2 - 1);
        let d = 0;
        if (uc < 0.64 && v > 0.24 && v < 0.64) d = 0.92;
        if (v > 0.78) d = 0.95;
        out.copy(WHITE_C).lerp(DARK_C, d);
      },
      deck: (u, v, out) => {
        const uc = Math.abs(u * 2 - 1);
        const band = smoothstep(0.6, 0.46, uc) * smoothstep(0.08, 0.2, v) * (1 - smoothstep(0.84, 0.96, v));
        out.copy(WHITE_C).lerp(DARK_C, band * 0.86);
      },
    },
    lip: { depth: 0.22, width: 0.98, yOffset: 0.004 },
    diffuser: { depth: 0.24, width: 0.93, yOffset: 0.012 },
    mirrorMat: "body",
    engine: "mid",
    cabinFill: false,
  }),
  m3: makeSpec({
    paint: 0x3f78d4,
    zNose: 2.27,
    zFenderEnd: 1.98,
    zCowl: 0.96,
    zDoorRear: -0.58,
    zRoofFront: 0.38,
    zRoofRear: -0.62,
    zRearGlassBase: -1.22,
    zRearDeckEnd: -2.04,
    zTail: -2.18,
    bodyHW: [
      [-2.18, 0.84],
      [-1.94, 0.93],
      [-1.34, 0.95],
      [-0.6, 0.92],
      [0.0, 0.91],
      [0.8, 0.91],
      [1.34, 0.94],
      [1.9, 0.9],
      [2.15, 0.82],
    ],
    hoodHW: [
      [0.96, 0.7],
      [1.4, 0.68],
      [1.98, 0.61],
    ],
    roofHW: [
      [-0.62, 0.64],
      [-0.1, 0.66],
      [0.38, 0.6],
    ],
    deckHW: [
      [-2.04, 0.88],
      [-1.22, 0.86],
    ],
    shoulderY: [
      [-2.18, 0.34],
      [-1.8, 0.37],
      [-0.6, 0.35],
      [0.0, 0.34],
      [0.96, 0.34],
      [1.34, 0.37],
      [1.85, 0.33],
      [2.15, 0.29],
    ],
    hoodCY: [
      [0.96, 0.31],
      [1.4, 0.29],
      [1.8, 0.25],
      [1.98, 0.22],
    ],
    deckCY: [
      [-2.04, 0.385],
      [-1.22, 0.43],
    ],
    roofEdgeY: [
      [-0.62, 0.43],
      [-0.12, 0.47],
      [0.38, 0.43],
    ],
    hoodDrop: 0.045,
    roofCrown: 0.1,
    sideRound: 0.8,
    sideBulge: 0.025,
    haunch: 0.018,
    sideGlass: {
      bottomZ0: -0.53,
      bottomZ1: 0.85,
      topZ0: -0.58,
      topZ1: 0.35,
      bulge: 0.028,
      bottomInset: 0.008,
      topInset: 0.01,
      pillars: [0.14],
      threshold: 0.85,
    },
    wheel: { rimColor: 0x3a3e47, spokes: 10, spokeWidth: 0.03, ringTube: 0.024, ringRadius: 0.24, capRadius: 0.035, accentColor: 0x2f6fd6 },
    wheelOutset: 0.02,
    beam: { halfNear: 0.74, halfFar: 2.65, cx: 0.66 },
    colors: {
      roof: (_u, _v, out) => out.copy(WHITE_C).lerp(DARK_C, 0.86),
      front: (u, v, out) => {
        const uc = Math.abs(u * 2 - 1);
        let d = 0;
        if (uc > 0.56 && uc < 0.93 && v > 0.3 && v < 0.74) d = 0.95;
        if (uc < 0.52 && v > 0.8) d = 0.95;
        out.copy(WHITE_C).lerp(DARK_C, d);
      },
      rear: (u, v, out) => {
        const uc = Math.abs(u * 2 - 1);
        let d = 0;
        if (v > 0.74) d = 0.95;
        if (v > 0.42 && uc < 0.5) d = 0.85;
        out.copy(WHITE_C).lerp(DARK_C, d);
      },
    },
    lip: { depth: 0.2, width: 0.98, yOffset: 0.004 },
    diffuser: { depth: 0.2, width: 0.92, yOffset: 0.012 },
    pillarMat: "body",
    railMat: "body",
    engine: "front",
    cabinFill: true,
    rearSeats: true,
  }),
  panda: makeSpec({
    paint: 0xf3f0e7,
    zNose: 2.06,
    zFenderEnd: 1.84,
    zCowl: 0.88,
    zDoorRear: -0.42,
    zRoofFront: 0.42,
    zRoofRear: -1.8,
    zRearGlassBase: -1.94,
    zRearDeckEnd: -2.04,
    zTail: -2.14,
    bodyHW: [
      [-2.14, 0.86],
      [-1.9, 0.9],
      [-1.34, 0.91],
      [-0.4, 0.9],
      [0.0, 0.9],
      [0.88, 0.9],
      [1.34, 0.91],
      [1.75, 0.88],
      [2.0, 0.82],
    ],
    hoodHW: [
      [0.88, 0.72],
      [1.35, 0.7],
      [1.84, 0.65],
    ],
    roofHW: [
      [-1.8, 0.74],
      [-0.6, 0.76],
      [0.42, 0.72],
    ],
    deckHW: [
      [-2.04, 0.9],
      [-1.94, 0.9],
    ],
    shoulderY: [
      [-2.14, 0.61],
      [-1.94, 0.62],
      [-1.34, 0.63],
      [-0.42, 0.62],
      [0.2, 0.6],
      [0.88, 0.58],
      [1.34, 0.58],
      [1.8, 0.54],
      [2.04, 0.5],
    ],
    hoodCY: [
      [0.88, 0.52],
      [1.3, 0.47],
      [1.84, 0.42],
    ],
    deckCY: [
      [-2.04, 0.65],
      [-1.94, 0.67],
    ],
    roofEdgeY: [
      [-1.8, 0.95],
      [-0.7, 0.97],
      [0.42, 0.94],
    ],
    hoodDrop: 0.04,
    hoodDome: 0.006,
    roofCrown: 0.05,
    roofWiden: 0.02,
    sideRound: 0.08,
    sideBulge: 0.005,
    haunch: 0.004,
    bottomY: -0.34,
    frontAngMax: 1.3,
    rearAngMax: 1.28,
    frontTurn: 0.42,
    rearTurn: 0.42,
    frontEdge: 0.14,
    rearEdge: 0.14,
    frontRecess: 0.9,
    rearRecess: 0.9,
    sideGlass: {
      bottomZ0: -0.85,
      bottomZ1: 0.82,
      topZ0: -0.78,
      topZ1: 0.78,
      bulge: 0.014,
      bottomInset: 0.008,
      topInset: 0.03,
      pillars: [-0.42, 0.25],
      threshold: 0.9,
    },
    glassThresholds: { windshield: 1.55, rear: 1.55 },
    wheel: { rimColor: 0xd9dcdf, spokes: 6, spokeWidth: 0.05, ringTube: 0.032, ringRadius: 0.232, capRadius: 0.038, accentColor: 0x2a2d33 },
    wheelOutset: 0.045,
    archRadius: 0.39,
    beam: { halfNear: 0.56, halfFar: 2.4, cx: 0.5 },
    colors: {
      front: (u, v, out) => {
        const uc = Math.abs(u * 2 - 1);
        let d = 0;
        if (v > 0.62) d = 0.93;
        if (uc < 0.34 && v > 0.3 && v < 0.52) d = 0.9;
        out.copy(WHITE_C).lerp(DARK_C, d);
      },
      rear: (_u, v, out) => {
        const d = v > 0.6 ? 0.93 : 0;
        out.copy(WHITE_C).lerp(DARK_C, d);
      },
      door: (u, _v, out) => out.copy(WHITE_C).lerp(DARK_C, u < 0.09 ? 0.93 : 0),
      quarter: (u, _v, out) => out.copy(WHITE_C).lerp(DARK_C, u < 0.09 ? 0.93 : 0),
    },
    lip: { depth: 0.1, width: 0.92, yOffset: 0.008 },
    diffuser: { depth: 0.1, width: 0.9, yOffset: 0.012 },
    mirrorSize: { w: 0.16, h: 0.09, d: 0.11 },
    engine: "front",
    cabinFill: true,
    rearSeats: true,
  }),
  porsche: makeSpec({
    paint: 0xc7cdd3,
    zNose: 2.26,
    zFenderEnd: 1.92,
    zCowl: 0.66,
    zDoorRear: -0.58,
    zRoofFront: 0.1,
    zRoofRear: -0.5,
    zRearGlassBase: -1.05,
    zRearDeckEnd: -2.02,
    zTail: -2.24,
    bodyHW: [
      [-2.24, 0.82],
      [-1.95, 0.96],
      [-1.34, 0.99],
      [-0.6, 0.95],
      [0.0, 0.92],
      [0.66, 0.9],
      [1.34, 0.96],
      [1.8, 0.92],
      [2.1, 0.8],
    ],
    hoodHW: [
      [0.66, 0.63],
      [1.2, 0.58],
      [1.92, 0.5],
    ],
    roofHW: [
      [-0.5, 0.6],
      [-0.15, 0.62],
      [0.1, 0.55],
    ],
    deckHW: [
      [-2.02, 0.86],
      [-1.05, 0.8],
    ],
    shoulderY: [
      [-2.24, 0.24],
      [-1.8, 0.31],
      [-1.34, 0.36],
      [-0.6, 0.3],
      [0.0, 0.26],
      [0.66, 0.24],
      [1.34, 0.31],
      [1.8, 0.23],
      [2.1, 0.15],
    ],
    hoodCY: [
      [0.66, 0.25],
      [1.1, 0.2],
      [1.5, 0.13],
      [1.92, 0.07],
    ],
    deckCY: [
      [-2.02, 0.26],
      [-1.05, 0.34],
    ],
    roofEdgeY: [
      [-0.5, 0.38],
      [-0.15, 0.42],
      [0.1, 0.37],
    ],
    hoodDrop: 0.05,
    roofCrown: 0.12,
    sideRound: 0.95,
    sideBulge: 0.045,
    haunch: 0.035,
    fenderFlare: 0.025,
    sideGlass: {
      bottomZ0: -0.82,
      bottomZ1: 0.6,
      topZ0: -0.46,
      topZ1: 0.08,
      bulge: 0.04,
      bottomInset: 0.008,
      topInset: 0.01,
      pillars: [],
      threshold: 0.85,
    },
    wheel: { rimColor: 0xcfd3d8, spokes: 5, spokeWidth: 0.05, ringTube: 0.024, ringRadius: 0.24, capRadius: 0.035, accentColor: 0xd9241d },
    wheelOutset: 0.03,
    beam: { halfNear: 0.76, halfFar: 2.7, cx: 0.68 },
    colors: {
      roof: (_u, _v, out) => out.copy(WHITE_C).lerp(DARK_C, 0.88),
      deck: (u, v, out) => {
        const uc = Math.abs(u * 2 - 1);
        const band = smoothstep(0.56, 0.44, uc) * smoothstep(0.08, 0.18, v) * (1 - smoothstep(0.86, 0.96, v));
        const louver = band * (0.72 + 0.28 * Math.sin(v * 92));
        out.copy(WHITE_C).lerp(DARK_C, louver);
      },
      quarter: (u, v, out) => {
        const band =
          smoothstep(0.32, 0.42, u) * (1 - smoothstep(0.74, 0.86, u)) * smoothstep(0.55, 0.66, v) * (1 - smoothstep(0.9, 0.98, v));
        out.copy(WHITE_C).lerp(DARK_C, band * 0.85);
      },
      front: (u, v, out) => {
        const uc = Math.abs(u * 2 - 1);
        let d = 0;
        if (uc > 0.58 && uc < 0.92 && v > 0.34 && v < 0.72) d = 0.95;
        if (uc < 0.5 && v > 0.52) d = 0.94;
        if (v > 0.82) d = 0.95;
        out.copy(WHITE_C).lerp(DARK_C, d);
      },
      rear: (u, v, out) => {
        const uc = Math.abs(u * 2 - 1);
        let d = 0;
        if (uc < 0.6 && v > 0.26 && v < 0.64) d = 0.95;
        if (v > 0.78) d = 0.95;
        out.copy(WHITE_C).lerp(DARK_C, d);
      },
    },
    lip: { depth: 0.21, width: 0.98, yOffset: 0.004 },
    diffuser: { depth: 0.23, width: 0.94, yOffset: 0.012 },
    mirrorMat: "body",
    engine: "rear",
    cabinFill: false,
  }),
  gclass: makeSpec({
    paint: 0x2f3b34,
    zNose: 2.15,
    zFenderEnd: 2.0,
    zCowl: 1.0,
    zDoorRear: -0.52,
    zRoofFront: 0.72,
    zRoofRear: -1.84,
    zRearGlassBase: -1.94,
    zRearDeckEnd: -2.03,
    zTail: -2.16,
    bodyHW: [
      [-2.16, 0.9],
      [-2.0, 0.95],
      [-1.34, 0.96],
      [-0.5, 0.95],
      [0.0, 0.95],
      [0.8, 0.95],
      [1.34, 0.96],
      [1.9, 0.94],
      [2.08, 0.88],
    ],
    hoodHW: [
      [1.0, 0.76],
      [1.5, 0.76],
      [2.0, 0.72],
    ],
    roofHW: [
      [-1.84, 0.82],
      [-0.5, 0.83],
      [0.72, 0.8],
    ],
    deckHW: [
      [-2.03, 0.95],
      [-1.94, 0.95],
    ],
    shoulderY: [
      [-2.16, 0.86],
      [-2.03, 0.88],
      [-1.94, 0.88],
      [-1.34, 0.9],
      [-0.52, 0.87],
      [0.0, 0.85],
      [0.6, 0.84],
      [1.0, 0.84],
      [1.34, 0.86],
      [1.8, 0.84],
      [2.05, 0.8],
    ],
    hoodCY: [
      [1.0, 0.8],
      [1.5, 0.79],
      [2.0, 0.77],
    ],
    deckCY: [
      [-2.03, 0.86],
      [-1.94, 0.87],
    ],
    roofEdgeY: [
      [-1.84, 1.13],
      [-0.6, 1.15],
      [0.72, 1.12],
    ],
    hoodDrop: 0.018,
    hoodDome: 0.004,
    roofCrown: 0.05,
    sideRound: 0.05,
    sideBulge: 0.004,
    haunch: 0.004,
    bottomY: -0.35,
    frontAngMax: 1.34,
    rearAngMax: 1.3,
    frontTurn: 0.4,
    rearTurn: 0.4,
    frontEdge: 0.12,
    rearEdge: 0.12,
    frontRecess: 0.92,
    rearRecess: 0.92,
    sideGlass: {
      bottomZ0: -1.62,
      bottomZ1: 0.84,
      topZ0: -1.7,
      topZ1: 0.8,
      bulge: 0.01,
      bottomInset: 0.008,
      topInset: 0.03,
      pillars: [-0.62, 0.22],
      threshold: 1.0,
    },
    glassThresholds: { windshield: 1.75, rear: 1.75 },
    wheel: { rimColor: 0xcfd2d6, spokes: 5, spokeWidth: 0.062, ringTube: 0.03, ringRadius: 0.236, capRadius: 0.04, accentColor: 0x8f1d1d },
    wheelOutset: 0.06,
    archRadius: 0.4,
    beam: { halfNear: 0.6, halfFar: 2.5, cx: 0.54 },
    colors: {
      front: (_u, v, out) => {
        const d = v > 0.74 ? 0.94 : 0;
        out.copy(WHITE_C).lerp(DARK_C, d);
      },
      rear: (_u, v, out) => {
        const d = v > 0.74 ? 0.94 : 0;
        out.copy(WHITE_C).lerp(DARK_C, d);
      },
      door: (u, _v, out) => out.copy(WHITE_C).lerp(DARK_C, u < 0.07 ? 0.93 : 0),
      quarter: (u, _v, out) => out.copy(WHITE_C).lerp(DARK_C, u < 0.07 ? 0.93 : 0),
    },
    lip: { depth: 0.12, width: 0.95, yOffset: 0.008 },
    diffuser: { depth: 0.1, width: 0.9, yOffset: 0.012 },
    mirrorMat: "carbon",
    mirrorSize: { w: 0.22, h: 0.12, d: 0.15 },
    pillarMat: "body",
    railMat: "carbon",
    engine: "front",
    cabinFill: true,
    rearSeats: true,
  }),
};

const WHITE_C = new THREE.Color(1, 1, 1);
const DARK_C = new THREE.Color(0.028, 0.031, 0.038);

// ─────────────────────────── Funzioni di forma ───────────────────────────

function sampleProfile(points: Profile, z: number): number {
  const first = points[0];
  const last = points[points.length - 1];
  if (z <= first[0]) return first[1];
  if (z >= last[0]) return last[1];
  for (let i = 0; i < points.length - 1; i++) {
    const [z0, v0] = points[i];
    const [z1, v1] = points[i + 1];
    if (z <= z1) {
      const t = smoothstep(0, 1, (z - z0) / Math.max(1e-5, z1 - z0));
      return lerp(v0, v1, t);
    }
  }
  return last[1];
}

const bodyHW = (s: VariantSpec, z: number) => sampleProfile(s.bodyHW, z);
const shoulderY = (s: VariantSpec, z: number) => sampleProfile(s.shoulderY, z);
const hoodCY = (s: VariantSpec, z: number) => sampleProfile(s.hoodCY, z);
const deckCY = (s: VariantSpec, z: number) => sampleProfile(s.deckCY, z);
const hoodHalf = (s: VariantSpec, z: number) => sampleProfile(s.hoodHW, z);
const roofHalf = (s: VariantSpec, z: number) => sampleProfile(s.roofHW, z);
const deckHalf = (s: VariantSpec, z: number) => sampleProfile(s.deckHW, z);
const roofEdgeY = (s: VariantSpec, z: number) => sampleProfile(s.roofEdgeY, z);

function sideTopX(s: VariantSpec, z: number): number {
  return bodyHW(s, z) * lerp(1, 0.9, s.sideRound);
}

function sideSurfaceX(s: VariantSpec, z: number, u: number): number {
  const w = bodyHW(s, z);
  const uu = clamp01(u);
  const rounded = 0.9 + 0.1 * Math.sin(Math.PI * Math.pow(uu, 0.82));
  const boxy = 1 - 0.022 * (1 - uu);
  const base = lerp(boxy, rounded, s.sideRound);
  const bulge = s.sideBulge * Math.sin(Math.PI * Math.pow(uu, 0.82)) * s.sideRound;
  return w * base + bulge;
}

function hoodDropAt(s: VariantSpec, t: number): number {
  return s.hoodDrop * (1 - 0.3 * clamp01(t)) + 0.012;
}

function hoodEdgeY(s: VariantSpec, z: number): number {
  const t = clamp01((z - s.zCowl) / (s.zFenderEnd - s.zCowl));
  return hoodCY(s, z) - hoodDropAt(s, t);
}

function hoodSurfaceY(s: VariantSpec, z: number, cx: number): number {
  const t = clamp01((z - s.zCowl) / (s.zFenderEnd - s.zCowl));
  return hoodCY(s, z) - hoodDropAt(s, t) * cx * cx + s.hoodDome * Math.sin(Math.PI * t) * (1 - cx * cx);
}

function deckSurfaceY(s: VariantSpec, z: number, cx: number): number {
  const edge = shoulderY(s, z);
  const center = deckCY(s, z);
  return edge + (center - edge) * (1 - Math.pow(Math.abs(cx), 2.1));
}

function roofSurfaceY(s: VariantSpec, z: number, cx: number): number {
  const edge = roofEdgeY(s, z);
  const t = clamp01((z - s.zRoofRear) / (s.zRoofFront - s.zRoofRear));
  const dome = s.roofCrown * (0.35 + 0.65 * Math.pow(Math.max(0, Math.sin(Math.PI * t)), 0.8));
  return edge + dome * (1 - Math.pow(Math.abs(cx), 2.15));
}

function roofPointX(s: VariantSpec, z: number, cx: number): number {
  const t = clamp01((z - s.zRoofRear) / (s.zRoofFront - s.zRoofRear));
  return cx * (roofHalf(s, z) + s.roofWiden * Math.sin(Math.PI * t));
}

function bumperBulge(v: number, edge: number, recess: number): number {
  const rise = smoothstep(0, Math.max(0.02, edge), v);
  const fall = smoothstep(0.62, 1, v);
  return rise * lerp(1, recess, fall);
}

function frontHalf(s: VariantSpec): number {
  return sideTopX(s, s.zFenderEnd) + 0.008;
}

function rearHalf(s: VariantSpec): number {
  return sideTopX(s, s.zRearDeckEnd) + 0.008;
}

function frontBumperPoint(s: VariantSpec, u: number, v: number, out: THREE.Vector3): void {
  const uc = u * 2 - 1;
  const a = uc * s.frontAngMax;
  const bulge = bumperBulge(v, s.frontEdge, s.frontRecess);
  const zc = Math.cos(a * s.frontTurn);
  const z = s.zFenderEnd + (s.zNose - s.zFenderEnd) * zc * bulge;
  const x = frontHalf(s) * Math.sin((uc * Math.PI) / 2) * (0.97 + 0.03 * Math.sin(Math.PI * v));
  const top = lerp(hoodCY(s, s.zFenderEnd) - 0.012, shoulderY(s, s.zFenderEnd), Math.pow(Math.abs(uc), 1.5));
  const y = lerp(top, s.frontBottomY, v) + 0.012 * Math.sin(Math.PI * v) * (1 - uc * uc);
  out.set(x, y, z);
}

function rearBumperPoint(s: VariantSpec, u: number, v: number, out: THREE.Vector3): void {
  const uc = u * 2 - 1;
  const a = uc * s.rearAngMax;
  const bulge = bumperBulge(v, s.rearEdge, s.rearRecess);
  const zc = Math.cos(a * s.rearTurn);
  const z = s.zRearDeckEnd - (s.zRearDeckEnd - s.zTail) * zc * bulge;
  const x = rearHalf(s) * Math.sin((uc * Math.PI) / 2) * (0.97 + 0.03 * Math.sin(Math.PI * v));
  const top = lerp(deckCY(s, s.zRearDeckEnd) - 0.01, shoulderY(s, s.zRearDeckEnd), Math.pow(Math.abs(uc), 1.3));
  const y = lerp(top, s.rearBottomY, v) - 0.006 * Math.sin(Math.PI * v) * (1 - uc * uc);
  out.set(x, y, z);
}

function frontFaceZ(s: VariantSpec, xAbs: number, v = 0.35): number {
  const half = frontHalf(s);
  const xr = clamp(Math.abs(xAbs) / half, 0, 0.999);
  const aNorm = Math.asin(xr) / (Math.PI / 2);
  const zc = Math.cos(aNorm * s.frontAngMax * s.frontTurn);
  return s.zFenderEnd + (s.zNose - s.zFenderEnd) * zc * bumperBulge(v, s.frontEdge, s.frontRecess);
}

function rearFaceZ(s: VariantSpec, xAbs: number, v = 0.35): number {
  const half = rearHalf(s);
  const xr = clamp(Math.abs(xAbs) / half, 0, 0.999);
  const aNorm = Math.asin(xr) / (Math.PI / 2);
  const zc = Math.cos(aNorm * s.rearAngMax * s.rearTurn);
  return s.zRearDeckEnd - (s.zRearDeckEnd - s.zTail) * zc * bumperBulge(v, s.rearEdge, s.rearRecess);
}

// ─────────────────────────── Costruzione varianti ───────────────────────────

export function buildVariantCar(
  modelId: Exclude<CarModelId, "originale">,
  bodyPaint: number,
  kit: VariantKit,
): CarVisual {
  const spec = VARIANTS[modelId];
  const mats = kit.createMaterials(bodyPaint, {
    rimColor: spec.wheel.rimColor,
    accentColor: spec.wheel.accentColor,
  });
  const group = new THREE.Group();
  group.name = `car-${modelId}`;
  const panels: DeformablePanel[] = [];
  const parts: SimplePart[] = [];
  const glassPanes: GlassPane[] = [];

  const painted = (fn: ColorFn | undefined, base?: THREE.Color) => {
    return (u: number, v: number, out: THREE.Color) => {
      if (fn) fn(u, v, out);
      else out.copy(base ?? WHITE_C);
    };
  };

  // ── Cofano ──
  const hood = kit.makePanel(
    "hood",
    "Cofano",
    "front",
    kit.grid({
      nu: 22,
      nv: 28,
      point: (u, v, out) => {
        const cx = u * 2 - 1;
        const z = lerp(spec.zCowl, spec.zFenderEnd, v);
        out.set(cx * hoodHalf(spec, z), hoodSurfaceY(spec, z, cx), z);
      },
      outwardHint: new THREE.Vector3(0, 1, 0.1),
      color: painted(spec.colors.hood),
    }),
    mats.paint,
    { mass: 11, dentRadius: 0.52, maxDisplacement: 0.2, toughness: 0.95, detachThreshold: 3.4 },
  );
  panels.push(hood);

  // ── Paraurti anteriore ──
  const frontBumper = kit.makePanel(
    "frontBumper",
    "Paraurti anteriore",
    "front",
    kit.grid({
      nu: 36,
      nv: 18,
      point: (u, v, out) => frontBumperPoint(spec, u, v, out),
      outwardHint: new THREE.Vector3(0, 0.2, 1),
      color: painted(spec.colors.front),
    }),
    mats.paint,
    { mass: 8, dentRadius: 0.55, maxDisplacement: 0.22, toughness: 0.85, detachThreshold: 2.9 },
  );
  panels.push(frontBumper);

  // ── Parafanghi anteriori ──
  for (const side of [-1, 1] as const) {
    const label = side > 0 ? "dx" : "sx";
    const fender = kit.makePanel(
      `fender-${label}`,
      `Parafango anteriore ${label}`,
      side > 0 ? "right" : "left",
      kit.grid({
        nu: 14,
        nv: 26,
        point: (u, v, out) => {
          const z = lerp(spec.zCowl, spec.zFenderEnd, v);
          const innerX = hoodHalf(spec, z) + 0.006;
          const outerX = sideTopX(spec, z);
          const s = Math.sin((u * Math.PI) / 2);
          const arch = Math.exp(-Math.pow((z - 1.34) / 0.46, 2));
          const xAbs = lerp(innerX, outerX, s) + (spec.sideBulge * 0.55 * spec.sideRound + spec.fenderFlare * arch) * Math.sin(Math.PI * u);
          const y = lerp(hoodEdgeY(spec, z) - 0.003, shoulderY(spec, z), smoothstep(0, 1, u));
          out.set(side * xAbs, y, z);
        },
        outwardHint: new THREE.Vector3(side * 0.45, 1, 0),
        color: painted(spec.colors.fender),
      }),
      mats.paint,
      { mass: 6, dentRadius: 0.44, maxDisplacement: 0.15, toughness: 1.0, detachThreshold: 3.5 },
    );
    panels.push(fender);
  }

  // ── Portiere ──
  for (const side of [-1, 1] as const) {
    const label = side > 0 ? "dx" : "sx";
    const door = kit.makePanel(
      `door-${label}`,
      `Portiera ${label}`,
      side > 0 ? "right" : "left",
      kit.grid({
        nu: 22,
        nv: 26,
        point: (u, v, out) => {
          const z = lerp(spec.zDoorRear, spec.zCowl, v);
          const bottom = spec.bottomY + 0.025 * Math.sin(Math.PI * v);
          const top = shoulderY(spec, z) - 0.002;
          const y = lerp(bottom, top, u);
          out.set(side * sideSurfaceX(spec, z, u), y, z);
        },
        outwardHint: new THREE.Vector3(side, 0.15, 0),
        color: painted(spec.colors.door),
      }),
      mats.paint,
      { mass: 10, dentRadius: 0.56, maxDisplacement: 0.15, toughness: 1.05, detachThreshold: 3.9 },
    );
    panels.push(door);
  }

  // ── Fiancate posteriori ──
  for (const side of [-1, 1] as const) {
    const label = side > 0 ? "dx" : "sx";
    const quarter = kit.makePanel(
      `quarter-${label}`,
      `Fiancata posteriore ${label}`,
      side > 0 ? "right" : "left",
      kit.grid({
        nu: 22,
        nv: 26,
        point: (u, v, out) => {
          const z = lerp(spec.zRearDeckEnd, spec.zDoorRear, v);
          const bottom = spec.bottomY + 0.025 * Math.sin(Math.PI * v);
          const top = shoulderY(spec, z) - 0.002;
          const y = lerp(bottom, top, u);
          const hip = spec.haunch * Math.sin(Math.PI * v) * (0.25 + 0.75 * u);
          out.set(side * (sideSurfaceX(spec, z, u) + hip), y, z);
        },
        outwardHint: new THREE.Vector3(side, 0.15, 0),
        color: painted(spec.colors.quarter),
      }),
      mats.paint,
      { mass: 10, dentRadius: 0.56, maxDisplacement: 0.16, toughness: 1.15, detachThreshold: 4.3 },
    );
    panels.push(quarter);
  }

  // ── Tetto ──
  const roof = kit.makePanel(
    "roof",
    "Tetto",
    "top",
    kit.grid({
      nu: 22,
      nv: 22,
      point: (u, v, out) => {
        const cx = u * 2 - 1;
        const z = lerp(spec.zRoofRear, spec.zRoofFront, v);
        out.set(roofPointX(spec, z, cx), roofSurfaceY(spec, z, cx), z);
      },
      outwardHint: new THREE.Vector3(0, 1, 0),
      color: painted(spec.colors.roof),
    }),
    mats.paint,
    { detachable: false, mass: 16, dentRadius: 0.62, maxDisplacement: 0.09, toughness: 2.6, detachThreshold: 99 },
  );
  panels.push(roof);

  // ── Copertura posteriore / baule ──
  const rearDeck = kit.makePanel(
    "rearDeck",
    "Copertura posteriore",
    "rear",
    kit.grid({
      nu: 22,
      nv: 18,
      point: (u, v, out) => {
        const cx = u * 2 - 1;
        const z = lerp(spec.zRearDeckEnd, spec.zRearGlassBase, v);
        out.set(cx * deckHalf(spec, z), deckSurfaceY(spec, z, cx), z);
      },
      outwardHint: new THREE.Vector3(0, 1, 0),
      color: painted(spec.colors.deck),
    }),
    mats.paint,
    { mass: 7, dentRadius: 0.48, maxDisplacement: 0.11, toughness: 1.2, detachThreshold: 4.0 },
  );
  panels.push(rearDeck);

  // ── Paraurti posteriore ──
  const rearBumper = kit.makePanel(
    "rearBumper",
    "Paraurti posteriore",
    "rear",
    kit.grid({
      nu: 36,
      nv: 18,
      point: (u, v, out) => rearBumperPoint(spec, u, v, out),
      outwardHint: new THREE.Vector3(0, 0.2, -1),
      color: painted(spec.colors.rear),
    }),
    mats.paint,
    { mass: 8, dentRadius: 0.55, maxDisplacement: 0.22, toughness: 0.9, detachThreshold: 3.0 },
  );
  panels.push(rearBumper);

  // ── Vetri ──
  const windshieldGeo = kit.glassGrid(
    18,
    12,
    (u, v, out) => {
      const uc = u * 2 - 1;
      const hwBottom = hoodHalf(spec, spec.zCowl) + spec.windshield.widen;
      const hwTop = roofHalf(spec, spec.zRoofFront);
      const hw = lerp(hwBottom, hwTop, v) - spec.windshield.pinch * Math.sin(Math.PI * v);
      const z = lerp(spec.zCowl - 0.015, spec.zRoofFront, v) + spec.windshield.bow * Math.sin(Math.PI * v) * (1 - uc * uc);
      const yBottom = hoodSurfaceY(spec, spec.zCowl, uc) - 0.01;
      const yTop = roofSurfaceY(spec, spec.zRoofFront, uc);
      const y = lerp(yBottom, yTop, v) + spec.windshield.bulge * Math.sin(Math.PI * v) * (1 - uc * uc);
      out.set(uc * hw, y, z);
    },
    new THREE.Vector3(0, 0.55, 1),
  );
  glassPanes.push(
    kit.makeGlassPane("windshield", "Parabrezza", "front", windshieldGeo, 18, 12, mats.glassMaterial, spec.glassThresholds.windshield),
  );

  const rearGlassGeo = kit.glassGrid(
    14,
    10,
    (u, v, out) => {
      const uc = u * 2 - 1;
      const zBase = spec.zRearGlassBase;
      const zTop = spec.zRoofRear;
      const hwBottom = deckHalf(spec, zBase) - spec.rearGlass.inset;
      const hwTop = roofHalf(spec, zTop) - spec.rearGlass.inset;
      const hw = lerp(hwBottom, hwTop, v) - spec.rearGlass.pinch * Math.sin(Math.PI * v);
      const z = lerp(zBase, zTop, v) + spec.rearGlass.bow * Math.sin(Math.PI * v) * (1 - uc * uc);
      const yBottom = deckSurfaceY(spec, zBase, uc);
      const yTop = roofSurfaceY(spec, zTop, uc);
      const y = lerp(yBottom, yTop, v) - spec.rearGlass.bulge * Math.sin(Math.PI * v) * (1 - uc * uc);
      out.set(uc * hw, y, z);
    },
    new THREE.Vector3(0, 0.5, -1),
  );
  glassPanes.push(
    kit.makeGlassPane("rearGlass", "Lunotto", "rear", rearGlassGeo, 14, 10, mats.glassMaterial, spec.glassThresholds.rear),
  );

  for (const side of [-1, 1] as const) {
    const label = side > 0 ? "dx" : "sx";
    const sg = spec.sideGlass;
    const sideGeo = kit.glassGrid(
      8,
      14,
      (u, v, out) => {
        const zB = lerp(sg.bottomZ0, sg.bottomZ1, v);
        const zT = lerp(sg.topZ0, sg.topZ1, v);
        const z = lerp(zB, zT, u);
        const yB = shoulderY(spec, zB) + 0.012;
        const yT = roofEdgeY(spec, zT) + 0.012;
        const arch = Math.sin(Math.PI * u);
        const y = lerp(yB, yT, u) + sg.bulge * arch * Math.sin(Math.PI * v);
        const xB = sideTopX(spec, zB) + sg.bottomInset;
        const xT = roofHalf(spec, zT) - sg.topInset;
        const xAbs = lerp(xB, xT, u) + sg.bulge * arch * (0.45 + 0.55 * Math.sin(Math.PI * v));
        out.set(side * xAbs, y, z);
      },
      new THREE.Vector3(side, 0.2, 0),
    );
    glassPanes.push(
      kit.makeGlassPane(`sideGlass-${label}`, `Vetro laterale ${label}`, side > 0 ? "right" : "left", sideGeo, 8, 14, mats.glassMaterial, sg.threshold),
    );
  }

  // ── Scocca statica e dettagli ──
  const staticBatches = new Map<string, { mat: THREE.Material; castShadow: boolean; geometries: THREE.BufferGeometry[] }>();
  const addStatic = (geo: THREE.BufferGeometry, mat: THREE.Material, castShadow = true) => {
    const key = `${mat.uuid}|${castShadow ? 1 : 0}`;
    let batch = staticBatches.get(key);
    if (!batch) {
      batch = { mat, castShadow, geometries: [] };
      staticBatches.set(key, batch);
    }
    batch.geometries.push(geo);
  };

  const v3 = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

  // Vasca sottoscocca
  const minBody = Math.min(bodyHW(spec, spec.zCowl), bodyHW(spec, 0), bodyHW(spec, spec.zDoorRear), bodyHW(spec, spec.zRearDeckEnd));
  addStatic(
    kit.box(
      clamp(minBody * 2 - 0.14, 1.3, 1.62),
      0.3,
      spec.zFenderEnd - spec.zRearDeckEnd + 0.04,
      0,
      -0.17,
      (spec.zFenderEnd + spec.zRearDeckEnd) / 2,
    ),
    mats.tubMat,
  );

  // Minigonne e sottoporta
  for (const side of [-1, 1]) {
    addStatic(
      kit.box(0.1, 0.06, 1.76, side * (sideTopX(spec, 0) + spec.sideBulge * 0.55 + 0.02), -0.335, -0.02),
      mats.carbon,
    );
  }

  // Splitter anteriore e diffusore posteriore
  addStatic(
    kit.box(frontHalf(spec) * 2 * spec.lip.width, 0.03, spec.lip.depth, 0, spec.frontBottomY + spec.lip.yOffset, spec.zNose - spec.lip.depth * 0.45),
    mats.carbon,
  );
  addStatic(
    kit.box(rearHalf(spec) * 2 * spec.diffuser.width, 0.035, spec.diffuser.depth, 0, spec.rearBottomY + spec.diffuser.yOffset, spec.zTail + spec.diffuser.depth * 0.42),
    mats.carbon,
  );

  // Montanti e cornice del tetto, ricavati dai vertici dei vetri laterali
  const sg = spec.sideGlass;
  const bottomFrontX = sideTopX(spec, sg.bottomZ1) + sg.bottomInset;
  const topFrontX = roofHalf(spec, sg.topZ1) - sg.topInset;
  const bottomRearX = sideTopX(spec, sg.bottomZ0) + sg.bottomInset;
  const topRearX = roofHalf(spec, sg.topZ0) - sg.topInset;
  const pillarMaterial = spec.pillarMat === "body" ? mats.paintPlain : mats.carbon;
  const railMaterial = spec.railMat === "body" ? mats.paintPlain : mats.carbon;
  for (const side of [-1, 1]) {
    const s = side;
    const pillarParts: THREE.BufferGeometry[] = [];
    // Montante A
    pillarParts.push(
      kit.beam(
        v3(s * (bottomFrontX + 0.012), shoulderY(spec, sg.bottomZ1) + 0.012, sg.bottomZ1),
        v3(s * (topFrontX + 0.006), roofEdgeY(spec, sg.topZ1) + 0.018, sg.topZ1),
        0.05,
        0.048,
      ),
    );
    // Montante C/D
    pillarParts.push(
      kit.beam(
        v3(s * (topRearX + 0.006), roofEdgeY(spec, sg.topZ0) + 0.018, sg.topZ0),
        v3(s * (bottomRearX + 0.012), shoulderY(spec, sg.bottomZ0) + 0.012, sg.bottomZ0),
        0.07,
        0.05,
      ),
    );
    // Montanti intermedi (portiere posteriori / terzo finestrino)
    for (const pz of sg.pillars) {
      const bx = sideTopX(spec, pz) + sg.bottomInset + 0.012;
      const tx = roofHalf(spec, pz) - sg.topInset + 0.006;
      pillarParts.push(
        kit.beam(
          v3(s * bx, shoulderY(spec, pz) + 0.012, pz),
          v3(s * tx, roofEdgeY(spec, pz) + 0.018, pz),
          spec.sideRound < 0.3 ? 0.07 : 0.052,
          0.048,
        ),
      );
    }
    addStatic(kit.merge(pillarParts), pillarMaterial, true);

    // Cornice laterale del tetto
    const railParts: THREE.BufferGeometry[] = [];
    const zs = [spec.zRoofRear, lerp(spec.zRoofRear, spec.zRoofFront, 0.5), spec.zRoofFront];
    for (let k = 0; k < zs.length - 1; k++) {
      const za = zs[k];
      const zb = zs[k + 1];
      railParts.push(
        kit.beam(
          v3(s * (roofPointX(spec, za, 1) - 0.008), roofEdgeY(spec, za) + 0.018, za),
          v3(s * (roofPointX(spec, zb, 1) - 0.008), roofEdgeY(spec, zb) + 0.018, zb),
          0.045,
          0.045,
        ),
      );
    }
    addStatic(kit.merge(railParts), railMaterial, true);
  }

  // Passaruota
  const archX = spec.archX ?? sideTopX(spec, 0) - 0.02;
  for (const side of [-1, 1]) {
    for (const z of [1.345, -1.3]) {
      const archGeo = new THREE.CircleGeometry(spec.archRadius, 28);
      archGeo.rotateY((side * Math.PI) / 2);
      archGeo.translate(side * archX, -0.235, z);
      addStatic(archGeo, mats.archMat, false);
    }
  }

  // Meccanica sotto la scocca, motore e abitacolo
  addUnderbody(spec, kit, mats, addStatic);
  addEngine(spec, kit, mats, addStatic);
  addInterior(spec, kit, mats, addStatic);

  // Finiture comuni, dettagli specifici del modello, fari, fanali, specchietti e pezzo hero
  addDetails(modelId, spec, kit, mats, parts, addStatic, v3);

  // Una mesh per materiale per tutta la scocca statica.
  for (const batch of staticBatches.values()) {
    const merged = new THREE.Mesh(kit.merge(batch.geometries), batch.mat);
    merged.castShadow = batch.castShadow;
    merged.receiveShadow = true;
    group.add(merged);
  }

  // Ruote: i gruppi vanno aggiunti al gruppo auto, altrimenti restano fuori scena.
  const wheels = buildWheels(kit, mats, spec);
  for (const wheel of wheels) group.add(wheel.root);

  for (const panel of panels) group.add(panel.mesh);
  for (const pane of glassPanes) group.add(pane.mesh);
  for (const part of parts) group.add(part.mesh);

  const beamOpts: BeamOptions = {
    zNear: spec.zNose - 0.08,
    zFar: spec.zNose + 14.5,
    halfNear: 0.72,
    halfFar: 2.7,
    cx: 0.65,
    ...spec.beam,
  };
  const headlightBeams = new THREE.Mesh(kit.beamGeometry(beamOpts), mats.headlightBeamMaterial);
  headlightBeams.name = "headlight-beams";
  headlightBeams.visible = false;
  headlightBeams.renderOrder = 6;
  headlightBeams.frustumCulled = false;
  group.add(headlightBeams);

  return {
    group,
    panels,
    parts,
    glassPanes,
    wheels,
    headlightBeams,
    headlightBeamMaterial: mats.headlightBeamMaterial,
    paint: mats.paint,
    paintPlain: mats.paintPlain,
    lightRed: mats.lightRed,
    lightWhite: mats.lightWhite,
    lightHousing: mats.lightHousing,
    glassMaterial: mats.glassMaterial,
    shardMaterial: mats.shardMaterial,
  };
}

// ─────────────────────────── Riferimenti di ingombro ───────────────────────────

/** Altezza del parabrezza (stessa formula della griglia vetro) in un punto z, x. */
function windshieldYAt(spec: VariantSpec, z: number, x: number): number {
  const zBase = spec.zCowl - 0.015;
  const v = clamp01((zBase - z) / Math.max(0.05, zBase - spec.zRoofFront));
  const hwBottom = hoodHalf(spec, spec.zCowl) + spec.windshield.widen;
  const hwTop = roofHalf(spec, spec.zRoofFront);
  const hw = Math.max(0.08, lerp(hwBottom, hwTop, v) - spec.windshield.pinch * Math.sin(Math.PI * v));
  const uc = clamp(x / hw, -1, 1);
  const yBottom = hoodSurfaceY(spec, spec.zCowl, uc) - 0.01;
  const yTop = roofSurfaceY(spec, spec.zRoofFront, uc);
  return lerp(yBottom, yTop, v) + spec.windshield.bulge * Math.sin(Math.PI * v) * (1 - uc * uc);
}

/**
 * Quota interna del cielo dell'abitacolo (tetto, parabrezza o lunotto) nel punto x, z.
 * Serve a fermare poggiatesta e schienali sotto la lamiera senza forarla.
 */
function cabinCeilingY(spec: VariantSpec, z: number, x: number): number {
  if (z > spec.zRoofFront) return windshieldYAt(spec, Math.min(z, spec.zCowl - 0.015), x) - 0.018;
  if (z < spec.zRoofRear) {
    if (z >= spec.zRearGlassBase) {
      const t = clamp01((spec.zRoofRear - z) / Math.max(0.05, spec.zRoofRear - spec.zRearGlassBase));
      const cxRoof = clamp(x / Math.max(0.08, roofHalf(spec, spec.zRoofRear)), -0.95, 0.95);
      const cxDeck = clamp(x / Math.max(0.08, deckHalf(spec, spec.zRearGlassBase)), -0.95, 0.95);
      const yTop = roofSurfaceY(spec, spec.zRoofRear, cxRoof);
      const yBottom = deckSurfaceY(spec, spec.zRearGlassBase, cxDeck);
      return lerp(yTop, yBottom, t) - spec.rearGlass.bulge * Math.sin(Math.PI * t) - 0.018;
    }
    const zDeck = Math.max(z, spec.zRearDeckEnd);
    const cx = clamp(x / Math.max(0.08, deckHalf(spec, zDeck)), -0.95, 0.95);
    return deckSurfaceY(spec, zDeck, cx) - 0.02;
  }
  const cx = clamp(x / Math.max(0.08, roofHalf(spec, z)), -0.95, 0.95);
  return roofSurfaceY(spec, z, cx) - 0.02;
}

// ─────────────────────────── Motore, abitacolo, ruote ───────────────────────────

/** Motore anteriore: monoblocco, coppia di teste, aspirazione, scarichi, accessori e vano. */
function addFrontEngine(
  spec: VariantSpec,
  kit: VariantKit,
  mats: VariantMaterials,
  addStatic: (geo: THREE.BufferGeometry, mat: THREE.Material, castShadow?: boolean) => void,
): void {
  const v3 = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
  const bayLen = spec.zFenderEnd - spec.zCowl;
  const zE = lerp(spec.zCowl, spec.zFenderEnd, 0.48);
  const halfHood = hoodHalf(spec, zE);
  const W = clamp(halfHood * 2 * 0.58, 0.5, 0.7);
  const L = clamp(bayLen * 0.42, 0.46, 0.66);
  // Il tetto del vano è dato dal punto più basso del cofano sopra il motore.
  const top = Math.min(hoodSurfaceY(spec, zE, 0), hoodSurfaceY(spec, zE, clamp((W * 0.5) / halfHood, 0, 0.9))) - 0.03;

  // Basamento, coppa dell'olio e coperchio valvole colorato.
  addStatic(kit.box(W * 0.7, 0.2, L, 0, top - 0.31, zE), mats.darkMetal, false);
  addStatic(kit.box(W * 0.54, 0.07, L * 0.78, 0, top - 0.395, zE), mats.darkMetal, false);
  addStatic(kit.box(W * 0.84, 0.055, L * 0.88, 0, top - 0.057, zE), mats.engineAccent, false);
  // Collettore d'aspirazione: due condotti e corpo farfallato.
  addStatic(kit.box(0.15, 0.06, L * 0.72, -W * 0.35, top - 0.1, zE), mats.metal, false);
  for (const off of [-0.24, 0.24]) {
    addStatic(kit.cylinder(0.028, 0.028, 0.16, 6, -W * 0.25, top - 0.125, zE + off * L, 0, 0, 0.95), mats.metal, false);
  }
  addStatic(kit.cylinder(0.034, 0.034, 0.085, 6, -W * 0.35, top - 0.1, zE + L * 0.38, Math.PI / 2, 0, 0), mats.darkMetal, false);
  // Collettori di scarico laterali.
  for (const off of [-0.24, 0.24]) {
    addStatic(pipeGeo(v3(W * 0.36, top - 0.11, zE + off * L), v3(W * 0.47, top - 0.25, zE + off * L - 0.05), 0.022), mats.metal, false);
  }
  addStatic(kit.cylinder(0.03, 0.03, 0.026, 6, -W * 0.3, top - 0.026, zE + L * 0.25, 0, 0, 0), mats.engineAccent, false);

  // Pulegge anteriori.
  const zAcc = zE + L * 0.5 + 0.035;
  addStatic(kit.cylinder(0.062, 0.062, 0.035, 8, 0, top - 0.28, zAcc, Math.PI / 2, 0, 0), mats.metal, false);
  addStatic(kit.cylinder(0.044, 0.044, 0.03, 6, -W * 0.25, top - 0.19, zAcc, Math.PI / 2, 0, 0), mats.darkMetal, false);

  // Cassa filtro e batteria ai lati del vano.
  const zBox = spec.zCowl + 0.23;
  addStatic(kit.box(W * 0.44, 0.1, 0.25, -W * 0.3, top - 0.085, zBox), mats.carbon);
  addStatic(
    pipeGeo(v3(-W * 0.25, top - 0.095, zBox + 0.08), v3(-W * 0.25, top - 0.11, zE - L * 0.28), 0.034),
    mats.darkMetal,
    false,
  );
  addStatic(kit.box(0.18, 0.115, 0.24, W * 0.3, top - 0.09, zBox), mats.carbon);

  // Torrette sospensioni, longheroni e paratia antincendio.
  for (const side of [-1, 1]) {
    addStatic(kit.cylinder(0.095, 0.1, 0.15, 6, side * W * 0.68, top - 0.105, zE + 0.14), mats.darkMetal, false);
    addStatic(kit.box(0.05, 0.06, bayLen * 0.86, side * W * 0.62, top - 0.35, zE), mats.darkMetal, false);
  }
  addStatic(kit.box(W * 1.05, 0.26, 0.035, 0, top - 0.2, spec.zCowl + 0.015), mats.darkMetal, false);

  // Radiatore e ventola dietro la griglia.
  const zRad = spec.zNose - 0.16;
  const yRad = Math.max(spec.frontBottomY + 0.15, top - 0.28);
  addStatic(kit.box(W * 1.12, 0.22, 0.05, 0, yRad, zRad), mats.darkMetal, false);
  addStatic(torusGeo(0.09, 0.016, 0, yRad, zRad - 0.04), mats.darkMetal, false);
  addStatic(kit.cylinder(0.035, 0.035, 0.03, 6, 0, yRad, zRad - 0.06, Math.PI / 2, 0, 0), mats.metal, false);
  addStatic(kit.box(0.022, 0.165, 0.012, 0, yRad, zRad - 0.052), mats.carbon);
  addStatic(placeGeo(new THREE.BoxGeometry(0.022, 0.165, 0.012), 0, yRad, zRad - 0.052, 0, 0, Math.PI / 2), mats.carbon);
  addStatic(
    pipeGeo(v3(-W * 0.2, yRad + 0.095, zRad - 0.03), v3(-W * 0.2, top - 0.1, zE + L * 0.36), 0.02),
    mats.darkMetal,
    false,
  );
  addStatic(kit.cylinder(0.028, 0.028, 0.026, 6, W * 0.24, yRad + 0.122, zRad), mats.engineAccent, false);
}

/** Motore posteriore o centrale: teste contrapposte, plenum centrale, scarichi e ventola. */
function addRearEngine(
  spec: VariantSpec,
  kit: VariantKit,
  mats: VariantMaterials,
  addStatic: (geo: THREE.BufferGeometry, mat: THREE.Material, castShadow?: boolean) => void,
): void {
  const v3 = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
  const bayLen = spec.zRearGlassBase - spec.zRearDeckEnd;
  const zE = lerp(spec.zRearDeckEnd, spec.zRearGlassBase, 0.5);
  const halfDeck = deckHalf(spec, zE);
  const W = clamp(halfDeck * 2 * 0.55, 0.52, 0.7);
  const L = clamp(bayLen * 0.76, 0.34, 0.62);
  const top = Math.min(deckSurfaceY(spec, zE, 0), deckSurfaceY(spec, zE, clamp((W * 0.5) / halfDeck, 0, 0.9))) - 0.03;

  addStatic(kit.box(W * 0.66, 0.17, L * 0.9, 0, top - 0.28, zE), mats.darkMetal, false);
  addStatic(kit.box(W * 0.5, 0.06, L * 0.7, 0, top - 0.375, zE), mats.darkMetal, false);
  for (const side of [-1, 1]) {
    addStatic(kit.box(W * 0.3, 0.055, L * 0.86, side * W * 0.25, top - 0.057, zE), mats.engineAccent, false);
  }
  // Plenum centrale e un condotto per lato verso le teste.
  addStatic(kit.box(0.18, 0.065, L * 0.72, 0, top - 0.047, zE), mats.metal, false);
  for (const side of [-1, 1]) {
    addStatic(kit.cylinder(0.026, 0.026, 0.11, 6, side * W * 0.11, top - 0.095, zE, 0, 0, side * -1.15), mats.metal, false);
    addStatic(kit.box(0.04, 0.026, 0.14, side * W * 0.25, top - 0.022, zE), mats.darkMetal, false);
  }
  addStatic(kit.cylinder(0.028, 0.028, 0.024, 6, -W * 0.31, top - 0.026, zE + L * 0.28, 0, 0, 0), mats.engineAccent, false);

  // Scarichi laterali che scendono verso il sotto-scocca.
  for (const side of [-1, 1]) {
    addStatic(pipeGeo(v3(side * W * 0.36, top - 0.11, zE), v3(side * W * 0.46, top - 0.24, zE - 0.05), 0.022), mats.metal, false);
  }

  // Ventola di raffreddamento sul fronte del vano (lato abitacolo).
  const zFan = Math.min(zE + L * 0.5 + 0.025, spec.zRearGlassBase - 0.02);
  const yFan = top - 0.17;
  addStatic(torusGeo(0.085, 0.015, 0, yFan, zFan), mats.darkMetal, false);
  addStatic(kit.cylinder(0.035, 0.035, 0.03, 6, 0, yFan, zFan + 0.025, Math.PI / 2, 0, 0), mats.metal, false);
  addStatic(kit.box(0.02, 0.15, 0.011, 0, yFan, zFan + 0.012), mats.carbon);
  addStatic(placeGeo(new THREE.BoxGeometry(0.02, 0.15, 0.011), 0, yFan, zFan + 0.012, 0, 0, Math.PI / 2), mats.carbon);

  // Torrette e longheroni del vano motore.
  for (const side of [-1, 1]) {
    addStatic(kit.cylinder(0.085, 0.09, 0.15, 6, side * W * 0.59, top - 0.095, zE + 0.04), mats.darkMetal, false);
    addStatic(kit.box(0.05, 0.06, bayLen * 0.86, side * W * 0.58, top - 0.34, zE), mats.darkMetal, false);
  }
}

function addEngine(
  spec: VariantSpec,
  kit: VariantKit,
  mats: VariantMaterials,
  addStatic: (geo: THREE.BufferGeometry, mat: THREE.Material, castShadow?: boolean) => void,
): void {
  if (spec.engine === "front") addFrontEngine(spec, kit, mats, addStatic);
  else addRearEngine(spec, kit, mats, addStatic);
}

/** Sedili sportivi, plancia, strumentazione, console, volante e pannelli portiera. */
function addInterior(
  spec: VariantSpec,
  kit: VariantKit,
  mats: VariantMaterials,
  addStatic: (geo: THREE.BufferGeometry, mat: THREE.Material, castShadow?: boolean) => void,
): void {
  const zDash = spec.zCowl - 0.22;
  // La sommità della plancia resta sotto il parabrezza anche sulle coupé basse.
  const dashTop = Math.min(shoulderY(spec, zDash) + 0.012, windshieldYAt(spec, zDash, 0) - 0.085);
  const halfDash = Math.max(0.42, Math.min(0.72, sideTopX(spec, zDash) - 0.12));
  const zSeat = clamp(spec.zDoorRear + 0.14, spec.zRoofRear + 0.3, spec.zCowl - 0.5);
  const seatShoulder = shoulderY(spec, zSeat);
  const seatX = Math.min(0.36, sideTopX(spec, zSeat) * 0.39);
  const seatW = Math.min(0.44, seatX * 1.28);
  const cushionCenterY = seatShoulder - 0.127;
  const backBottom = seatShoulder - 0.155;
  const floorTop = seatShoulder - 0.195;

  // Pavimento abitativo.
  const floorFront = zDash + 0.02;
  const floorRear = spec.rearSeats ? zSeat - 1.0 : zSeat - 0.52;
  const floorHalf = Math.max(0.38, Math.min(0.72, sideTopX(spec, 0) - 0.13));
  addStatic(kit.box(floorHalf * 2, 0.035, floorFront - floorRear, 0, floorTop - 0.0175, (floorFront + floorRear) / 2), mats.interior, false);

  // Plancia, fascia in metallo e bocchette.
  addStatic(kit.box(halfDash * 2, 0.105, 0.2, 0, dashTop - 0.05, zDash), mats.interior, false);
  addStatic(kit.box(halfDash * 2 - 0.08, 0.05, 0.16, 0, dashTop + 0.01, zDash + 0.02), mats.interior, false);
  addStatic(kit.box(halfDash * 2 - 0.08, 0.016, 0.012, 0, dashTop - 0.02, zDash - 0.104), mats.metal, false);
  for (const side of [-1, 1]) {
    addStatic(kit.box(0.075, 0.032, 0.02, side * (halfDash - 0.15), dashTop - 0.006, zDash - 0.1), mats.darkMetal, false);
  }

  // Strumentazione davanti al guidatore: palpebra, due quadranti e aghi.
  addStatic(kit.box(0.36, 0.09, 0.16, -seatX, dashTop + 0.035, zDash + 0.004), mats.interior, false);
  for (const dx of [-0.055, 0.055]) {
    const gx = -seatX + dx;
    addStatic(kit.cylinder(0.052, 0.052, 0.014, 6, gx, dashTop + 0.02, zDash - 0.092, Math.PI / 2, 0, 0), mats.metal, false);
    addStatic(kit.box(0.006, 0.034, 0.006, gx, dashTop + 0.028, zDash - 0.107, 0, 0, dx > 0 ? -0.6 : 0.5), mats.engineAccent, false);
  }

  // Consolle centrale con schermo e prese d'aria.
  addStatic(kit.box(0.24, 0.15, 0.1, 0, dashTop - 0.04, zDash - 0.1), mats.interior, false);
  addStatic(kit.box(0.19, 0.088, 0.012, 0, dashTop + 0.008, zDash - 0.151), mats.metal, false);
  addStatic(kit.box(0.165, 0.067, 0.014, 0, dashTop + 0.008, zDash - 0.157), mats.carbon);
  for (const dx of [-0.07, 0.07]) {
    addStatic(kit.box(0.055, 0.032, 0.014, dx, dashTop - 0.06, zDash - 0.153), mats.darkMetal, false);
  }

  // Volante a tre razze e piantone.
  const wheelZ = zDash - 0.145;
  const wheelY = Math.max(dashTop - 0.015, seatShoulder - 0.005);
  const wheelR = 0.1;
  const tilt = -0.38;
  addStatic(placeGeo(new THREE.TorusGeometry(wheelR, 0.018, 4, 12), -seatX, wheelY, wheelZ, tilt), mats.interior, false);
  for (const ang of [0, Math.PI, -Math.PI / 2]) {
    const spoke = new THREE.BoxGeometry(0.028, wheelR * 0.9, 0.02);
    placeGeo(spoke, 0, wheelR * 0.5, 0, 0, 0, ang - Math.PI / 2);
    placeGeo(spoke, -seatX, wheelY, wheelZ, tilt);
    addStatic(spoke, mats.darkMetal, false);
  }
  addStatic(placeGeo(new THREE.CylinderGeometry(0.042, 0.042, 0.036, 6), -seatX, wheelY, wheelZ, Math.PI / 2 + tilt), mats.darkMetal, false);
  addStatic(
    pipeGeo(new THREE.Vector3(-seatX, wheelY, wheelZ + 0.015), new THREE.Vector3(-seatX, dashTop - 0.022, zDash + 0.02), 0.024),
    mats.darkMetal,
    false,
  );

  // Tunnel e consolle tra i sedili.
  const consoleFront = zDash - 0.105;
  const consoleRear = zSeat + 0.12;
  const consoleLen = Math.max(0.4, consoleFront - consoleRear);
  const consoleZ = (consoleFront + consoleRear) / 2;
  const consoleBodyTop = seatShoulder - 0.085;
  const consoleH = Math.max(0.07, consoleBodyTop - floorTop);
  addStatic(kit.box(0.19, consoleH, consoleLen, 0, floorTop + consoleH / 2, consoleZ), mats.interior, false);
  addStatic(kit.box(0.035, 0.01, consoleLen * 0.82, 0, consoleBodyTop + 0.003, consoleZ), mats.metal, false);
  const armLen = Math.min(0.36, consoleLen * 0.46);
  const armZ = lerp(consoleRear, consoleFront, 0.34);
  addStatic(kit.box(0.19, 0.05, armLen, 0, seatShoulder - 0.06, armZ), mats.interior, false);
  const zShift = consoleFront - Math.min(0.26, consoleLen * 0.45);
  addStatic(kit.box(0.1, 0.03, 0.16, 0, consoleBodyTop + 0.012, zShift), mats.darkMetal, false);
  addStatic(kit.cylinder(0.022, 0.022, 0.07, 5, 0, consoleBodyTop + 0.05, zShift, -0.18, 0, 0), mats.metal, false);
  addStatic(kit.box(0.06, 0.055, 0.06, 0, consoleBodyTop + 0.105, zShift - 0.012), mats.interior, false);

  // Pannelli interni delle portiere: rivestimento, inserto e bracciolo.
  const zCard = lerp(spec.zDoorRear, spec.zCowl, 0.48);
  const cardRear = spec.zDoorRear + 0.04;
  const cardFront = spec.zCowl - 0.06;
  const cardLen = Math.max(0.5, cardFront - cardRear);
  // Il pannello resta dentro la sagoma anche all'altezza della spalla portiera.
  const xCardBase = Math.min(sideSurfaceX(spec, zCard, 0.55) - 0.01, sideTopX(spec, zCard) - 0.005);
  for (const side of [-1, 1]) {
    const cardBottom = floorTop + 0.02;
    const cardTopY = shoulderY(spec, zCard) - 0.005;
    const cardH = cardTopY - cardBottom;
    if (cardH < 0.08) continue;
    addStatic(kit.box(0.035, cardH, cardLen, side * (xCardBase - 0.06), cardBottom + cardH / 2, (cardRear + cardFront) / 2), mats.interior, false);
    addStatic(kit.box(0.012, cardH * 0.46, cardLen * 0.56, side * (xCardBase - 0.083), cardBottom + cardH * 0.62, zCard), mats.seatMat, false);
    const armZ2 = clamp(zSeat + 0.1, cardRear + 0.16, cardFront - 0.16);
    addStatic(kit.box(0.075, 0.04, 0.46, side * (xCardBase - 0.098), cardBottom + cardH * 0.55, armZ2), mats.seatMat, false);
  }

  // Sedili anteriori: telaio, cuscino, schienale e poggiatesta.
  const roofTop = cabinCeilingY(spec, zSeat - 0.07, seatX);
  const backH = clamp(roofTop - backBottom - 0.058, 0.22, 0.56);
  const recline = -0.21;
  const zCush = zSeat + 0.19;
  for (const side of [-1, 1]) {
    const sx = side * seatX;
    addStatic(kit.box(seatW * 0.82, 0.04, 0.44, sx, floorTop + 0.052, zCush), mats.darkMetal, false);
    addStatic(softBlob(seatW * 0.4, 0.045, 0.21, sx, cushionCenterY, zCush), mats.seatMat, false);
    const backParts: { geo: THREE.BufferGeometry; mat: THREE.Material }[] = [
      { geo: softBlob(seatW * 0.41, backH * 0.52, 0.065, 0, backH * 0.49, 0.015), mat: mats.seatMat },
      { geo: kit.box(seatW * 0.36, 0.11, 0.085, 0, backH - 0.005, 0.012), mat: mats.seatMat },
      { geo: kit.box(seatW * 0.74, backH * 0.82, 0.035, 0, backH * 0.46, -0.052), mat: mats.darkMetal },
    ];
    for (const part of backParts) {
      placeGeo(part.geo, sx, backBottom, zSeat + 0.01, recline);
      addStatic(part.geo, part.mat, false);
    }
  }

  // Divanetto posteriore semplificato.
  if (spec.rearSeats) {
    const zRear = zSeat - 0.72;
    const rearShoulder = shoulderY(spec, zRear);
    const rearFloor = rearShoulder - 0.21;
    const benchW = Math.min(1.12, sideTopX(spec, zRear) * 1.62);
    const rearCushTop = rearShoulder - 0.1;
    const rearCushY = rearCushTop - 0.045;
    const zBench = zRear + 0.19;
    addStatic(kit.box(benchW, 0.085, 0.5, 0, rearFloor + 0.042, zBench), mats.darkMetal, false);
    addStatic(softBlob(benchW * 0.46, 0.05, 0.22, 0, rearCushY, zBench), mats.seatMat, false);
    const rearCeil = cabinCeilingY(spec, zRear - 0.05, benchW * 0.24);
    const rearBackBottom = rearCushTop - 0.02;
    const rearH = clamp(rearCeil - rearBackBottom - 0.058, 0.16, 0.42);
    const back = softBlob(benchW * 0.46, rearH * 0.5, 0.065, 0, rearH * 0.5, 0.01);
    placeGeo(back, 0, rearBackBottom, zRear, -0.17);
    addStatic(back, mats.seatMat, false);
    for (const side of [-1, 1]) {
      addStatic(kit.box(0.2, 0.08, 0.07, side * benchW * 0.24, rearBackBottom + rearH + 0.02, zRear + 0.02), mats.seatMat, false);
    }
  }

  // Piano di carico: chiude la vista verso l'asfalto dal lunotto.
  if (spec.cabinFill) {
    const cargoRear = spec.zRearGlassBase + 0.07;
    const cargoFront = (spec.rearSeats ? zSeat - 0.72 : zSeat) - 0.08;
    if (cargoFront - cargoRear > 0.06) {
      const zc = (cargoRear + cargoFront) / 2;
      const cargoY = shoulderY(spec, zc) - 0.13;
      const cargoHalf = Math.min(0.72, sideTopX(spec, zc) - 0.14);
      addStatic(kit.box(cargoHalf * 2, 0.04, cargoFront - cargoRear, 0, cargoY, zc), mats.interior, false);
    }
  }
}

// ─────────────────────────── Sotto-scocca e finiture ───────────────────────────

/** Pianale, longheroni, trasmissione, sospensioni, scarichi e serbatoio sotto la scocca. */
function addUnderbody(
  spec: VariantSpec,
  kit: VariantKit,
  mats: VariantMaterials,
  addStatic: AddStatic,
): void {
  const v3 = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
  const zMid = (spec.zFenderEnd + spec.zRearDeckEnd) / 2;
  const length = spec.zFenderEnd - spec.zRearDeckEnd;
  const pipeY = spec.bottomY - 0.008;
  const zAxleF = 1.34;
  const zAxleR = -1.3;
  const e = spec.engine === "front" ? lerp(spec.zCowl, spec.zFenderEnd, 0.48) : lerp(spec.zRearDeckEnd, spec.zRearGlassBase, 0.5);

  // Pianale e longheroni.
  addStatic(kit.box(Math.min(1.42, bodyHW(spec, zMid) * 1.55), 0.035, length - 0.3, 0, spec.bottomY + 0.02, zMid), mats.darkMetal, false);
  for (const side of [-1, 1]) {
    addStatic(kit.box(0.055, 0.045, length - 0.25, side * 0.36, spec.bottomY + 0.005, zMid), mats.darkMetal, false);
  }

  // Serbatoio carburante sotto la zona posteriore dell'abitacolo.
  const zTank = clamp(spec.zDoorRear - 0.18, spec.zRearDeckEnd + 0.55, spec.zCowl - 0.4);
  addStatic(kit.box(Math.min(0.82, bodyHW(spec, zTank) * 0.9), 0.11, 0.42, 0, spec.bottomY + 0.035, zTank), mats.tubMat);

  // Trasmissione: albero, differenziale, semiassi e bracci essenziali.
  addStatic(pipeGeo(v3(0, spec.bottomY - 0.012, 0.3), v3(0, pipeY + 0.035, zAxleR), 0.032), mats.metal, false);
  addStatic(softBlob(0.11, 0.1, 0.13, 0, pipeY + 0.04, zAxleR, 0, 0, 0, 6, 4), mats.darkMetal, false);
  for (const side of [-1, 1]) {
    addStatic(pipeGeo(v3(side * 0.08, pipeY + 0.04, zAxleR), v3(side * 0.72, pipeY + 0.04, zAxleR), 0.026), mats.darkMetal, false);
    addStatic(pipeGeo(v3(side * 0.38, pipeY + 0.01, zAxleF + 0.2), v3(side * 0.72, pipeY + 0.01, zAxleF), 0.024), mats.darkMetal, false);
    addStatic(pipeGeo(v3(side * 0.38, pipeY + 0.01, zAxleR - 0.22), v3(side * 0.72, pipeY + 0.01, zAxleR), 0.024), mats.darkMetal, false);
  }

  // Scarichi: dai collettori alle marmitte e ai terminali.
  const zMuffler = spec.zRearDeckEnd + 0.2;
  for (const side of [-1, 1]) {
    addStatic(kit.box(0.24, 0.085, 0.32, side * 0.29, pipeY + 0.005, zMuffler), mats.darkMetal, false);
    if (spec.engine === "front") {
      addStatic(pipeGeo(v3(side * 0.25, spec.bottomY + 0.02, e - 0.24), v3(side * 0.29, pipeY + 0.03, zMuffler + 0.18), 0.028), mats.metal, false);
    } else {
      addStatic(pipeGeo(v3(side * 0.3, spec.bottomY + 0.02, e - 0.04), v3(side * 0.29, pipeY + 0.03, zMuffler + 0.18), 0.028), mats.metal, false);
    }
    addStatic(pipeGeo(v3(side * 0.29, pipeY + 0.005, zMuffler - 0.16), v3(side * 0.4, pipeY, spec.zTail + 0.05), 0.026), mats.metal, false);
  }
}

/** Finiture esterne comuni: tergicristalli, cornici vetri, maniglie, tappo serbatoio e pinna. */
function addExteriorTrim(
  modelId: Exclude<CarModelId, "originale">,
  spec: VariantSpec,
  kit: VariantKit,
  mats: VariantMaterials,
  addStatic: AddStatic,
  v3: (x: number, y: number, z: number) => THREE.Vector3,
): void {
  const sg = spec.sideGlass;

  // Tergicristalli a riposo sul parabrezza.
  for (const side of [-1, 1] as const) {
    const x0 = side * 0.37;
    const x1 = side * 0.06;
    const z0 = spec.zCowl - 0.035;
    const z1 = spec.zCowl - 0.16;
    addStatic(
      kit.beam(
        v3(x0, windshieldYAt(spec, z0, x0) + 0.012, z0),
        v3(x1, windshieldYAt(spec, z1, x1) + 0.012, z1),
        0.022,
        0.016,
      ),
      mats.darkMetal,
      false,
    );
  }

  // Cornice inferiore dei finestrini laterali (battuta in gomma/nero).
  for (const side of [-1, 1] as const) {
    const parts: THREE.BufferGeometry[] = [];
    for (let k = 0; k < 2; k++) {
      const za = lerp(sg.bottomZ0, sg.bottomZ1, k / 2);
      const zb = lerp(sg.bottomZ0, sg.bottomZ1, (k + 1) / 2);
      parts.push(
        kit.beam(
          v3(side * (sideTopX(spec, za) + sg.bottomInset + 0.006), shoulderY(spec, za) + 0.008, za),
          v3(side * (sideTopX(spec, zb) + sg.bottomInset + 0.006), shoulderY(spec, zb) + 0.008, zb),
          0.028,
          0.022,
        ),
      );
    }
    addStatic(kit.merge(parts), mats.carbon, true);
  }

  // Maniglie porta (la GELÄNDE ha già le sue staffe metalliche).
  if (modelId !== "gclass") {
    const handleZ: number[] = [];
    if (sg.pillars.length === 0) {
      handleZ.push(lerp(sg.bottomZ1, sg.bottomZ0, 0.23));
    } else {
      const bPillar = sg.pillars[sg.pillars.length - 1];
      handleZ.push(bPillar + 0.14);
      handleZ.push(sg.pillars.length > 1 ? sg.pillars[0] + 0.14 : sg.bottomZ0 + 0.18);
    }
    for (const side of [-1, 1] as const) {
      for (const hz of handleZ) {
        const hy = shoulderY(spec, hz) - 0.105;
        const u = clamp01((hy - spec.bottomY) / Math.max(0.08, shoulderY(spec, hz) - spec.bottomY));
        const hx = sideSurfaceX(spec, hz, u) + 0.014;
        addStatic(kit.box(0.028, 0.034, 0.14, side * hx, hy, hz), mats.carbon);
      }
    }
  }

  // Tappo del serbatoio sul fianco posteriore destro.
  if (modelId !== "gclass") {
    const zFuel = Math.max(spec.zRearGlassBase - 0.5, spec.zRearDeckEnd + 0.28);
    const yFuel = shoulderY(spec, zFuel) - 0.12;
    const u = clamp01((yFuel - spec.bottomY) / Math.max(0.08, shoulderY(spec, zFuel) - spec.bottomY));
    const xFuel = sideSurfaceX(spec, zFuel, u) + 0.008;
    addStatic(kit.cylinder(0.052, 0.052, 0.012, 6, xFuel, yFuel, zFuel, 0, 0, Math.PI / 2), mats.metal, false);
  }

  // Pinna antenna sul tetto (la GT3 ha già la sua pinna).
  if (modelId !== "gt3") {
    const zFin = spec.zRoofRear + Math.min(0.2, (spec.zRoofFront - spec.zRoofRear) * 0.28);
    const cx = 0;
    const yFin = roofSurfaceY(spec, zFin, cx) + 0.028;
    addStatic(softBlob(0.032, 0.042, 0.085, 0, yFin, zFin, -0.25, 0, 0, 6, 4), mats.carbon);
  }
}

function buildWheels(kit: VariantKit, mats: VariantMaterials, spec: VariantSpec): WheelVisual[] {
  const wheels: WheelVisual[] = [];
  const w = spec.wheel;
  for (const side of [-1, 1] as const) {
    for (const front of [true, false]) {
      const root = new THREE.Group();
      root.name = `wheel-${front ? "front" : "rear"}-${side > 0 ? "dx" : "sx"}`;
      root.position.x = spec.wheelOutset;
      const spin = new THREE.Group();
      root.add(spin);

      const tire = new THREE.Mesh(kit.cylinder(0.35, 0.35, 0.3, 32, 0, 0, 0, 0, 0, Math.PI / 2), mats.rubber);
      tire.castShadow = true;
      tire.receiveShadow = true;
      spin.add(tire);

      const bed = new THREE.Mesh(
        kit.cylinder(w.bedRadius, w.bedRadius, 0.014, 24, side * 0.158, 0, 0, 0, 0, Math.PI / 2),
        mats.rimBed,
      );
      spin.add(bed);

      const rimParts: THREE.BufferGeometry[] = [];
      const ring = new THREE.TorusGeometry(w.ringRadius, w.ringTube, 10, 32);
      ring.applyMatrix4(new THREE.Matrix4().makeRotationY(Math.PI / 2));
      ring.translate(side * 0.17, 0, 0);
      rimParts.push(ring);
      for (let k = 0; k < w.spokes; k++) {
        const g = new THREE.BoxGeometry(0.034, w.ringRadius - 0.012, w.spokeWidth);
        g.translate(0, (w.ringRadius - 0.012) / 2, 0);
        g.applyMatrix4(new THREE.Matrix4().makeRotationX((k / w.spokes) * Math.PI * 2 + 0.31));
        g.translate(side * 0.172, 0, 0);
        rimParts.push(g);
      }
      rimParts.push(kit.cylinder(w.capRadius, w.capRadius, 0.04, 16, side * 0.18, 0, 0, 0, 0, Math.PI / 2));
      const rim = new THREE.Mesh(kit.merge(rimParts), mats.rimMat);
      rim.castShadow = true;
      spin.add(rim);

      const cap = new THREE.Mesh(
        kit.cylinder(w.capRadius * 0.55, w.capRadius * 0.55, w.capDepth, 12, side * (0.198 + w.capDepth * 0.2), 0, 0, 0, 0, Math.PI / 2),
        mats.engineAccent,
      );
      spin.add(cap);

      root.add(spin);
      // La posizione definitiva (connection.x + outset) viene applicata da Car.updateWheelVisuals.
      wheels.push({ root, spin, outset: spec.wheelOutset });
    }
  }
  return wheels;
}

// ─────────────────────────── Dettagli per modello ───────────────────────────

type AddStatic = (geo: THREE.BufferGeometry, mat: THREE.Material, castShadow?: boolean) => void;

function ellipsoid(
  rx: number,
  ry: number,
  rz: number,
  x: number,
  y: number,
  z: number,
  rxRot = 0,
  ryRot = 0,
  rzRot = 0,
): THREE.BufferGeometry {
  const g = new THREE.SphereGeometry(1, 16, 10);
  g.scale(rx, ry, rz);
  if (rxRot || ryRot || rzRot) g.applyMatrix4(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(rxRot, ryRot, rzRot)));
  g.translate(x, y, z);
  return g;
}

function addMirrors(
  spec: VariantSpec,
  kit: VariantKit,
  mats: VariantMaterials,
  parts: SimplePart[],
): void {
  const zM = spec.mirrorZ ?? spec.zCowl - 0.16;
  const xM = sideTopX(spec, zM) + 0.16;
  const yM = shoulderY(spec, zM) + spec.mirrorYOffset;
  const ms = spec.mirrorSize;
  const mat = spec.mirrorMat === "body" ? mats.paintPlain : mats.carbon;
  for (const side of [-1, 1] as const) {
    const label = side > 0 ? "dx" : "sx";
    const g = kit.merge([
      kit.box(ms.w, ms.h, ms.d, side * xM, yM, zM, 0, side * -0.2, 0),
      kit.box(0.12, ms.h * 0.36, 0.05, side * (xM - ms.w * 0.48), yM - ms.h * 0.28, zM + 0.03, 0, side * -0.15, side * 0.2),
    ]);
    parts.push(kit.makeSimplePart(`mirror-${label}`, `Specchietto ${label}`, side > 0 ? "right" : "left", g, mat, 1.15, 0.95));
  }
}

function addDetails(
  modelId: Exclude<CarModelId, "originale">,
  spec: VariantSpec,
  kit: VariantKit,
  mats: VariantMaterials,
  parts: SimplePart[],
  addStatic: AddStatic,
  v3: (x: number, y: number, z: number) => THREE.Vector3,
): void {
  addMirrors(spec, kit, mats, parts);
  addExteriorTrim(modelId, spec, kit, mats, addStatic, v3);

  const smallFins = (count: number, y: number, z: number, width: number, height: number, depth: number) => {
    for (let i = 0; i < count; i++) {
      const t = count === 1 ? 0 : i / (count - 1) - 0.5;
      addStatic(kit.box(0.028, height, depth, t * width, y, z), mats.carbon);
    }
  };

  if (modelId === "gt3") {
    // Roll-bar visibile dall'abitacolo
    const cage = mats.darkMetal;
    const floor = -0.02;
    const zA = 0.32;
    const zB = -0.48;
    const topA = roofEdgeY(spec, zA) - 0.07;
    const topB = roofEdgeY(spec, zB) - 0.07;
    for (const side of [-1, 1]) {
      const s = side;
      addStatic(kit.beam(v3(s * 0.5, floor, zA), v3(s * 0.44, topA, zA), 0.045, 0.045), cage, false);
      addStatic(kit.beam(v3(s * 0.52, floor, zB), v3(s * 0.46, topB, zB), 0.045, 0.045), cage, false);
      addStatic(kit.beam(v3(s * 0.44, topA, zA), v3(s * 0.46, topB, zB), 0.045, 0.045), cage, false);
      addStatic(kit.beam(v3(s * 0.52, floor, zB), v3(-s * 0.44, topA, zA), 0.04, 0.04), cage, false);
    }
    addStatic(kit.beam(v3(-0.44, topA, zA), v3(0.44, topA, zA), 0.045, 0.045), cage, false);
    addStatic(kit.beam(v3(-0.46, topB, zB), v3(0.46, topB, zB), 0.045, 0.045), cage, false);
    addStatic(kit.beam(v3(-0.46, roofEdgeY(spec, -0.72) - 0.08, -0.72), v3(0.46, roofEdgeY(spec, -0.72) - 0.08, -0.72), 0.04, 0.04), cage, false);
    // Presa d'aria sul tetto
    const scoopY = roofSurfaceY(spec, -0.12, 0) + 0.025;
    addStatic(kit.box(0.27, 0.09, 0.38, 0, scoopY, -0.12), mats.carbon);
    addStatic(kit.box(0.2, 0.035, 0.04, 0, scoopY + 0.005, 0.065, 0.25, 0, 0), mats.darkMetal);
    // Prese d'aria sul cofano
    for (const side of [-1, 1]) {
      const x = side * 0.27;
      const z = 1.62;
      const y = hoodSurfaceY(spec, z, x / hoodHalf(spec, z)) + 0.002;
      addStatic(kit.box(0.13, 0.01, 0.21, x, y, z, 0.04, side * 0.12, 0), mats.carbon);
    }
    // Griglia e minigonne
    addStatic(kit.box(1.12, 0.13, 0.06, 0, -0.09, spec.zNose + 0.005), mats.carbon);
    addStatic(kit.box(0.9, 0.025, 0.065, 0, -0.04, spec.zNose + 0.012), mats.darkMetal, false);
    for (const side of [-1, 1]) {
      const x = side * 0.64;
      const z = frontFaceZ(spec, x, 0.5) + 0.012;
      addStatic(kit.box(0.22, 0.15, 0.055, x, -0.08, z, 0, side * 0.24, 0), mats.carbon);
      // Endplate dello splitter
      addStatic(kit.box(0.035, 0.15, 0.24, side * frontHalf(spec) * 0.98, spec.frontBottomY + 0.075, spec.zNose - 0.09, 0, 0, side * 0.12), mats.carbon);
    }
    smallFins(4, spec.rearBottomY + 0.075, spec.zTail + 0.1, 0.8, 0.14, 0.22);
    // Pinna sul tetto
    addStatic(kit.box(0.035, 0.06, 0.18, 0, roofSurfaceY(spec, -0.46, 0) + 0.03, -0.46), mats.carbon, false);

    const yL = shoulderY(spec, 1.86) + 0.004;
    for (const side of [-1, 1] as const) {
      const label = side > 0 ? "dx" : "sx";
      // Cornice scura annegata nella fiancata, con la lente chiara in rilievo.
      addStatic(softBlob(0.155, 0.05, 0.18, side * 0.64, yL - 0.018, 1.86, -0.08, side * 0.16, 0, 6, 4), mats.carbon);
      const g = ellipsoid(0.135, 0.06, 0.16, side * 0.64, yL, 1.85, -0.08, side * 0.16, 0);
      parts.push(kit.makeSimplePart(`headlight-${label}`, `Faro anteriore ${label}`, "front", g, mats.lightWhite, 2.0, 2.4));
    }
    for (const side of [-1, 1] as const) {
      const label = side > 0 ? "dx" : "sx";
      const tx = side * 0.5;
      const tz = rearFaceZ(spec, tx, 0.3) - 0.022;
      const ty = 0.215;
      const g = kit.merge([
        kit.box(0.42, 0.07, 0.05, tx, ty, tz, 0, side * 0.14, 0),
        kit.box(0.13, 0.1, 0.05, side * 0.74, ty - 0.01, rearFaceZ(spec, 0.74, 0.3) - 0.02, 0, side * 0.44, 0),
      ]);
      parts.push(kit.makeSimplePart(`taillight-${label}`, `Fanale posteriore ${label}`, "rear", g, mats.lightRed, 1.4, 2.1));
    }
    // Barra luminosa centrale posteriore
    addStatic(kit.box(0.5, 0.035, 0.035, 0, 0.215, rearFaceZ(spec, 0, 0.3) - 0.01), mats.lightRed, false);
    // Alettone maggiorato
    const wing: THREE.BufferGeometry[] = [];
    wing.push(kit.box(1.95, 0.048, 0.4, 0, 0.745, -2.02, 0.12, 0, 0));
    for (const side of [-1, 1]) {
      wing.push(kit.box(0.035, 0.27, 0.48, side * 0.975, 0.72, -2.02));
      wing.push(kit.beam(v3(side * 0.44, deckSurfaceY(spec, -1.82, 0.5) + 0.01, -1.82), v3(side * 0.44, 0.72, -1.96), 0.055, 0.085));
    }
    parts.push(kit.makeSimplePart("spoiler", "Alettone posteriore", "rear", kit.merge(wing), mats.carbon, 5.6, 2.0));
    // Scarichi centrali
    for (const side of [-1, 1]) {
      addStatic(kit.cylinder(0.052, 0.058, 0.24, 14, side * 0.12, -0.22, spec.zTail + 0.03, Math.PI / 2, 0, 0), mats.metal);
      addStatic(kit.cylinder(0.036, 0.036, 0.01, 12, side * 0.12, -0.22, spec.zTail + 0.15, Math.PI / 2, 0, 0), mats.darkMetal, false);
    }
    return;
  }

  if (modelId === "lambo") {
    // Prese d'aria laterali e alette
    for (const side of [-1, 1]) {
      const z = -0.8;
      const x = sideSurfaceX(spec, z, 0.72) + 0.022;
      const sy = shoulderY(spec, z);
      addStatic(kit.box(0.04, 0.155, 0.4, side * x, sy - 0.07, z, 0, side * 0.04, side * 0.2), mats.carbon);
      addStatic(kit.box(0.035, 0.045, 0.34, side * (x + 0.008), sy - 0.005, z - 0.015, 0, side * 0.04, side * 0.18), mats.carbon);
      addStatic(kit.box(0.035, 0.14, 0.22, side * (x + 0.012), -0.22, -0.84, 0, 0, side * 0.26), mats.carbon);
      addStatic(kit.box(0.05, 0.03, 0.27, side * frontHalf(spec) * 0.97, spec.frontBottomY + 0.12, spec.zNose - 0.12, 0.1, 0, side * 0.2), mats.carbon);
    }
    // Alette del cofano motore
    for (let i = 0; i < 6; i++) {
      const z = lerp(-1.26, -1.9, i / 5);
      addStatic(kit.box(0.82, 0.024, 0.05, 0, deckSurfaceY(spec, z, 0.32) + 0.02, z, 0.18, 0, 0), mats.carbon);
    }
    // Griglia posteriore e diffusore
    addStatic(kit.box(1.16, 0.2, 0.055, 0, -0.04, rearFaceZ(spec, 0, 0.45) - 0.012), mats.carbon);
    addStatic(kit.box(1.05, 0.12, 0.055, 0, -0.11, spec.zNose + 0.005), mats.carbon);
    for (const side of [-1, 1]) {
      addStatic(kit.box(0.24, 0.16, 0.055, side * 0.64, -0.08, frontFaceZ(spec, 0.64, 0.5) + 0.012, 0, side * 0.25, 0), mats.carbon);
    }
    smallFins(5, spec.rearBottomY + 0.085, spec.zTail + 0.12, 0.94, 0.17, 0.28);

    for (const side of [-1, 1] as const) {
      const label = side > 0 ? "dx" : "sx";
      const x0 = side * 0.63;
      const z0 = frontFaceZ(spec, x0, 0.32) + 0.026;
      const y0 = 0.145;
      addStatic(softBlob(0.14, 0.105, 0.035, x0, y0 - 0.018, z0 - 0.008, 0, side * 0.22, 0, 6, 4), mats.carbon);
      const g = kit.merge([
        kit.box(0.034, 0.14, 0.04, x0, y0 - 0.055, z0),
        kit.box(0.15, 0.032, 0.04, x0 - 0.045, y0 + 0.02, z0, 0, 0, 0.75),
        kit.box(0.15, 0.032, 0.04, x0 + 0.045, y0 + 0.02, z0, 0, 0, -0.75),
      ]);
      parts.push(kit.makeSimplePart(`headlight-${label}`, `Faro anteriore ${label}`, "front", g, mats.lightWhite, 1.8, 2.3));

      const tx0 = side * 0.62;
      const tz0 = rearFaceZ(spec, tx0, 0.3) - 0.04;
      const ty0 = 0.14;
      const tg = kit.merge([
        kit.box(0.034, 0.15, 0.045, tx0, ty0 - 0.06, tz0),
        kit.box(0.16, 0.034, 0.045, tx0 - 0.048, ty0 + 0.018, tz0, 0, 0, 0.75),
        kit.box(0.16, 0.034, 0.045, tx0 + 0.048, ty0 + 0.018, tz0, 0, 0, -0.75),
      ]);
      parts.push(kit.makeSimplePart(`taillight-${label}`, `Fanale posteriore ${label}`, "rear", tg, mats.lightRed, 1.3, 2.0));
    }
    // Alettone a coda alta
    const wing: THREE.BufferGeometry[] = [];
    wing.push(kit.box(1.95, 0.05, 0.44, 0, 0.56, -2.06, 0.16, 0, 0));
    for (const side of [-1, 1]) {
      wing.push(kit.box(0.04, 0.34, 0.5, side * 0.975, 0.53, -2.06));
      wing.push(kit.box(0.05, 0.14, 0.42, side * 0.975, 0.69, -2.06));
      wing.push(kit.beam(v3(side * 0.38, deckSurfaceY(spec, -1.98, 0.5) + 0.01, -1.98), v3(side * 0.38, 0.54, -2.02), 0.06, 0.08));
    }
    parts.push(kit.makeSimplePart("spoiler", "Alettone posteriore", "rear", kit.merge(wing), mats.carbon, 5.2, 2.0));
    // Doppio scarico centrale
    for (const side of [-1, 1]) {
      addStatic(kit.cylinder(0.064, 0.072, 0.22, 14, side * 0.115, -0.08, spec.zTail + 0.0, Math.PI / 2, 0, 0), mats.metal);
      addStatic(kit.cylinder(0.044, 0.044, 0.012, 12, side * 0.115, -0.08, spec.zTail + 0.115, Math.PI / 2, 0, 0), mats.darkMetal, false);
    }
    return;
  }

  if (modelId === "ferrari") {
    // Prese d'aria sui parafanghi posteriori
    for (const side of [-1, 1]) {
      const z = -0.78;
      const x = sideSurfaceX(spec, z, 0.72) + 0.02;
      const sy = shoulderY(spec, z);
      addStatic(kit.box(0.036, 0.15, 0.36, side * x, sy - 0.07, z, 0, side * 0.04, side * 0.2), mats.carbon);
      addStatic(kit.box(0.03, 0.04, 0.3, side * (x + 0.008), sy - 0.01, z - 0.015, 0, side * 0.04, side * 0.16), mats.carbon);
      addStatic(kit.box(0.18, 0.016, 0.22, side * 0.25, hoodSurfaceY(spec, 1.62, 0.37) + 0.006, 1.62, 0.04, side * 0.15, 0), mats.carbon);
      addStatic(kit.box(0.2, 0.16, 0.055, side * 0.68, -0.07, frontFaceZ(spec, 0.68, 0.5) + 0.012, 0, side * 0.26, 0), mats.carbon);
    }
    // Griglia posteriore
    addStatic(kit.box(1.1, 0.2, 0.055, 0, 0.145, rearFaceZ(spec, 0, 0.3) - 0.012), mats.carbon);
    addStatic(kit.box(1.08, 0.13, 0.055, 0, -0.1, spec.zNose + 0.005), mats.carbon);
    smallFins(4, spec.rearBottomY + 0.085, spec.zTail + 0.11, 0.86, 0.16, 0.25);

    for (const side of [-1, 1] as const) {
      const label = side > 0 ? "dx" : "sx";
      const hx = side * 0.64;
      const hz = frontFaceZ(spec, hx, 0.28) + 0.02;
      const hy = shoulderY(spec, 1.86) - 0.02;
      addStatic(softBlob(0.195, 0.042, 0.13, hx, hy - 0.018, hz + 0.012, 0, side * 0.26, side * -0.06, 6, 4), mats.carbon);
      const g = ellipsoid(0.17, 0.05, 0.11, hx, hy, hz, 0, side * 0.26, side * -0.06);
      parts.push(kit.makeSimplePart(`headlight-${label}`, `Faro anteriore ${label}`, "front", g, mats.lightWhite, 1.8, 2.3));

      const tzA = rearFaceZ(spec, 0.54, 0.3) - 0.025;
      const tzB = rearFaceZ(spec, 0.7, 0.3) - 0.025;
      const tg = kit.merge([
        kit.cylinder(0.068, 0.068, 0.055, 18, side * 0.54, 0.165, tzA, Math.PI / 2, 0, 0),
        kit.cylinder(0.068, 0.068, 0.055, 18, side * 0.7, 0.165, tzB, Math.PI / 2, 0, 0),
      ]);
      parts.push(kit.makeSimplePart(`taillight-${label}`, `Fanale posteriore ${label}`, "rear", tg, mats.lightRed, 1.3, 2.0));
    }
    const spoiler: THREE.BufferGeometry[] = [];
    const sy = deckCY(spec, -2.0) + 0.04;
    spoiler.push(kit.box(1.56, 0.035, 0.24, 0, sy, -2.0, -0.1, 0, 0));
    for (const side of [-1, 1]) {
      spoiler.push(kit.box(0.035, 0.075, 0.25, side * 0.78, sy - 0.005, -2.0, -0.1, 0, 0));
    }
    parts.push(kit.makeSimplePart("spoiler", "Spoiler posteriore", "rear", kit.merge(spoiler), mats.carbon, 2.8, 1.9));
    for (const side of [-1, 1]) {
      addStatic(kit.cylinder(0.055, 0.062, 0.22, 14, side * 0.18, -0.18, spec.zTail + 0.02, Math.PI / 2, 0, 0), mats.metal);
    }
    return;
  }

  if (modelId === "m3") {
    // Doppio rene
    const noseZ = spec.zNose;
    const grilleY = 0.07;
    for (const side of [-1, 1]) {
      const gx = side * 0.135;
      addStatic(kit.box(0.25, 0.21, 0.055, gx, grilleY, noseZ + 0.012), mats.carbon);
      addStatic(kit.box(0.19, 0.155, 0.06, gx, grilleY, noseZ + 0.022), mats.darkMetal, false);
      for (let i = 0; i < 5; i++) {
        addStatic(kit.box(0.185, 0.013, 0.025, gx, grilleY - 0.06 + i * 0.03, noseZ + 0.052), mats.metal, false);
      }
      // Presa d'aria laterale e gill sul parafango
      addStatic(kit.box(0.24, 0.15, 0.055, side * 0.67, -0.08, frontFaceZ(spec, 0.67, 0.5) + 0.01, 0, side * 0.24, 0), mats.carbon);
      const gz = 0.84;
      const gxSide = sideSurfaceX(spec, gz, 0.58) + 0.03;
      addStatic(kit.box(0.05, 0.16, 0.3, side * gxSide, shoulderY(spec, gz) - 0.13, gz, 0, 0, side * -0.28), mats.carbon);
      addStatic(kit.box(0.17, 0.014, 0.22, side * 0.27, hoodSurfaceY(spec, 1.58, 0.39) + 0.006, 1.58, 0.04, side * 0.1, 0), mats.carbon);
    }
    addStatic(kit.box(1.16, 0.11, 0.06, 0, spec.frontBottomY + 0.17, noseZ + 0.015), mats.carbon);
    addStatic(kit.box(0.9, 0.025, 0.062, 0, spec.frontBottomY + 0.21, noseZ + 0.02), mats.darkMetal, false);
    smallFins(3, spec.rearBottomY + 0.08, spec.zTail + 0.09, 0.7, 0.14, 0.2);

    for (const side of [-1, 1] as const) {
      const label = side > 0 ? "dx" : "sx";
      const hx = side * 0.66;
      const hz = frontFaceZ(spec, hx, 0.22) + 0.016;
      const hy = 0.255;
      addStatic(kit.box(0.38, 0.075, 0.06, hx, hy - 0.006, hz - 0.022, 0.02, side * 0.26, side * -0.04), mats.carbon);
      const g = kit.merge([
        kit.box(0.34, 0.055, 0.09, hx, hy, hz, 0.02, side * 0.26, side * -0.04),
        kit.box(0.15, 0.045, 0.08, side * 0.52, hy - 0.008, hz - 0.035, 0.02, side * 0.2, 0),
      ]);
      parts.push(kit.makeSimplePart(`headlight-${label}`, `Faro anteriore ${label}`, "front", g, mats.lightWhite, 2.0, 2.4));

      const tz = rearFaceZ(spec, 0.58, 0.3) - 0.022;
      const tg = kit.merge([
        kit.box(0.38, 0.065, 0.05, side * 0.58, 0.325, tz, 0, side * 0.1, 0),
        kit.box(0.075, 0.17, 0.05, side * 0.75, 0.255, rearFaceZ(spec, 0.76, 0.3) - 0.016, 0, side * 0.32, 0),
      ]);
      parts.push(kit.makeSimplePart(`taillight-${label}`, `Fanale posteriore ${label}`, "rear", tg, mats.lightRed, 1.4, 2.1));
    }
    const spoiler: THREE.BufferGeometry[] = [];
    const sy = deckCY(spec, -1.99) + 0.03;
    spoiler.push(kit.box(1.46, 0.03, 0.19, 0, sy, -2.0, -0.13, 0, 0));
    for (const side of [-1, 1]) {
      spoiler.push(kit.box(0.035, 0.06, 0.19, side * 0.73, sy - 0.005, -2.0, -0.13, 0, 0));
    }
    parts.push(kit.makeSimplePart("spoiler", "Spoiler del baule", "rear", kit.merge(spoiler), mats.carbon, 2.6, 1.8));
    for (const side of [-1, 1]) {
      for (const dx of [0.45, 0.585]) {
        addStatic(kit.cylinder(0.043, 0.047, 0.2, 12, side * dx, spec.rearBottomY + 0.07, spec.zTail + 0.035, Math.PI / 2, 0, 0), mats.metal);
      }
    }
    addStatic(kit.box(0.62, 0.11, 0.04, 0, -0.09, spec.zTail - 0.002), mats.carbon, false);
    return;
  }

  if (modelId === "panda") {
    // Cladding laterale e paraurti
    for (const side of [-1, 1]) {
      addStatic(kit.box(0.06, 0.12, 1.78, side * (sideTopX(spec, 0) + 0.03), spec.bottomY + 0.085, -0.02), mats.carbon);
    }
    // Barre sul tetto
    const railY = roofEdgeY(spec, -0.7) + 0.075;
    for (const side of [-1, 1]) {
      addStatic(kit.box(0.05, 0.05, 1.92, side * (roofHalf(spec, -0.7) - 0.06), railY, -0.66), mats.carbon);
      addStatic(kit.box(0.085, 0.09, 0.06, side * (roofHalf(spec, -0.7) - 0.06), railY - 0.035, 0.22), mats.carbon);
      addStatic(kit.box(0.085, 0.09, 0.06, side * (roofHalf(spec, -0.7) - 0.06), railY - 0.035, -1.52), mats.carbon);
    }
    for (const z of [-1.22, -0.12]) {
      addStatic(kit.box(1.44, 0.04, 0.055, 0, railY + 0.045, z), mats.carbon);
    }
    // Griglia e presa d'aria inferiori
    addStatic(kit.box(0.62, 0.11, 0.05, 0, 0.385, spec.zNose + 0.005), mats.carbon);
    addStatic(kit.box(0.52, 0.018, 0.025, 0, 0.365, spec.zNose + 0.034), mats.metal, false);
    addStatic(kit.box(0.52, 0.018, 0.025, 0, 0.41, spec.zNose + 0.034), mats.metal, false);
    addStatic(kit.box(1.1, 0.12, 0.055, 0, spec.frontBottomY + 0.19, spec.zNose + 0.008), mats.carbon);
    addStatic(kit.box(0.44, 0.12, 0.04, 0, 0.42, rearFaceZ(spec, 0, 0.3) - 0.01), mats.darkMetal, false);

    for (const side of [-1, 1] as const) {
      const label = side > 0 ? "dx" : "sx";
      const hx = side * 0.61;
      const hz = frontFaceZ(spec, hx, 0.36) + 0.018;
      const g = ellipsoid(0.105, 0.105, 0.06, hx, 0.455, hz, 0, side * 0.12, 0);
      parts.push(kit.makeSimplePart(`headlight-${label}`, `Faro anteriore ${label}`, "front", g, mats.lightWhite, 1.5, 2.0));
      addStatic(kit.cylinder(0.122, 0.122, 0.035, 18, hx, 0.455, hz - 0.022, Math.PI / 2, 0, 0), mats.carbon, false);

      const tx = side * 0.74;
      const tz = rearFaceZ(spec, tx, 0.3) - 0.022;
      const tg = kit.box(0.105, 0.23, 0.055, tx, 0.47, tz, 0, side * 0.18, 0);
      parts.push(kit.makeSimplePart(`taillight-${label}`, `Fanale posteriore ${label}`, "rear", tg, mats.lightRed, 1.2, 1.9));
    }
    // Alettone sul tetto
    const spY = roofEdgeY(spec, -1.84) + 0.02;
    const spoiler = kit.merge([
      kit.box(1.3, 0.035, 0.16, 0, spY, -1.87, -0.14, 0, 0),
      kit.box(0.045, 0.07, 0.17, -0.65, spY - 0.01, -1.87, -0.14, 0, 0),
      kit.box(0.045, 0.07, 0.17, 0.65, spY - 0.01, -1.87, -0.14, 0, 0),
    ]);
    parts.push(kit.makeSimplePart("spoiler", "Alettone del tetto", "rear", spoiler, mats.carbon, 1.8, 1.6));
    addStatic(kit.cylinder(0.038, 0.042, 0.2, 12, 0.48, spec.rearBottomY + 0.055, spec.zTail + 0.035, Math.PI / 2, 0, 0), mats.metal);
    return;
  }

  if (modelId === "porsche") {
    // Griglie sul cofano e branchie laterali
    for (const side of [-1, 1]) {
      addStatic(kit.box(0.17, 0.015, 0.2, side * 0.25, hoodSurfaceY(spec, 1.6, side * 0.44) + 0.006, 1.6, 0.04, side * 0.16, 0), mats.carbon);
      const z = -0.78;
      const x = sideSurfaceX(spec, z, 0.72) + 0.02;
      const sy = shoulderY(spec, z);
      addStatic(kit.box(0.036, 0.15, 0.36, side * x, sy - 0.07, z, 0, side * 0.04, side * 0.2), mats.carbon);
      addStatic(kit.box(0.03, 0.04, 0.3, side * (x + 0.008), sy - 0.01, z - 0.015, 0, side * 0.04, side * 0.16), mats.carbon);
      addStatic(kit.box(0.22, 0.15, 0.055, side * 0.66, -0.07, frontFaceZ(spec, 0.66, 0.5) + 0.012, 0, side * 0.24, 0), mats.carbon);
    }
    // Alette del cofano motore
    for (let i = 0; i < 6; i++) {
      const z = lerp(-1.16, -1.86, i / 5);
      addStatic(kit.box(0.8, 0.024, 0.05, 0, deckSurfaceY(spec, z, 0.32) + 0.022, z, 0.18, 0, 0), mats.carbon);
    }
    // Griglia anteriore e diffusore
    addStatic(kit.box(1.06, 0.13, 0.055, 0, -0.1, spec.zNose + 0.005), mats.carbon);
    smallFins(4, spec.rearBottomY + 0.085, spec.zTail + 0.11, 0.86, 0.16, 0.25);
    addStatic(kit.box(1.02, 0.18, 0.055, 0, 0.13, rearFaceZ(spec, 0, 0.3) - 0.01), mats.carbon);
    // Scarichi alti sul cofano motore
    for (const side of [-1, 1]) {
      const z = -1.1;
      const y = deckSurfaceY(spec, z, side * 0.18) + 0.055;
      addStatic(kit.cylinder(0.052, 0.06, 0.22, 14, side * 0.2, y, z, 0.6, 0, 0), mats.metal);
      addStatic(kit.cylinder(0.036, 0.036, 0.012, 12, side * 0.2, y + 0.075, z - 0.05, 0.6, 0, 0), mats.darkMetal, false);
    }
    for (const side of [-1, 1] as const) {
      const label = side > 0 ? "dx" : "sx";
      const hx = side * 0.65;
      const hz = frontFaceZ(spec, hx, 0.26) + 0.012;
      const hy = shoulderY(spec, 1.84) - 0.008;
      addStatic(softBlob(0.148, 0.062, 0.192, hx, hy - 0.016, hz + 0.008, -0.05, side * 0.16, 0, 6, 4), mats.carbon);
      const g = ellipsoid(0.125, 0.075, 0.17, hx, hy, hz, -0.05, side * 0.16, 0);
      parts.push(kit.makeSimplePart(`headlight-${label}`, `Faro anteriore ${label}`, "front", g, mats.lightWhite, 1.9, 2.3));

      const tx = side * 0.56;
      const tz = rearFaceZ(spec, tx, 0.25) - 0.022;
      const tg = kit.box(0.26, 0.06, 0.05, tx, 0.2, tz, 0, side * 0.12, 0);
      parts.push(kit.makeSimplePart(`taillight-${label}`, `Fanale posteriore ${label}`, "rear", tg, mats.lightRed, 1.3, 2.0));
    }
    // Barra luminosa posteriore a tutta larghezza
    addStatic(kit.box(1.24, 0.036, 0.04, 0, 0.2, rearFaceZ(spec, 0, 0.25) - 0.012), mats.lightRed, false);
    // Spoiler attivo
    const sy = deckCY(spec, -1.98) + 0.055;
    const spoiler: THREE.BufferGeometry[] = [];
    spoiler.push(kit.box(1.52, 0.035, 0.26, 0, sy, -1.98, 0.1, 0, 0));
    for (const side of [-1, 1]) {
      spoiler.push(kit.box(0.035, 0.105, 0.28, side * 0.76, sy - 0.005, -1.98, 0.1, 0, 0));
    }
    parts.push(kit.makeSimplePart("spoiler", "Spoiler attivo", "rear", kit.merge(spoiler), mats.carbon, 2.9, 1.9));
    return;
  }

  // ── GELÄNDE ──
  const noseZ = spec.zNose;
  // Griglia a tre barre
  addStatic(kit.box(0.94, 0.25, 0.06, 0, 0.615, noseZ + 0.006), mats.carbon);
  for (const y of [0.545, 0.615, 0.685]) {
    addStatic(kit.box(0.87, 0.024, 0.035, 0, y, noseZ + 0.048), mats.metal, false);
  }
  addStatic(kit.cylinder(0.06, 0.06, 0.03, 18, 0, 0.615, noseZ + 0.07, Math.PI / 2, 0, 0), mats.metal, false);
  addStatic(kit.cylinder(0.038, 0.038, 0.035, 16, 0, 0.615, noseZ + 0.085, Math.PI / 2, 0, 0), mats.carbon, false);
  // Paraurti inferiore
  addStatic(kit.box(1.45, 0.11, 0.06, 0, spec.frontBottomY + 0.18, noseZ + 0.006), mats.carbon);
  // Modanatura laterale, maniglie e passaruota squadrati
  for (const side of [-1, 1]) {
    const stripX = sideTopX(spec, -0.05) + 0.016;
    addStatic(kit.box(0.032, 0.05, 2.08, side * stripX, shoulderY(spec, -0.05) - 0.29, -0.05), mats.carbon);
    for (const hz of [0.34, -0.24]) {
      addStatic(kit.box(0.045, 0.035, 0.17, side * (sideTopX(spec, hz) + 0.022), shoulderY(spec, hz) - 0.17, hz), mats.darkMetal);
    }
    addStatic(kit.box(0.03, 0.045, 0.24, side * (sideTopX(spec, 0.95) + 0.02), shoulderY(spec, 0.95) - 0.2, 0.95), mats.metal, false);
    const xFlare = sideTopX(spec, 0) + 0.055;
    for (const z of [1.34, -1.3]) {
      addStatic(kit.box(0.08, 0.15, 0.92, side * xFlare, 0.015, z), mats.carbon);
      addStatic(kit.box(0.08, 0.32, 0.11, side * xFlare, -0.12, z + 0.5), mats.carbon);
      addStatic(kit.box(0.08, 0.32, 0.11, side * xFlare, -0.12, z - 0.5), mats.carbon);
    }
    addStatic(kit.box(0.15, 0.04, 1.86, side * (sideTopX(spec, 0) + 0.085), -0.395, -0.04), mats.darkMetal);
    addStatic(kit.box(0.155, 0.014, 1.8, side * (sideTopX(spec, 0) + 0.085), -0.372, -0.04), mats.metal, false);
    // Scarichi laterali
    addStatic(kit.cylinder(0.04, 0.044, 0.62, 12, side * (sideTopX(spec, 0) + 0.04), -0.35, -1.68, Math.PI / 2, 0, 0), mats.metal);
  }
  // Barre sul tetto e visiera anteriore
  const roofY = roofEdgeY(spec, -0.6) + 0.075;
  for (const side of [-1, 1]) {
    addStatic(kit.box(0.05, 0.05, 2.3, side * (roofHalf(spec, -0.5) - 0.06), roofY, -0.55), mats.carbon);
    for (const z of [0.52, -0.6, -1.62]) {
      addStatic(kit.box(0.08, 0.085, 0.06, side * (roofHalf(spec, -0.5) - 0.06), roofY - 0.035, z), mats.carbon);
    }
  }
  for (const z of [-1.42, 0.28]) {
    addStatic(kit.box(1.6, 0.04, 0.055, 0, roofY + 0.042, z), mats.carbon);
  }
  addStatic(kit.box(1.54, 0.04, 0.17, 0, roofEdgeY(spec, 0.72) + 0.045, 0.76, 0.12, 0, 0), mats.carbon);
  // Supporto ruota di scorta
  addStatic(kit.cylinder(0.13, 0.13, 0.1, 16, 0.06, 0.58, spec.zTail - 0.025, Math.PI / 2, 0, 0), mats.darkMetal);
  for (const side of [-1, 1]) {
    const hx = side * 0.65;
    const hz = frontFaceZ(spec, hx, 0.3) + 0.02;
    addStatic(kit.cylinder(0.128, 0.128, 0.04, 20, hx, 0.62, hz - 0.012, Math.PI / 2, 0, 0), mats.carbon, false);
    // Base delle frecce sui parafanghi
    addStatic(kit.box(0.17, 0.045, 0.21, side * 0.84, shoulderY(spec, 1.72) + 0.022, 1.72), mats.carbon, false);
    // Piccole luci posteriori ausiliarie
    addStatic(kit.box(0.16, 0.05, 0.05, side * 0.63, 0.73, rearFaceZ(spec, 0.63, 0.25) - 0.01), mats.lightRed, false);
  }
  for (const side of [-1, 1] as const) {
    const label = side > 0 ? "dx" : "sx";
    const hx = side * 0.65;
    const hz = frontFaceZ(spec, hx, 0.3) + 0.03;
    const lens = ellipsoid(0.1, 0.1, 0.06, hx, 0.62, hz);
    const indicator = kit.box(0.12, 0.045, 0.14, side * 0.84, shoulderY(spec, 1.72) + 0.06, 1.72);
    parts.push(kit.makeSimplePart(`headlight-${label}`, `Faro anteriore ${label}`, "front", kit.merge([lens, indicator]), mats.lightWhite, 1.8, 2.3));

    const tx = side * 0.82;
    const tz = rearFaceZ(spec, tx, 0.32) - 0.025;
    const tg = kit.box(0.11, 0.23, 0.055, tx, 0.53, tz, 0, side * 0.25, 0);
    parts.push(kit.makeSimplePart(`taillight-${label}`, `Fanale posteriore ${label}`, "rear", tg, mats.lightRed, 1.3, 2.0));
  }
  // Ruota di scorta sul portellone
  const spare: THREE.BufferGeometry[] = [];
  const tyre = kit.cylinder(0.33, 0.33, 0.2, 24, 0, 0, 0, Math.PI / 2, 0, 0);
  spare.push(tyre);
  const cover = new THREE.TorusGeometry(0.26, 0.07, 10, 24);
  cover.translate(0, 0, 0.1);
  spare.push(cover);
  const spareGeo = kit.merge(spare);
  spareGeo.translate(0.06, 0.58, spec.zTail - 0.16);
  parts.push(kit.makeSimplePart("spare", "Ruota di scorta", "rear", spareGeo, mats.rubber, 8.5, 3.0));
}
