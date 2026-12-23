import { TAU, wrap01 } from "./math";
import type { TrackDef } from "./track-defs";

export interface ShapePoint {
  x: number;
  y: number;
  z: number;
}

export interface BuiltTrackShape {
  points: ShapePoint[];
  curvature: Float32Array;
  signedCurvature: Float32Array;
  length: number;
}

/** Punto grezzo del circuito a otto: due rami che si incrociano a raso nell'origine. */
export function rawEightPoint(u: number): ShapePoint {
  const a = wrap01(u) * TAU;
  return { x: 72 * Math.cos(a), y: 0, z: 48 * Math.sin(2 * a) };
}

/** Quota periodica e dolce del GP; fuori dai nodi resta piatta con transizioni smoothstep. */
export function elevationAt(u: number, nodes: readonly (readonly [number, number])[]): number {
  if (nodes.length === 0) return 0;
  const uu = wrap01(u);
  const sorted = [...nodes].sort((a, b) => a[0] - b[0]);
  let prev = sorted[sorted.length - 1];
  let prevU = prev[0] - 1;
  let next = sorted[0];
  for (let i = 0; i < sorted.length; i++) {
    const a = sorted[i];
    const b = sorted[(i + 1) % sorted.length];
    const aU = a[0];
    const bU = i === sorted.length - 1 ? b[0] + 1 : b[0];
    if (uu >= aU && uu <= bU) {
      const t = (uu - aU) / Math.max(1e-6, bU - aU);
      const s = t * t * (3 - 2 * t);
      return a[1] + (b[1] - a[1]) * s;
    }
  }
  // Avvolgimento tra l'ultimo nodo e il primo dell'iterazione successiva.
  const t = (uu + 1 - prevU) / Math.max(1e-6, next[0] + 1 - prevU);
  const s = t * t * (3 - 2 * t);
  return prev[1] + (next[1] - prev[1]) * s;
}

function distance2(a: ShapePoint, b: ShapePoint): number {
  return Math.hypot(b.x - a.x, b.z - a.z);
}

/** Catmull-Rom centripeto chiuso: niente cuspidi anche con punti di controllo irregolari. */
function centripetalSegment(
  p0: readonly [number, number],
  p1: readonly [number, number],
  p2: readonly [number, number],
  p3: readonly [number, number],
  t: number,
): [number, number] {
  const d = (a: readonly [number, number], b: readonly [number, number]) =>
    Math.sqrt(Math.hypot(b[0] - a[0], b[1] - a[1]));
  const t0 = 0;
  const t1 = t0 + d(p0, p1);
  const t2 = t1 + d(p1, p2);
  const t3 = t2 + d(p2, p3);
  const tt = t1 + (t2 - t1) * t;
  const lerp = (a: readonly [number, number], b: readonly [number, number], ta: number, tb: number) => {
    const k = (tt - ta) / Math.max(1e-9, tb - ta);
    return [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k] as const;
  };
  const a1 = lerp(p0, p1, t0, t1);
  const a2 = lerp(p1, p2, t1, t2);
  const a3 = lerp(p2, p3, t2, t3);
  const b1 = lerp(a1, a2, t0, t2);
  const b2 = lerp(a2, a3, t1, t3);
  return [...lerp(b1, b2, t1, t2)] as [number, number];
}

/** Campiona e ricampiona a passo uniforme il centrolinea del GP. */
function buildSplineCenterline(
  controlPoints: readonly (readonly [number, number])[],
  samples: number,
): ShapePoint[] {
  const n = controlPoints.length;
  const perSegment = 64;
  const dense: Array<[number, number]> = [];
  for (let i = 0; i < n; i++) {
    const p0 = controlPoints[(i - 1 + n) % n];
    const p1 = controlPoints[i];
    const p2 = controlPoints[(i + 1) % n];
    const p3 = controlPoints[(i + 2) % n];
    for (let k = 0; k < perSegment; k++) {
      dense.push(centripetalSegment(p0, p1, p2, p3, k / perSegment));
    }
  }
  const m = dense.length;
  const cumulative = new Float64Array(m + 1);
  for (let i = 0; i < m; i++) {
    const a = dense[i];
    const b = dense[(i + 1) % m];
    cumulative[i + 1] = cumulative[i] + Math.hypot(b[0] - a[0], b[1] - a[1]);
  }
  const total = cumulative[m];
  const out: ShapePoint[] = [];
  let j = 0;
  for (let k = 0; k < samples; k++) {
    const target = (k / samples) * total;
    while (j < m - 1 && cumulative[j + 1] < target) j++;
    const seg = cumulative[j + 1] - cumulative[j];
    const t = seg > 1e-9 ? (target - cumulative[j]) / seg : 0;
    const a = dense[j];
    const b = dense[(j + 1) % m];
    out.push({
      x: a[0] + (b[0] - a[0]) * t,
      y: 0,
      z: a[1] + (b[1] - a[1]) * t,
    });
  }
  return out;
}

