import { describe, expect, it } from "vitest";
import { createMinimapProjection, minimapHeadingAngle, projectMinimapPoint } from "../src/game/minimap";
import { TRACK_DEFS, TRACK_IDS } from "../src/game/track-defs";
import { buildTrackShape } from "../src/game/track-shape";

describe("minimappa in sovraimpressione", () => {
  const padding = 0.12;

  it("inquadra il punto più estremo nel riquadro mantenendo le proporzioni", () => {
    const projection = createMinimapProjection(
      [
        { x: -72, z: 0 },
        { x: 72, z: 0 },
        { x: 0, z: -48 },
        { x: 0, z: 48 },
      ],
      padding,
    );
    const left = projectMinimapPoint(projection, -72, 0);
    const right = projectMinimapPoint(projection, 72, 0);
    const top = projectMinimapPoint(projection, 0, -48);
    const bottom = projectMinimapPoint(projection, 0, 48);
    expect(left.x).toBeCloseTo(padding, 8);
    expect(right.x).toBeCloseTo(1 - padding, 8);
    expect(left.y).toBeCloseTo(0.5, 8);
    expect(top.x).toBeCloseTo(0.5, 8);
    expect(top.y).toBeLessThan(bottom.y);
    // La scala è uniforme: 96 unità verticali occupano i 2/3 di 144 orizzontali.
    expect((bottom.y - top.y) / (right.x - left.x)).toBeCloseTo(96 / 144, 6);
  });

  it("proietta tutti i tracciati dentro il riquadro, senza NaN", () => {
    for (const id of TRACK_IDS) {
      const shape = buildTrackShape(TRACK_DEFS[id]);
      const projection = createMinimapProjection(shape.points, padding);
      let minX = Infinity;
      let maxX = -Infinity;
      let minY = Infinity;
      let maxY = -Infinity;
      for (const p of shape.points) {
        const q = projectMinimapPoint(projection, p.x, p.z);
        expect(Number.isFinite(q.x)).toBe(true);
        expect(Number.isFinite(q.y)).toBe(true);
        expect(q.x).toBeGreaterThanOrEqual(padding - 1e-6);
        expect(q.x).toBeLessThanOrEqual(1 - padding + 1e-6);
        expect(q.y).toBeGreaterThanOrEqual(padding - 1e-6);
        expect(q.y).toBeLessThanOrEqual(1 - padding + 1e-6);
        minX = Math.min(minX, q.x);
        maxX = Math.max(maxX, q.x);
        minY = Math.min(minY, q.y);
        maxY = Math.max(maxY, q.y);
      }
      expect(Math.max(maxX - minX, maxY - minY)).toBeCloseTo(1 - padding * 2, 6);
    }
  });

  it("gestisce punti degeneri o non validi senza produrre NaN", () => {
    const single = createMinimapProjection([{ x: 5, z: 7 }], padding);
    const center = projectMinimapPoint(single, 5, 7);
    expect(center.x).toBeCloseTo(0.5, 8);
    expect(center.y).toBeCloseTo(0.5, 8);
    expect(Number.isFinite(single.scale)).toBe(true);

    const invalid = createMinimapProjection(
      [
        { x: Number.NaN, z: 0 },
        { x: 0, z: Number.POSITIVE_INFINITY },
      ],
      padding,
    );
    const fallback = projectMinimapPoint(invalid, 0, 0);
    expect(fallback.x).toBeCloseTo(0.5, 8);
    expect(fallback.y).toBeCloseTo(0.5, 8);
  });

  it("orienta la freccia del giocatore con x a destra e z in basso", () => {
    expect(minimapHeadingAngle(0, -1)).toBeCloseTo(0, 8);
    expect(minimapHeadingAngle(1, 0)).toBeCloseTo(Math.PI / 2, 8);
    expect(minimapHeadingAngle(0, 1)).toBeCloseTo(Math.PI, 8);
    expect(minimapHeadingAngle(-1, 0)).toBeCloseTo(-Math.PI / 2, 8);
    expect(minimapHeadingAngle(0, 0)).toBe(0);
  });
});
