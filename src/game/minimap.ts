/**
 * Proiezione e orientamento della minimappa: funzioni pure, senza DOM né Three.js.
 * Le coordinate normalizzate stanno in [0, 1], con x verso destra e z verso il basso.
 */

export interface MinimapWorldPoint {
  x: number;
  z: number;
}

export interface MinimapPoint {
  x: number;
  y: number;
}

export interface MinimapProjection {
  centerX: number;
  centerZ: number;
  scale: number;
}

/** Inquadra il centrolinea in un quadrato con padding simmetrico, mantenendo le proporzioni. */
export function createMinimapProjection(points: readonly MinimapWorldPoint[], padding = 0.12): MinimapProjection {
  const pad = Math.min(0.45, Math.max(0, padding));
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const p of points) {
    if (!Number.isFinite(p.x) || !Number.isFinite(p.z)) continue;
    minX = Math.min(minX, p.x);
    maxX = Math.max(maxX, p.x);
    minZ = Math.min(minZ, p.z);
    maxZ = Math.max(maxZ, p.z);
  }
  if (!Number.isFinite(minX)) {
    return { centerX: 0, centerZ: 0, scale: 1 - pad * 2 };
  }
  const span = Math.max(maxX - minX, maxZ - minZ, 1e-6);
  return {
    centerX: (minX + maxX) / 2,
    centerZ: (minZ + maxZ) / 2,
    scale: (1 - pad * 2) / span,
  };
}

/** Proietta un punto del mondo (x, z) nelle coordinate normalizzate della minimappa. */
export function projectMinimapPoint(projection: MinimapProjection, x: number, z: number): MinimapPoint {
  return {
    x: 0.5 + (x - projection.centerX) * projection.scale,
    y: 0.5 + (z - projection.centerZ) * projection.scale,
  };
}

/**
 * Angolo per la freccia della minimappa (0 = verso l'alto).
 * La mappa usa x verso destra e z verso il basso, come il canvas 2D.
 */
export function minimapHeadingAngle(forwardX: number, forwardZ: number): number {
  if (Math.abs(forwardX) < 1e-9 && Math.abs(forwardZ) < 1e-9) return 0;
  return Math.atan2(forwardX, -forwardZ);
}
