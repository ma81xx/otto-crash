import type { Vec3Like } from "./deformation";

export interface GlassShardData {
  /** Baricentro nello spazio in cui sono espressi i vertici della griglia. */
  centroid: Vec3Like;
  /** Tre vertici relativi al baricentro: [x0,y0,z0, x1,y1,z1, x2,y2,z2]. */
  vertices: Float32Array;
  area: number;
  /** Indice del triangolo nella griglia, utile per selezionare le schegge vicine all'impatto. */
  cell: number;
}

/**
 * Frammenta una griglia (nu+1)x(nv+1) in schegge triangolari.
 * L'ordine dei vertici è: indice = colonna * (righe + 1) + riga.
 * Ogni cella viene divisa in due triangoli lungo la diagonale.
 */
export function generateShards(
  positions: Float32Array,
  columns: number,
  rows: number,
): GlassShardData[] {
  const stride = rows + 1;
  const shards: GlassShardData[] = [];
  const geoms: Array<[number, number, number]> = [
    [0, 1, stride],
    [1, stride + 1, stride],
  ];

  for (let c = 0; c < columns; c++) {
    for (let r = 0; r < rows; r++) {
      const base = c * stride + r;
      for (const [a, b, d] of geoms) {
        const ia = base + a;
        const ib = base + b;
        const id = base + d;
        const ax = positions[ia * 3];
        const ay = positions[ia * 3 + 1];
        const az = positions[ia * 3 + 2];
        const bx = positions[ib * 3];
        const by = positions[ib * 3 + 1];
        const bz = positions[ib * 3 + 2];
        const cx = positions[id * 3];
        const cy = positions[id * 3 + 1];
        const cz = positions[id * 3 + 2];

        const ux = bx - ax;
        const uy = by - ay;
        const uz = bz - az;
        const vx = cx - ax;
        const vy = cy - ay;
        const vz = cz - az;
        // Prodotto vettoriale: area = 0.5 * |u x v|
        const nx = uy * vz - uz * vy;
        const ny = uz * vx - ux * vz;
        const nz = ux * vy - uy * vx;
        const area = 0.5 * Math.hypot(nx, ny, nz);
        if (area < 1e-7) continue;

        const gx = (ax + bx + cx) / 3;
        const gy = (ay + by + cy) / 3;
        const gz = (az + bz + cz) / 3;

        shards.push({
          centroid: { x: gx, y: gy, z: gz },
          vertices: new Float32Array([
            ax - gx,
            ay - gy,
            az - gz,
            bx - gx,
            by - gy,
            bz - gz,
            cx - gx,
            cy - gy,
            cz - gz,
          ]),
          area,
          cell: c * rows + r,
        });
      }
    }
  }
  return shards;
}

/**
 * Sceglie le schegge da staccare dando priorità a quelle vicine al punto d'impatto.
 * Restituisce gli indici ordinati per distanza crescente.
 */
export function pickShardsByProximity(
  shards: GlassShardData[],
  impact: Vec3Like,
  count: number,
  spread = 0.08,
): number[] {
  const ranked = shards.map((shard, index) => {
    const dx = shard.centroid.x - impact.x;
    const dy = shard.centroid.y - impact.y;
    const dz = shard.centroid.z - impact.z;
    const score = dx * dx + dy * dy + dz * dz + spread * shard.cell;
    return { index, score };
  });
  ranked.sort((a, b) => a.score - b.score);
  return ranked.slice(0, Math.max(0, Math.min(count, ranked.length))).map((entry) => entry.index);
}
