import { describe, expect, it } from "vitest";
import { BRAKE_BALANCE, distributeBraking, wheelFrictionSlip } from "../src/game/brake-balance";

describe("ripartizione della frenata", () => {
  it("a ruote dritte conserva esattamente la frenata storica 50/50", () => {
    for (const speed of [5, 20, 40]) {
      const d = distributeBraking(1, 0, speed);
      expect(d.scale).toBe(1);
      expect(d.frontShare).toBe(0.5);
      expect(d.front).toBeCloseTo(BRAKE_BALANCE.FORCE_PER_WHEEL, 10);
      expect(d.rear).toBeCloseTo(BRAKE_BALANCE.FORCE_PER_WHEEL, 10);
    }
  });

  it("a bassa velocità non modula nemmeno con sterzo pieno", () => {
    const d = distributeBraking(1, 1, 10);
    expect(d.scale).toBe(1);
    expect(d.frontShare).toBe(0.5);
    expect(d.front).toBeCloseTo(105, 10);
    expect(d.rear).toBeCloseTo(105, 10);
  });

  it("ad alta velocità e sterzo pieno taglia l'88% e sposta il freno al 70% davanti", () => {
    const d = distributeBraking(1, 1, 39);
    expect(d.scale).toBeCloseTo(0.12, 10);
    expect(d.frontShare).toBeCloseTo(0.7, 10);
    const total = d.front + d.rear;
    expect(total).toBeCloseTo(210 * 0.12, 8);
    expect(d.front).toBeCloseTo(total * 0.7, 8);
    expect(d.rear).toBeCloseTo(total * 0.3, 8);
  });

  it("modula in modo progressivo e simmetrico tra destra e sinistra", () => {
    const right = distributeBraking(1, 0.025, 30);
    const left = distributeBraking(1, -0.025, 30);
    expect(right).toEqual(left);
    expect(right.scale).toBeLessThan(1);
    expect(right.scale).toBeGreaterThan(0.12);
    expect(right.frontShare).toBeGreaterThan(0.5);
    expect(right.frontShare).toBeLessThan(0.7);

    const speeds = [12, 20, 30, 34].map((v) => distributeBraking(1, 1, v).scale);
    for (let i = 1; i < speeds.length; i++) expect(speeds[i]).toBeLessThanOrEqual(speeds[i - 1]);

    const steers = [0, 0.01, 0.03, 0.05, 1].map((s) => distributeBraking(1, s, 39).scale);
    for (let i = 1; i < steers.length; i++) expect(steers[i]).toBeLessThanOrEqual(steers[i - 1]);
    expect(steers[steers.length - 1]).toBeCloseTo(0.12, 10);
  });

  it("scala linearmente con la pressione del freno e ignora valori fuori range", () => {
    const full = distributeBraking(1, 0.5, 39);
    const half = distributeBraking(0.5, 0.5, 39);
    expect(half.front).toBeCloseTo(full.front * 0.5, 10);
    expect(half.rear).toBeCloseTo(full.rear * 0.5, 10);
    expect(distributeBraking(0, 1, 39).front).toBe(0);
    expect(distributeBraking(-1, 1, 39).front).toBe(0);
    expect(distributeBraking(2, 1, 39).front).toBeCloseTo(full.front, 10);
  });

  it("usa la velocità in modulo, così non dipende dal verso", () => {
    expect(distributeBraking(1, 0.5, -39)).toEqual(distributeBraking(1, 0.5, 39));
  });
});

describe("aderenza laterale delle ruote", () => {
  it("in frenata normale il posteriore sale a 2,85 mentre l'anteriore resta 2,65", () => {
    expect(wheelFrictionSlip(true, false, false)).toBe(BRAKE_BALANCE.FRONT_FRICTION_SLIP);
    expect(wheelFrictionSlip(false, false, false)).toBe(BRAKE_BALANCE.REAR_FRICTION_SLIP);
    expect(wheelFrictionSlip(false, true, false)).toBe(BRAKE_BALANCE.REAR_BRAKING_FRICTION_SLIP);
    expect(wheelFrictionSlip(true, true, false)).toBe(BRAKE_BALANCE.FRONT_FRICTION_SLIP);
  });

  it("il freno a mano mantiene il posteriore a 1,3 per la derapata voluta", () => {
    expect(wheelFrictionSlip(false, true, true)).toBe(BRAKE_BALANCE.REAR_HANDBRAKE_FRICTION_SLIP);
    expect(wheelFrictionSlip(false, false, true)).toBe(BRAKE_BALANCE.REAR_HANDBRAKE_FRICTION_SLIP);
    expect(wheelFrictionSlip(true, true, true)).toBe(BRAKE_BALANCE.FRONT_FRICTION_SLIP);
  });
});
