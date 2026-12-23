/**
 * Catalogo dei tracciati: dati puri, senza Three.js né Rapier.
 * Ogni pista descrive geometria, dimensioni, griglia, checkpoint e giri.
 */

export type TrackId = "otto" | "gp" | "rally";
export type TrackSurface = "asphalt" | "dirt";

export const TRACK_IDS: readonly TrackId[] = ["otto", "gp", "rally"] as const;

export interface TrackGridDef {
  frontU: number;
  rowStepU: number;
  lateral: number;
}

export interface TrackDef {
  id: TrackId;
  name: string;
  buttonLabel: string;
  tagline: string;
  /** "eight": formula storica dell'otto; "spline": circuito chiuso da punti di controllo. */
  layout: "eight" | "spline";
  /** Fondo della pista: l'asfalto resta invariato, lo sterrato cambia solo resa ed effetti. */
  surface: TrackSurface;
  samples: number;
  halfWidth: number;
  kerbWidth: number;
  wallOffset: number;
  wallThickness: number;
  wallLower: number;
  wallUpper: number;
  startU: number;
  spawnU: number;
  cpUs: readonly number[];
  crossingUs: readonly number[];
  crossingClearRadius: number;
  raceLaps: number;
  elevated: boolean;
  grid: TrackGridDef;
  /** Punti di controllo XZ del centrolinea (solo layout "spline"). */
  controlPoints?: readonly (readonly [number, number])[];
  /** Profilo altimetrico periodico: coppie [u, quota in metri]. */
  elevationNodes?: readonly (readonly [number, number])[];
}

const GP_FRONT_U = 0.993;
const GP_ROW_STEP_U = 7.2 / 1208;
const GP_SPAWN_U = GP_FRONT_U - 2 * GP_ROW_STEP_U;

const RALLY_LENGTH = 1135.6;
const RALLY_FRONT_U = 0.985;
const RALLY_ROW_STEP_U = 7.2 / RALLY_LENGTH;
const RALLY_SPAWN_U = RALLY_FRONT_U - 2 * RALLY_ROW_STEP_U;

export const TRACK_DEFS: Record<TrackId, TrackDef> = {
  otto: {
    id: "otto",
    name: "CIRCUITO OTTO",
    buttonLabel: "OTTO",
    tagline: "L'incrocio a raso originale: due rami, una sola traiettoria.",
    layout: "eight",
    surface: "asphalt",
    samples: 640,
    halfWidth: 7.4,
    kerbWidth: 0.8,
    wallOffset: 9.6,
    wallThickness: 0.26,
    wallLower: 0.6,
    wallUpper: 0.28,
    startU: 0,
    spawnU: 0.96,
    cpUs: [0.125, 0.375, 0.625, 0.875],
    crossingUs: [0.25, 0.75],
    crossingClearRadius: 14,
    raceLaps: 8,
    elevated: false,
    grid: { frontU: 0.985, rowStepU: 0.0125, lateral: 2.7 },
  },
  gp: {
    id: "gp",
    name: "GP VALLATA",
    buttonLabel: "GP VALLATA",
    tagline: "Salite, discese, tornante ed esse: il tracciato da gara.",
    layout: "spline",
    surface: "asphalt",
    samples: 1024,
    halfWidth: 8.2,
    kerbWidth: 0.9,
    wallOffset: 10.7,
    wallThickness: 0.28,
    wallLower: 0.62,
    wallUpper: 0.3,
    startU: 0,
    spawnU: GP_SPAWN_U,
    cpUs: [0.125, 0.25, 0.375, 0.5, 0.625, 0.75, 0.875],
    crossingUs: [],
    crossingClearRadius: 0,
    raceLaps: 5,
    elevated: true,
    grid: { frontU: GP_FRONT_U, rowStepU: GP_ROW_STEP_U, lateral: 2.8 },
    controlPoints: [
      [0, 0],
      [0, 55],
      [0, 105],
      [35, 145],
      [90, 165],
      [145, 160],
      [200, 170],
      [250, 155],
      [288, 118],
      [304, 65],
      [294, 28],
      [262, 6],
      [258, -42],
      [298, -68],
      [310, -118],
      [275, -165],
      [220, -185],
      [160, -170],
      [105, -150],
      [60, -165],
      [25, -150],
      [0, -110],
      [0, -40],
    ],
    // Quota zero su partenza, griglia e ultima curva; saliscendi con raccordi lunghi
    // (pendenza max ~4,5%, raccordi verticali ampi) per non far toccare il fondo.
    elevationNodes: [
      [0, 0],
      [0.07, 0],
      [0.11, 0],
      [0.22, 2.6],
      [0.34, 5.6],
      [0.43, 4.2],
      [0.53, 1.6],
      [0.6, 1.3],
      [0.7, 3.9],
      [0.8, 5.8],
      [0.965, 0],
      [0.99, 0],
    ],
  },
  rally: {
    id: "rally",
    name: "RALLY ALTA VALLE",
    buttonLabel: "RALLY",
    tagline: "Terra battuta, tornanti e saliscendi: il rally di montagna.",
    layout: "spline",
    surface: "dirt",
    samples: 960,
    halfWidth: 7.1,
    kerbWidth: 0,
    wallOffset: 9.3,
    wallThickness: 0.26,
    wallLower: 0.56,
    wallUpper: 0.26,
    startU: 0,
    spawnU: RALLY_SPAWN_U,
    cpUs: [0.125, 0.25, 0.375, 0.5, 0.625, 0.75, 0.875],
    crossingUs: [],
    crossingClearRadius: 0,
    raceLaps: 4,
    elevated: true,
    grid: { frontU: RALLY_FRONT_U, rowStepU: RALLY_ROW_STEP_U, lateral: 2.6 },
    controlPoints: [
      [0, 0],
      [0, 63],
      [0, 126],
      [35, 175],
      [98, 189],
      [154, 161],
      [182, 112],
      [189, 63],
      [168, 21],
      [126, 7],
      [105, -35],
      [126, -84],
      [175, -105],
      [203, -147],
      [175, -203],
      [119, -224],
      [56, -203],
      [21, -154],
      [0, -91],
      [0, -42],
    ],
    // Quota zero su partenza, griglia e arrivo; salite e discese fino a ~6,9 m
    // con raccordi lunghi (pendenza max ~4,5%, curvatura verticale ≤ 0,0011 1/m).
    elevationNodes: [
      [0.11, 0],
      [0.33, 6.9],
      [0.55, 2.3],
      [0.77, 5.75],
      [0.94, 0],
    ],
  },
};

