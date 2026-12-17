import { describe, expect, it } from "vitest";
import { SLOWMO_TRIGGER, shouldTriggerSlowMo } from "../src/game/slowmo";

describe("attivazione della regia rallentata", () => {
  it("non scatta mai se il rallentatore è disattivato", () => {
    expect(
      shouldTriggerSlowMo({ severity: 9, detachedCount: 5, glassJustShattered: true }, false),
    ).toBe(false);
  });

  it("ignora gli urti sotto la soglia minima anche con detriti o vetri", () => {
    expect(shouldTriggerSlowMo({ severity: 2.9, detachedCount: 3, glassJustShattered: true })).toBe(false);
    expect(shouldTriggerSlowMo({ severity: 3.05, detachedCount: 1, glassJustShattered: true })).toBe(false);
  });

  it("tra 3.1 e 3.6 richiede un distacco o un vetro rotto", () => {
    expect(shouldTriggerSlowMo({ severity: 3.15, detachedCount: 0, glassJustShattered: false })).toBe(false);
    expect(shouldTriggerSlowMo({ severity: 3.15, detachedCount: 1, glassJustShattered: false })).toBe(true);
    expect(shouldTriggerSlowMo({ severity: 3.35, detachedCount: 0, glassJustShattered: true })).toBe(false);
    expect(shouldTriggerSlowMo({ severity: 3.45, detachedCount: 0, glassJustShattered: true })).toBe(true);
  });

  it("oltre la soglia diretta scatta anche senza distacchi", () => {
    expect(SLOWMO_TRIGGER.directSeverity).toBeGreaterThan(SLOWMO_TRIGGER.detachSeverity);
    expect(shouldTriggerSlowMo({ severity: 3.6, detachedCount: 0, glassJustShattered: false })).toBe(true);
  });
});
