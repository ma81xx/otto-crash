import { describe, expect, it } from "vitest";
import { gridSlot, START_GRID, steerToPoint } from "../src/game/ai";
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
