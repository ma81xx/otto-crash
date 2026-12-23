import { describe, expect, it } from "vitest";
import { cornerEntrySpeedLimit, gridSlot, START_GRID } from "../src/game/ai";
import {
  TRACK_DEFS,
  TRACK_IDS,
  cycleTrackId,
  isTrackId,
  parseTrackId,
} from "../src/game/track-defs";
import {
  buildTrackShape,
  countSelfIntersections,
  elevationAt,
  maxAbsGrade,
  maxElevation,
  maxVerticalCurvature,
  minNonAdjacentClearance,
  minTurnRadius,
} from "../src/game/track-shape";
import { createRaceTracker, raceCompleted, registerStartLineCrossing } from "../src/game/race";

describe("catalogo dei tracciati", () => {
  it("contiene otto, GP e rally, con parsing e ciclo stabili", () => {
    expect(TRACK_IDS).toEqual(["otto", "gp", "rally"]);
    expect(isTrackId("gp")).toBe(true);
    expect(isTrackId("rally")).toBe(true);
    expect(isTrackId("monza")).toBe(false);
    expect(parseTrackId("gp")).toBe("gp");
    expect(parseTrackId("rally")).toBe("rally");
    expect(parseTrackId("sconosciuto")).toBe("otto");
    expect(cycleTrackId("otto")).toBe("gp");
    expect(cycleTrackId("gp")).toBe("rally");
    expect(cycleTrackId("rally")).toBe("otto");
    expect(cycleTrackId("otto", -1)).toBe("rally");
  });

  it("GP e rally sono più lunghi dell'otto e hanno giri propri", () => {
    const otto = buildTrackShape(TRACK_DEFS.otto);
    const gp = buildTrackShape(TRACK_DEFS.gp);
    const rally = buildTrackShape(TRACK_DEFS.rally);
    expect(gp.length).toBeGreaterThan(1100);
    expect(gp.length).toBeLessThan(1400);
    expect(gp.length).toBeGreaterThan(otto.length * 1.8);
    expect(TRACK_DEFS.gp.raceLaps).toBeLessThan(TRACK_DEFS.otto.raceLaps);
    expect(rally.length).toBeGreaterThan(1100);
    expect(rally.length).toBeLessThan(1300);
    expect(TRACK_DEFS.rally.raceLaps).toBeLessThan(TRACK_DEFS.gp.raceLaps);
    expect(TRACK_DEFS.rally.surface).toBe("dirt");
  });
});

describe("geometria del GP", () => {
  const gp = buildTrackShape(TRACK_DEFS.gp);

  it("è un anello chiuso senza incroci, con curve percorribili", () => {
    expect(gp.points).toHaveLength(TRACK_DEFS.gp.samples);
    expect(countSelfIntersections(gp.points)).toBe(0);
    expect(minTurnRadius(gp.points)).toBeGreaterThanOrEqual(24);
  });

  it("ha salite e discese dolci, raccordi ampi e torna in piano su partenza e griglia", () => {
    expect(maxElevation(gp.points)).toBeGreaterThan(5.5);
    expect(maxAbsGrade(gp.points)).toBeLessThanOrEqual(0.05);
    // Raccordi verticali larghi: evita che il fondo dell'auto tocchi l'asfalto sui dossi.
    expect(maxVerticalCurvature(gp.points)).toBeLessThanOrEqual(0.0011);
    const n = gp.points.length;
    let gridMin = Infinity;
    let gridMax = -Infinity;
    for (let k = 0; k <= 24; k++) {
      const i = (n - k) % n;
      gridMin = Math.min(gridMin, gp.points[i].y);
      gridMax = Math.max(gridMax, gp.points[i].y);
    }
    for (let k = 0; k <= 40; k++) {
      gridMin = Math.min(gridMin, gp.points[k].y);
      gridMax = Math.max(gridMax, gp.points[k].y);
    }
    expect(gridMax - gridMin).toBeLessThan(0.2);
    expect(gp.points[0].x).toBeCloseTo(0, 6);
    expect(gp.points[0].z).toBeCloseTo(0, 6);
  });

  it("lascia spazio tra tratti non adiacenti per il terrapieno", () => {
    const clearance = minNonAdjacentClearance(gp.points, 90);
    expect(clearance).toBeGreaterThan((TRACK_DEFS.gp.wallOffset + TRACK_DEFS.gp.wallThickness + 12) * 2);
  });

  it("la griglia del GP sta tutta sul rettilineo in piano", () => {
    const slots = Array.from({ length: START_GRID.SLOTS }, (_, i) => gridSlot(i, TRACK_DEFS.gp.grid));
    expect(slots[START_GRID.PLAYER_SLOT].u).toBeCloseTo(TRACK_DEFS.gp.spawnU, 8);
    expect(slots[0].u).toBeGreaterThan(slots[2].u);
    expect(slots[2].u).toBeGreaterThan(slots[4].u);
    const n = gp.points.length;
    for (const slot of slots) {
      const i = Math.floor(slot.u * n) % n;
      expect(gp.points[i].y).toBeLessThan(0.15);
      expect(Math.abs(slot.lateral)).toBeLessThan(TRACK_DEFS.gp.halfWidth - 2);
    }
  });
});

