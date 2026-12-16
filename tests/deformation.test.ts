import { describe, expect, it } from "vitest";
import { applyDent, dentFalloff } from "../src/game/deformation";
import { generateShards, pickShardsByProximity } from "../src/game/fracture";
import { formatTime, wrap01, wrapDelta } from "../src/game/math";
import { DEFAULT_SLOWMO, slowMoDuration, slowMoTimeScale } from "../src/game/slowmo";

describe("deformazione plastica", () => {
  it("il profilo di ammaccatura è massimo al centro e nullo sul bordo", () => {
    expect(dentFalloff(0, 1)).toBe(1);
    expect(dentFalloff(0.5, 1)).toBeCloseTo(0.5625, 5);
    expect(dentFalloff(1, 1)).toBe(0);
    expect(dentFalloff(2, 1)).toBe(0);
  });

  it("spinge solo i vertici dentro il raggio, lungo la direzione data", () => {
    // griglia 5x5 sul piano XY, z = 0
    const positions = new Float32Array(25 * 3);
    for (let i = 0; i < 25; i++) {
      positions[i * 3] = (i % 5) * 0.25;
      positions[i * 3 + 1] = Math.floor(i / 5) * 0.25;
      positions[i * 3 + 2] = 0;
    }
    const result = applyDent(positions, {
      point: { x: 0.5, y: 0.5, z: 0 },
      direction: { x: 0, y: 0, z: -2 },
      radius: 0.5,
      depth: 0.2,
      maxDisplacement: 1,
    });
    expect(result.affected).toBeGreaterThan(0);
    // vertice centrale (i=12 -> x=.5,y=.5) spostato di -0.2 in z
    expect(positions[12 * 3 + 2]).toBeCloseTo(-0.2, 5);
    // vertice lontano invariato
    expect(positions[0]).toBe(0);
    expect(positions[2]).toBe(0);
    // solo i vertici entro il raggio sono stati toccati
    for (let i = 0; i < 25; i++) {
      const x = (i % 5) * 0.25;
      const y = Math.floor(i / 5) * 0.25;
      if (Math.hypot(x - 0.5, y - 0.5) >= 0.5) expect(positions[i * 3 + 2]).toBe(0);
    }
  });

  it("rispetta il limite di schiacciamento cumulativo", () => {
    const positions = new Float32Array([0, 0, 0]);
    const accum = new Float32Array([0]);
    const params = {
      point: { x: 0, y: 0, z: 0 },
      direction: { x: 0, y: 0, z: 1 },
      radius: 1,
      depth: 0.12,
      maxDisplacement: 0.15,
      accum,
    };
    applyDent(positions, params);
    applyDent(positions, params);
    applyDent(positions, params);
    expect(positions[2]).toBeCloseTo(0.15, 5);
    expect(accum[0]).toBeCloseTo(0.15, 5);
  });

  it("accumula la maschera di danno senza superare 1", () => {
    const positions = new Float32Array([0, 0, 0, 5, 0, 0]);
    const damage = new Float32Array([0, 0]);
    for (let k = 0; k < 12; k++) {
      applyDent(positions, {
        point: { x: 0, y: 0, z: 0 },
        direction: { x: 0, y: 0, z: 1 },
        radius: 0.5,
        depth: 0.01,
        maxDisplacement: 1,
        damage,
        scrape: 0.9,
        seed: k,
      });
    }
    expect(damage[0]).toBeGreaterThan(0.5);
    expect(damage[0]).toBeLessThanOrEqual(1);
    expect(damage[1]).toBe(0);
  });
});

describe("frattura dei vetri", () => {
  it("genera due schegge per cella con baricentro e area validi", () => {
    // griglia 3x2 (colonne=3, righe=2) -> (4)x(3) vertici
    const cols = 3;
    const rows = 2;
    const stride = rows + 1;
    const positions = new Float32Array((cols + 1) * stride * 3);
    for (let c = 0; c <= cols; c++) {
      for (let r = 0; r <= rows; r++) {
        const idx = c * stride + r;
        positions[idx * 3] = c * 0.5;
        positions[idx * 3 + 1] = r * 0.5;
        positions[idx * 3 + 2] = 0;
      }
    }
    const shards = generateShards(positions, cols, rows);
    expect(shards).toHaveLength(cols * rows * 2);
    for (const s of shards) {
      expect(s.area).toBeCloseTo(0.125, 6);
      expect(s.vertices).toHaveLength(9);
      const sum = new Float32Array(3);
      for (let k = 0; k < 9; k += 3) {
        sum[0] += s.vertices[k];
        sum[1] += s.vertices[k + 1];
        sum[2] += s.vertices[k + 2];
      }
      expect(Math.abs(sum[0])).toBeLessThan(1e-6);
      expect(Math.abs(sum[1])).toBeLessThan(1e-6);
    }
  });

  it("sceglie per prime le schegge vicine all'impatto", () => {
    const cols = 4;
    const rows = 4;
    const stride = rows + 1;
    const positions = new Float32Array((cols + 1) * stride * 3);
    for (let c = 0; c <= cols; c++) {
      for (let r = 0; r <= rows; r++) {
        const idx = c * stride + r;
        positions[idx * 3] = c;
        positions[idx * 3 + 1] = r;
        positions[idx * 3 + 2] = 0;
      }
    }
    const shards = generateShards(positions, cols, rows);
    const picked = pickShardsByProximity(shards, { x: 0.1, y: 0.1, z: 0 }, 3, 0);
    expect(picked).toHaveLength(3);
    const avgDist = picked.reduce((a, i) => {
      const c = shards[i].centroid;
      return a + Math.hypot(c.x - 0.1, c.y - 0.1);
    }, 0);
    expect(avgDist / 3).toBeLessThan(1.2);
  });
});

describe("tempo, giri e rallentatore", () => {
  it("formatta i tempi sul giro", () => {
    expect(formatTime(0)).toBe("00:00.000");
    expect(formatTime(65.4321)).toBe("01:05.432");
    expect(formatTime(null)).toBe("--:--.---");
  });

  it("gestisce coordinate circolari", () => {
    expect(wrap01(-0.1)).toBeCloseTo(0.9, 9);
    expect(wrapDelta(0.01, 0.99)).toBeCloseTo(0.02, 9);
    expect(wrapDelta(0.9, 0.1)).toBeCloseTo(-0.2, 9);
  });

  it("il rallentatore parte da 1, scende e risale", () => {
    const c = DEFAULT_SLOWMO;
    const total = slowMoDuration(c);
    expect(slowMoTimeScale(-1, c)).toBe(1);
    expect(slowMoTimeScale(0, c)).toBeCloseTo(1, 5);
    expect(slowMoTimeScale(c.intro + 0.2, c)).toBeCloseTo(c.slowScale, 5);
    expect(slowMoTimeScale(total, c)).toBeCloseTo(1, 5);
    expect(slowMoTimeScale(total + 2, c)).toBe(1);
    // monotona nella fase di ingresso e di uscita
    let prev = 1;
    for (let t = 0; t <= c.intro; t += c.intro / 20) {
      const v = slowMoTimeScale(t, c);
      expect(v).toBeLessThanOrEqual(prev + 1e-9);
      prev = v;
    }
    prev = c.slowScale;
    for (let t = c.intro + c.hold; t <= total; t += c.outro / 20) {
      const v = slowMoTimeScale(t, c);
      expect(v).toBeGreaterThanOrEqual(prev - 1e-9);
      prev = v;
    }
  });
});
