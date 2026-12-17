import { describe, expect, it } from "vitest";
import { integrityPerformanceFactor, integrityTopSpeed } from "../src/game/car";

describe("prestazioni in base all'integrità", () => {
  it("a integrità piena l'auto mantiene il 100% delle prestazioni", () => {
    expect(integrityPerformanceFactor(1)).toBeCloseTo(1, 6);
    expect(integrityTopSpeed(1)).toBeCloseTo(72, 6);
  });

  it("a metà integrità la potenza cala a circa il 77,5% e la punta a ~212 km/h", () => {
    expect(integrityPerformanceFactor(0.5)).toBeCloseTo(0.775, 6);
    expect(integrityTopSpeed(0.5) * 3.6).toBeCloseTo(212.4, 3);
  });

  it("a integrità zero la potenza residua è il 55% e la punta ~166 km/h", () => {
    expect(integrityPerformanceFactor(0)).toBeCloseTo(0.55, 6);
    expect(integrityTopSpeed(0) * 3.6).toBeCloseTo(165.6, 3);
  });

  it("è monotona e tollera valori fuori range", () => {
    let prevFactor = 0;
    let prevTop = 0;
    for (let i = 0; i <= 10; i++) {
      const integrity = i / 10;
      const factor = integrityPerformanceFactor(integrity);
      const top = integrityTopSpeed(integrity);
      expect(factor).toBeGreaterThanOrEqual(prevFactor);
      expect(top).toBeGreaterThanOrEqual(prevTop);
      prevFactor = factor;
      prevTop = top;
    }
    expect(integrityPerformanceFactor(-1)).toBeCloseTo(0.55, 6);
    expect(integrityPerformanceFactor(2)).toBeCloseTo(1, 6);
  });
});