describe("geometria del rally", () => {
  const rally = buildTrackShape(TRACK_DEFS.rally);

  it("è un anello chiuso senza incroci, con curve percorribili", () => {
    expect(rally.points).toHaveLength(TRACK_DEFS.rally.samples);
    expect(countSelfIntersections(rally.points)).toBe(0);
    expect(minTurnRadius(rally.points)).toBeGreaterThanOrEqual(24);
  });

  it("ha salite e discese da montagna ma dolci, e torna in piano su partenza e griglia", () => {
    expect(maxElevation(rally.points)).toBeGreaterThan(6.5);
    expect(maxAbsGrade(rally.points)).toBeLessThanOrEqual(0.05);
    expect(maxVerticalCurvature(rally.points)).toBeLessThanOrEqual(0.0011);
    const n = rally.points.length;
    let gridMin = Infinity;
    let gridMax = -Infinity;
    for (let k = 0; k <= 24; k++) {
      const i = (n - k) % n;
      gridMin = Math.min(gridMin, rally.points[i].y);
      gridMax = Math.max(gridMax, rally.points[i].y);
    }
    for (let k = 0; k <= 40; k++) {
      gridMin = Math.min(gridMin, rally.points[k].y);
      gridMax = Math.max(gridMax, rally.points[k].y);
    }
    expect(gridMax - gridMin).toBeLessThan(0.2);
    expect(rally.points[0].x).toBeCloseTo(0, 6);
    expect(rally.points[0].z).toBeCloseTo(0, 6);
  });

  it("lascia spazio tra tratti non adiacenti per il terrapieno", () => {
    const clearance = minNonAdjacentClearance(rally.points, 90);
    expect(clearance).toBeGreaterThan((TRACK_DEFS.rally.wallOffset + TRACK_DEFS.rally.wallThickness + 12) * 2);
  });

  it("la griglia del rally sta tutta sul rettilineo in piano", () => {
    const slots = Array.from({ length: START_GRID.SLOTS }, (_, i) => gridSlot(i, TRACK_DEFS.rally.grid));
    expect(slots[START_GRID.PLAYER_SLOT].u).toBeCloseTo(TRACK_DEFS.rally.spawnU, 8);
    expect(slots[0].u).toBeGreaterThan(slots[2].u);
    expect(slots[2].u).toBeGreaterThan(slots[4].u);
    const n = rally.points.length;
    for (const slot of slots) {
      const i = Math.floor(slot.u * n) % n;
      expect(rally.points[i].y).toBeLessThan(0.15);
      expect(Math.abs(slot.lateral)).toBeLessThan(TRACK_DEFS.rally.halfWidth - 2);
    }
  });

  it("la quota periodica interpola correttamente anche senza un nodo a u = 0", () => {
    const nodes = [
      [0.2, 0],
      [0.7, 10],
    ] as const;
    expect(elevationAt(0.05, nodes)).toBeCloseTo(2.16, 5);
    expect(elevationAt(0.7, nodes)).toBeCloseTo(10, 8);
    expect(elevationAt(0.2, nodes)).toBeCloseTo(0, 8);
  });
});

describe("guida in pendenza", () => {
  it("in discesa si stacca prima, in salita si può staccare più tardi", () => {
    const curvature = new Float32Array(100);
    curvature[20] = 0.05;
    const flat = new Float32Array(100);
    const uphill = new Float32Array(100).fill(0.06);
    const downhill = new Float32Array(100).fill(-0.06);
    const base = cornerEntrySpeedLimit(curvature, 0, 1, 8, 8, 40, 2, flat);
    const up = cornerEntrySpeedLimit(curvature, 0, 1, 8, 8, 40, 2, uphill);
    const down = cornerEntrySpeedLimit(curvature, 0, 1, 8, 8, 40, 2, downhill);
    expect(up).toBeGreaterThan(base);
    expect(down).toBeLessThan(base);
  });
});

describe("gara su giri configurabili", () => {
  it("il GP completa la gara al numero di giri del proprio profilo", () => {
    const tracker = createRaceTracker(3);
    registerStartLineCrossing(tracker, 0.99, 0.01);
    expect(raceCompleted(tracker)).toBe(false);
    expect(registerStartLineCrossing(tracker, 0.99, 0.01)).toBe(false);
    expect(registerStartLineCrossing(tracker, 0.99, 0.01)).toBe(false);
    expect(registerStartLineCrossing(tracker, 0.99, 0.01)).toBe(true);
    expect(raceCompleted(tracker)).toBe(true);
  });
});
