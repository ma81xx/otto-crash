import { describe, expect, it } from "vitest";
import {
  COUNTDOWN_RELEASE_SECONDS,
  COUNTDOWN_TOTAL_SECONDS,
  START_COUNTDOWN,
  countdownSnapshot,
} from "../src/game/countdown";

describe("countdown di partenza", () => {
  it("dura 3 secondi di numeri più la permanenza del verde", () => {
    expect(START_COUNTDOWN.STEPS).toBe(3);
    expect(COUNTDOWN_RELEASE_SECONDS).toBe(3);
    expect(COUNTDOWN_TOTAL_SECONDS).toBeCloseTo(4.2, 6);
  });

  it("mostra 3, 2, 1 con semaforo rosso e griglia bloccata", () => {
    for (const [elapsed, label] of [
      [0, "3"],
      [0.5, "3"],
      [0.99, "3"],
      [1, "2"],
      [1.99, "2"],
      [2, "1"],
      [2.99, "1"],
    ] as const) {
      const snap = countdownSnapshot(elapsed);
      expect(snap.phase).toBe(label);
      expect(snap.label).toBe(label);
      expect(snap.red).toBe(true);
      expect(snap.green).toBe(false);
      expect(snap.active).toBe(true);
      expect(snap.go).toBe(false);
    }
  });

  it("al via accende il verde, sblocca la griglia e poi spegne tutto", () => {
    for (const elapsed of [3, 3.5, 4.19]) {
      const snap = countdownSnapshot(elapsed);
      expect(snap.phase).toBe("go");
      expect(snap.label).toBe("VIA!");
      expect(snap.red).toBe(false);
      expect(snap.green).toBe(true);
      expect(snap.active).toBe(true);
      expect(snap.go).toBe(true);
    }

    const done = countdownSnapshot(4.2);
    expect(done.phase).toBe("done");
    expect(done.label).toBe("");
    expect(done.red).toBe(false);
    expect(done.green).toBe(false);
    expect(done.active).toBe(false);
    expect(done.go).toBe(true);
  });

  it("tollera valori negativi, NaN o infiniti", () => {
    expect(countdownSnapshot(-5).phase).toBe("3");
    expect(countdownSnapshot(Number.NaN).phase).toBe("3");
    expect(countdownSnapshot(Number.POSITIVE_INFINITY).phase).toBe("done");
  });
});