export const TRACK_CATALOG: Record<TrackId, { name: string; buttonLabel: string; tagline: string }> = {
  otto: { name: TRACK_DEFS.otto.name, buttonLabel: TRACK_DEFS.otto.buttonLabel, tagline: TRACK_DEFS.otto.tagline },
  gp: { name: TRACK_DEFS.gp.name, buttonLabel: TRACK_DEFS.gp.buttonLabel, tagline: TRACK_DEFS.gp.tagline },
  rally: {
    name: TRACK_DEFS.rally.name,
    buttonLabel: TRACK_DEFS.rally.buttonLabel,
    tagline: TRACK_DEFS.rally.tagline,
  },
};

export function isTrackId(value: unknown): value is TrackId {
  return value === "otto" || value === "gp" || value === "rally";
}

export function parseTrackId(value: string | null | undefined, fallback: TrackId = "otto"): TrackId {
  return isTrackId(value) ? value : fallback;
}

/** Passa al tracciato successivo o precedente, con avvolgimento circolare. */
export function cycleTrackId(current: TrackId, direction = 1): TrackId {
  const index = TRACK_IDS.indexOf(current);
  const next = (index + direction + TRACK_IDS.length) % TRACK_IDS.length;
  return TRACK_IDS[next];
}

/** Costanti storiche del solo circuito a otto, mantenute per test e compatibilità. */
export const TRACK = {
  A: 72,
  B: 48,
  SAMPLES: TRACK_DEFS.otto.samples,
  HALF_WIDTH: TRACK_DEFS.otto.halfWidth,
  KERB_WIDTH: TRACK_DEFS.otto.kerbWidth,
  WALL_OFFSET: TRACK_DEFS.otto.wallOffset,
  WALL_THICKNESS: TRACK_DEFS.otto.wallThickness,
  WALL_LOWER: TRACK_DEFS.otto.wallLower,
  WALL_UPPER: TRACK_DEFS.otto.wallUpper,
  SPAWN_U: TRACK_DEFS.otto.spawnU,
  START_U: TRACK_DEFS.otto.startU,
  CP_US: TRACK_DEFS.otto.cpUs,
  CROSSING_US: TRACK_DEFS.otto.crossingUs,
  CROSSING_CLEAR_RADIUS: TRACK_DEFS.otto.crossingClearRadius,
} as const;
