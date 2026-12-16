import { clamp01, hash01 } from "./math";

export interface Vec3Like {
  x: number;
  y: number;
  z: number;
}

export interface DentParams {
  /** Punto d'impatto nello spazio locale del pannello. */
  point: Vec3Like;
  /** Direzione (non necessariamente normalizzata) in cui viene spinta la lamiera. */
  direction: Vec3Like;
  /** Raggio dell'ammaccatura in metri. */
  radius: number;
  /** Profondità massima al centro dell'impronta in metri. */
  depth: number;
  /** Spostamento plastico massimo cumulabile per vertice. */
  maxDisplacement: number;
  /** Spostamento cumulato per vertice (facoltativo, per limitare lo schiacciamento). */
  accum?: Float32Array;
  /** Maschera di danno 0..1 per vertice (facoltativa). */
  damage?: Float32Array;
  /** Quanta vernice viene graffiata via, 0..1. */
  scrape?: number;
  /** Seme per rendere i graffi riproducibili. */
  seed?: number;
}

export interface DentResult {
  affected: number;
  appliedDepth: number;
  scratched: number;
}

/**
 * Profilo di deformazione plastica: massimo al centro, derivata nulla sul bordo.
 * (1 - (d/R)^2)^2
 */
export function dentFalloff(distance: number, radius: number): number {
  if (radius <= 0 || distance >= radius) return 0;
  const q = 1 - (distance / radius) * (distance / radius);
  return q * q;
}

/**
 * Applica un'ammaccatura permanente a una mesh in coordinate locali.
 * Le posizioni vengono modificate sul posto; le normali vanno ricalcolate dal chiamante.
 */
export function applyDent(positions: Float32Array, params: DentParams): DentResult {
  const { point, direction, radius, depth, maxDisplacement, accum, damage } = params;
  const len = Math.hypot(direction.x, direction.y, direction.z);
  if (len < 1e-6 || radius <= 0 || depth <= 0) {
    return { affected: 0, appliedDepth: 0, scratched: 0 };
  }
  const dx = direction.x / len;
  const dy = direction.y / len;
  const dz = direction.z / len;
  const scrape = params.scrape ?? 0;
  const seed = params.seed ?? 0;
  let affected = 0;
  let totalApplied = 0;
  let scratched = 0;

  const count = Math.floor(positions.length / 3);
  const r2 = radius * radius;

  for (let i = 0; i < count; i++) {
    const o = i * 3;
    const px = positions[o] - point.x;
    const py = positions[o + 1] - point.y;
    const pz = positions[o + 2] - point.z;
    const d2 = px * px + py * py + pz * pz;
    if (d2 >= r2) continue;

    const falloff = dentFalloff(Math.sqrt(d2), radius);
    if (falloff <= 1e-5) continue;

    let amount = depth * falloff;
    if (accum) {
      const remaining = Math.max(0, maxDisplacement - accum[i]);
      amount = Math.min(amount, remaining);
    }
    if (amount > 1e-6) {
      positions[o] += dx * amount;
      positions[o + 1] += dy * amount;
      positions[o + 2] += dz * amount;
      if (accum) accum[i] += amount;
      totalApplied += amount;
      affected++;
    }

    if (damage && scrape > 0) {
      // I graffi seguono una banda irregolare attorno alla zona di contatto.
      const edge = clamp01((falloff - 0.12) / 0.6);
      const irregularity = 0.35 + 0.65 * hash01(i * 2.173 + seed * 5.31);
      const before = damage[i];
      const next = clamp01(before + edge * scrape * irregularity);
      if (next > before + 0.01) {
        damage[i] = next;
        scratched++;
      }
    }
  }

  return {
    affected,
    appliedDepth: affected > 0 ? totalApplied / affected : 0,
    scratched,
  };
}

/** Riduce la maschera di danno (usata quando si ripara l'auto). */
export function clearDamageMask(damage: Float32Array): void {
  damage.fill(0);
}
