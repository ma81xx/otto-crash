import { describe, expect, it } from "vitest";
import {
  ADAPTIVE_RESOLUTION,
  initialLowPowerScale,
  nextAdaptiveResolution,
  renderInterpolationAlpha,
  shouldDisableAntialias,
  type AdaptiveResolutionState,
} from "../src/game/performance";

describe("risoluzione per dispositivi modesti", () => {
  it("parte più in basso su pochi core, poca RAM o touch", () => {
    expect(initialLowPowerScale(4, 8)).toBe(0.65);
    expect(initialLowPowerScale(8, 3)).toBe(0.65);
    expect(initialLowPowerScale(6, 6)).toBe(0.8);
    expect(initialLowPowerScale(8, 8, true)).toBe(0.85);
    expect(initialLowPowerScale(16, 16, false)).toBe(1);
    expect(shouldDisableAntialias(4, 8)).toBe(true);
    expect(shouldDisableAntialias(8, 8, true)).toBe(true);
    expect(shouldDisableAntialias(16, 16, false)).toBe(false);
  });

  it("abbassa la risoluzione dopo 2 s sotto 42 fps e la rialza dopo 5 s sopra 56", () => {
    let state: AdaptiveResolutionState = { scale: 1, slowTime: 0, fastTime: 0 };
    for (let i = 0; i < 19; i++) state = nextAdaptiveResolution(state, 30, 0.1);
    expect(state.scale).toBe(1);
    state = nextAdaptiveResolution(state, 30, 0.1);
    expect(state.scale).toBeCloseTo(0.9, 5);

    // A 50 fps (fascia intermedia) non cambia nulla.
    for (let i = 0; i < 100; i++) state = nextAdaptiveResolution(state, 50, 0.1);
    expect(state.scale).toBeCloseTo(0.9, 5);

    for (let i = 0; i < 49; i++) state = nextAdaptiveResolution(state, 60, 0.1);
    expect(state.scale).toBeCloseTo(0.9, 5);
    state = nextAdaptiveResolution(state, 60, 0.1);
    expect(state.scale).toBeCloseTo(1, 5);
  });

  it("non scende sotto il minimo né sale sopra il massimo", () => {
    let state: AdaptiveResolutionState = { scale: ADAPTIVE_RESOLUTION.min, slowTime: 0, fastTime: 0 };
    for (let i = 0; i < 40; i++) state = nextAdaptiveResolution(state, 20, 0.1);
    expect(state.scale).toBe(ADAPTIVE_RESOLUTION.min);

    state = { scale: ADAPTIVE_RESOLUTION.max, slowTime: 0, fastTime: 0 };
    for (let i = 0; i < 80; i++) state = nextAdaptiveResolution(state, 60, 0.1);
    expect(state.scale).toBe(ADAPTIVE_RESOLUTION.max);
  });
});

describe("interpolazione tra passi fisici", () => {
  it("mappa il tempo residuo dell'accumulatore in una frazione 0..1", () => {
    const step = 1 / 120;
    expect(renderInterpolationAlpha(0, step)).toBe(0);
    expect(renderInterpolationAlpha(step / 2, step)).toBeCloseTo(0.5, 5);
    expect(renderInterpolationAlpha(step, step)).toBe(1);
    expect(renderInterpolationAlpha(step * 1.7, step)).toBe(1);
    expect(renderInterpolationAlpha(-0.1, step)).toBe(0);
    expect(renderInterpolationAlpha(0.1, 0)).toBe(0);
    expect(renderInterpolationAlpha(Number.NaN, step)).toBe(0);
  });
});
