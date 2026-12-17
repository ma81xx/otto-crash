import { describe, expect, it } from "vitest";
import {
  RACE_LAPS,
  computeRacePositions,
  createRaceTracker,
  raceCompleted,
  raceProgress,
  registerStartLineCrossing,
} from "../src/game/race";

describe("gara su 8 giri", () => {
  it("il primo passaggio avvia la gara, il nono completa l'ottavo giro", () => {
    const tracker = createRaceTracker();
    expect(registerStartLineCrossing(tracker, 0.99, 0.01)).toBe(false);
    expect(tracker.started).toBe(true);
    expect(tracker.laps).toBe(0);
    expect(raceCompleted(tracker)).toBe(false);

    for (let lap = 1; lap <= RACE_LAPS - 1; lap++) {
      expect(registerStartLineCrossing(tracker, 0.99, 0.01)).toBe(false);
    }
    expect(tracker.laps).toBe(RACE_LAPS - 1);
    expect(raceCompleted(tracker)).toBe(false);

    expect(registerStartLineCrossing(tracker, 0.99, 0.01)).toBe(true);
    expect(tracker.laps).toBe(RACE_LAPS);
    expect(raceCompleted(tracker)).toBe(true);
  });

  it("ignora i passaggi in retromarcia e il progresso resta continuo sulla linea", () => {
    const tracker = createRaceTracker();
    expect(registerStartLineCrossing(tracker, 0.1, 0.9)).toBe(false);
    expect(tracker.started).toBe(false);

    expect(raceProgress(tracker, 0.99)).toBeCloseTo(0.99, 6);
    registerStartLineCrossing(tracker, 0.99, 0.01);
    expect(raceProgress(tracker, 0.01)).toBeGreaterThan(1);
    expect(raceProgress(tracker, 0.01)).toBeLessThan(1.02);
    expect(raceProgress(tracker, 0.99)).toBeGreaterThan(1.98);
    expect(raceProgress(tracker, 0.99)).toBeLessThan(2);
  });

  it("ordina per progresso e mette davanti chi ha già finito", () => {
    expect(
      computeRacePositions([
        { progress: 2.5, finishedOrder: null },
        { progress: 3.2, finishedOrder: null },
        { progress: 1.9, finishedOrder: null },
      ]),
    ).toEqual([2, 1, 3]);

    expect(
      computeRacePositions([
        { progress: 7.2, finishedOrder: null },
        { progress: 9.01, finishedOrder: 0 },
        { progress: 6.8, finishedOrder: null },
      ]),
    ).toEqual([2, 1, 3]);
  });
});
