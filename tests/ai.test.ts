import { describe, expect, it } from "vitest";
import {
  cornerEntrySpeedLimit,
  cornerLineBias,
  gridSlot,
  START_GRID,
  steerToPoint,
} from "../src/game/ai";
import { TRACK } from "../src/game/track";

describe("griglia di partenza", () => {
  it("ha sei slot su due colonne, con il giocatore in ultima fila sulla colonna positiva", () => {
    const slots = Array.from({ length: START_GRID.SLOTS }, (_, i) => gridSlot(i));
    expect(slots).toHaveLength(6);
    expect(new Set(slots.map((s) => `${s.u}:${s.lateral}`)).size).toBe(6);

    const player = slots[START_GRID.PLAYER_SLOT];
    expect(player.u).toBeCloseTo(TRACK.SPAWN_U, 6);
    expect(player.lateral).toBeCloseTo(START_GRID.LATERAL, 6);

    for (let row = 0; row < 3; row++) {
      const left = gridSlot(row * 2);
      const right = gridSlot(row * 2 + 1);
      expect(left.lateral).toBeCloseTo(-START_GRID.LATERAL, 6);
      expect(right.lateral).toBeCloseTo(START_GRID.LATERAL, 6);
      expect(left.u).toBeCloseTo(right.u, 6);
    }
    expect(gridSlot(0).u).toBeGreaterThan(gridSlot(2).u);
    expect(gridSlot(2).u).toBeGreaterThan(gridSlot(4).u);
  });
});

describe("sterzo automatico verso un bersaglio", () => {
  it("positivo a destra e negativo a sinistra per un'auto rivolta verso +Z", () => {
    // Guardando verso +Z, la destra del pilota è -X.
    expect(steerToPoint(0, 1, -1, 1)).toBeGreaterThan(0);
    expect(steerToPoint(0, 1, 1, 1)).toBeLessThan(0);
    expect(steerToPoint(0, 1, 0, 5)).toBe(0);
    expect(Math.abs(steerToPoint(0, 1, -5, 0.2))).toBeLessThanOrEqual(1);
  });
});

describe("abilità di guida delle rivali", () => {
  it("la traiettoria taglia l'interno dal lato giusto e cresce con lineSkill", () => {
    const positive = new Float32Array(640).fill(0.06);
    const negative = new Float32Array(640).fill(-0.06);
    const straight = new Float32Array(640);

    expect(cornerLineBias(positive, 100, 1, 0.8)).toBeGreaterThan(0);
    expect(cornerLineBias(negative, 100, 1, 0.8)).toBeLessThan(0);
    expect(cornerLineBias(straight, 100, 1, 1)).toBe(0);
    expect(cornerLineBias(positive, 100, 1, 0)).toBe(0);
    expect(Math.abs(cornerLineBias(positive, 100, 1, 1))).toBeGreaterThan(
      Math.abs(cornerLineBias(positive, 100, 1, 0.4)),
    );
  });

  it("chi frena più tardi può tenere più velocità prima della curva", () => {
    const curvature = new Float32Array(100);
    curvature[20] = 0.08; // curva a 20 m con raggio 12,5 m
    const early = cornerEntrySpeedLimit(curvature, 0, 1, 8, 4);
    const normal = cornerEntrySpeedLimit(curvature, 0, 1, 8, 8);
    const late = cornerEntrySpeedLimit(curvature, 0, 1, 8, 12);

    // v = sqrt(v_curva² + 2·a·20) con v_curva = 10 m/s.
    expect(early).toBeCloseTo(Math.sqrt(100 + 2 * 4 * 20), 5);
    expect(normal).toBeCloseTo(Math.sqrt(100 + 2 * 8 * 20), 5);
    expect(late).toBeCloseTo(Math.sqrt(100 + 2 * 12 * 20), 5);
    expect(late).toBeGreaterThan(normal);
    expect(normal).toBeGreaterThan(early);
  });

  it("in curva il limite scende alla velocità di percorrenza e cresce con la tenuta", () => {
    const curvature = new Float32Array(100).fill(0.08);
    const slowGrip = cornerEntrySpeedLimit(curvature, 0, 1, 7, 8);
    const highGrip = cornerEntrySpeedLimit(curvature, 0, 1, 9, 8);
    expect(slowGrip).toBeCloseTo(Math.sqrt(7 / 0.08), 5);
    expect(highGrip).toBeCloseTo(Math.sqrt(9 / 0.08), 5);
    expect(highGrip).toBeGreaterThan(slowGrip);
    expect(cornerEntrySpeedLimit(new Float32Array(100), 0, 1, 8, 8)).toBeGreaterThan(100);
  });
});