function computeCurvature(points: ShapePoint[]) {
  const n = points.length;
  const curvature = new Float32Array(n);
  const signedCurvature = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const prev = points[(i - 1 + n) % n];
    const next = points[(i + 1) % n];
    const f1x = points[i].x - prev.x;
    const f1z = points[i].z - prev.z;
    const f2x = next.x - points[i].x;
    const f2z = next.z - points[i].z;
    const l1 = Math.hypot(f1x, f1z) || 1;
    const l2 = Math.hypot(f2x, f2z) || 1;
    const ax = f1x / l1;
    const az = f1z / l1;
    const bx = f2x / l2;
    const bz = f2z / l2;
    const dot = Math.min(1, Math.max(-1, ax * bx + az * bz));
    const turn = Math.acos(dot);
    let span = 0;
    for (let k = -1; k < 1; k++) {
      const a = points[(i + k + n) % n];
      const b = points[(i + k + 1 + n) % n];
      span += Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z);
    }
    const magnitude = turn / Math.max(0.001, span);
    curvature[i] = magnitude;
    const crossY = f1z * f2x - f1x * f2z;
    signedCurvature[i] = (crossY >= 0 ? 1 : -1) * magnitude;
  }
  return { curvature, signedCurvature };
}

function ringLength(points: ShapePoint[]): number {
  const n = points.length;
  let length = 0;
  for (let i = 0; i < n; i++) {
    const a = points[i];
    const b = points[(i + 1) % n];
    length += Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z);
  }
  return length;
}

export function buildTrackShape(def: TrackDef): BuiltTrackShape {
  let points: ShapePoint[];
  if (def.layout === "eight") {
    points = Array.from({ length: def.samples }, (_, i) => rawEightPoint(i / def.samples));
  } else {
    points = buildSplineCenterline(def.controlPoints ?? [], def.samples);
    const nodes = def.elevationNodes ?? [];
    for (let i = 0; i < points.length; i++) {
      points[i].y = elevationAt(i / points.length, nodes);
    }
  }
  const { curvature, signedCurvature } = computeCurvature(points);
  return { points, curvature, signedCurvature, length: ringLength(points) };
}

/** Numero di incroci del centrolinea con sé stesso (esclusi i tratti adiacenti). */
export function countSelfIntersections(points: readonly ShapePoint[]): number {
  const n = points.length;
  const stride = 2;
  const margin = 12;
  const orient = (a: ShapePoint, b: ShapePoint, c: ShapePoint) =>
    (b.x - a.x) * (c.z - a.z) - (b.z - a.z) * (c.x - a.x);
  let count = 0;
  for (let i = 0; i < n; i += stride) {
    const a = points[i];
    const b = points[(i + 1) % n];
    for (let j = i + margin; j < n - 1; j += stride) {
      if ((i + n - j) % n < margin) continue;
      const c = points[j];
      const d = points[(j + 1) % n];
      const o1 = orient(a, b, c);
      const o2 = orient(a, b, d);
      const o3 = orient(c, d, a);
      const o4 = orient(c, d, b);
      if (o1 * o2 < 0 && o3 * o4 < 0) count++;
    }
  }
  return count;
}

export function minTurnRadius(points: readonly ShapePoint[]): number {
  const n = points.length;
  let maxCurvature = 0;
  for (let i = 0; i < n; i++) {
    const a = points[(i - 1 + n) % n];
    const b = points[i];
    const c = points[(i + 1) % n];
    const abx = b.x - a.x;
    const abz = b.z - a.z;
    const bcx = c.x - b.x;
    const bcz = c.z - b.z;
    const cross = abx * bcz - abz * bcx;
    const dot = abx * bcx + abz * bcz;
    const turn = Math.atan2(Math.abs(cross), dot);
    const span = Math.hypot(abx, abz, b.y - a.y) + Math.hypot(bcx, bcz, c.y - b.y);
    if (span > 1e-6) maxCurvature = Math.max(maxCurvature, turn / span);
  }
  return maxCurvature > 1e-6 ? 1 / maxCurvature : Infinity;
}

/** Pendenza massima (dy / lunghezza 3D) in valore assoluto. */
export function maxAbsGrade(points: readonly ShapePoint[]): number {
  const n = points.length;
  let max = 0;
  for (let i = 0; i < n; i++) {
    const a = points[i];
    const b = points[(i + 1) % n];
    const ds = Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z);
    if (ds > 1e-6) max = Math.max(max, Math.abs(b.y - a.y) / ds);
  }
  return max;
}

export function maxElevation(points: readonly ShapePoint[]): number {
  let max = 0;
  for (const p of points) max = Math.max(max, p.y);
  return max;
}

/**
 * Curvatura verticale massima (1/m) lungo il centrolinea. Dossi e raccordi troppo
 * stretti comprimono le sospensioni e possono far toccare il fondo dell'auto.
 */
export function maxVerticalCurvature(points: readonly ShapePoint[]): number {
  const n = points.length;
  let max = 0;
  for (let i = 0; i < n; i++) {
    const a = points[(i - 1 + n) % n];
    const b = points[i];
    const c = points[(i + 1) % n];
    const ds = (Math.hypot(b.x - a.x, b.z - a.z) + Math.hypot(c.x - b.x, c.z - b.z)) * 0.5;
    if (ds < 1e-6) continue;
    const second = (c.y - 2 * b.y + a.y) / (ds * ds);
    max = Math.max(max, Math.abs(second));
  }
  return max;
}

/**
 * Distanza orizzontale più corta tra due tratti non adiacenti del centrolinea.
 * marginSamples esclude anche i due bracci della stessa curva stretta.
 */
export function minNonAdjacentClearance(points: readonly ShapePoint[], marginSamples = 40): number {
  const n = points.length;
  let min = Infinity;
  for (let i = 0; i < n; i += 4) {
    for (let j = i + marginSamples; j < n - 4; j += 4) {
      if ((i + n - j) % n < marginSamples) continue;
      min = Math.min(min, distance2(points[i], points[j]));
    }
  }
  return min;
}
