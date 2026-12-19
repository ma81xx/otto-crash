import { describe, expect, it } from "vitest";
import { CAMERA_LOOK, advanceLookHold, dragLookOffset, recenterLookOffset } from "../src/game/camera";

describe("orbita touch della telecamera", () => {
  it("trascinando a destra la visuale ruota a destra; l'asse Y è invertito", () => {
    const right = dragLookOffset({ yaw: 0, pitch: 0 }, 100, 0);
    expect(right.yaw).toBeCloseTo(-100 * CAMERA_LOOK.YAW_SENSITIVITY, 6);
    expect(right.yaw).toBeLessThan(0);
    expect(right.pitch).toBe(0);

    // Asse Y invertito: trascinare in basso alza la camera, in alto la abbassa.
    const down = dragLookOffset({ yaw: 0, pitch: 0 }, 0, 100);
    expect(down.pitch).toBeCloseTo(100 * CAMERA_LOOK.PITCH_SENSITIVITY, 6);
    expect(down.pitch).toBeGreaterThan(0);
    expect(down.yaw).toBe(0);

    const up = dragLookOffset({ yaw: 0, pitch: 0 }, 0, -50);
    expect(up.pitch).toBeCloseTo(-50 * CAMERA_LOOK.PITCH_SENSITIVITY, 6);
    expect(up.pitch).toBeLessThan(0);
  });

  it("limita yaw e pitch per non far capovolgere o interrare la camera", () => {
    const leftUp = dragLookOffset({ yaw: 0, pitch: 0 }, -99999, -99999);
    expect(leftUp.yaw).toBeCloseTo(Math.PI, 6);
    expect(leftUp.pitch).toBeCloseTo(CAMERA_LOOK.MIN_PITCH, 6);

    const rightDown = dragLookOffset({ yaw: 0, pitch: 0 }, 99999, 99999);
    expect(rightDown.yaw).toBeCloseTo(-Math.PI, 6);
    expect(rightDown.pitch).toBeCloseTo(CAMERA_LOOK.MAX_PITCH, 6);
  });

  it("al rilascio torna lentamente e dolcemente verso l'inseguimento", () => {
    let yaw = 1.4;
    let pitch = 0.5;
    let prevYaw = Math.abs(yaw);
    for (let i = 0; i < 30; i++) {
      yaw = recenterLookOffset(yaw, 1 / 60);
      pitch = recenterLookOffset(pitch, 1 / 60);
      expect(Math.abs(yaw)).toBeLessThanOrEqual(prevYaw);
      prevYaw = Math.abs(yaw);
    }
    // Dopo mezzo secondo la visuale non è già tornata: il ritorno è lento.
    expect(Math.abs(yaw)).toBeGreaterThan(0.05);
    expect(Math.abs(pitch)).toBeGreaterThan(0.01);

    for (let i = 0; i < 90; i++) {
      yaw = recenterLookOffset(yaw, 1 / 60);
      pitch = recenterLookOffset(pitch, 1 / 60);
    }
    expect(Math.abs(yaw)).toBeLessThan(0.01);
    expect(Math.abs(pitch)).toBeLessThan(0.01);
    expect(recenterLookOffset(0.0001, 1 / 60)).toBe(0);
  });

  it("dopo il rilascio mantiene l'orbita libera per 3 secondi prima del ritorno", () => {
    expect(CAMERA_LOOK.RETURN_DELAY).toBe(3);
    let hold: number = CAMERA_LOOK.RETURN_DELAY;
    let yaw = 1.2;
    // Per 3 secondi a 60 fps l'attesa assorbe tutto il delta: la visuale non si muove.
    for (let i = 0; i < 180; i++) {
      const step = advanceLookHold(hold, 1 / 60);
      hold = step.hold;
      yaw = recenterLookOffset(yaw, step.dt);
    }
    expect(hold).toBeCloseTo(0, 6);
    expect(yaw).toBe(1.2);

    // Il passo successivo inizia il ritorno, con il tempo residuo oltre l'attesa.
    const firstStep = advanceLookHold(hold, 0.1);
    expect(firstStep.hold).toBe(0);
    expect(firstStep.dt).toBeCloseTo(0.1, 6);
    const nextYaw = recenterLookOffset(yaw, firstStep.dt);
    expect(nextYaw).toBeGreaterThan(0.5);
    expect(nextYaw).toBeLessThan(yaw);

    // Un ritardo frazionario viene smaltito correttamente nello stesso passo.
    const split = advanceLookHold(0.04, 0.1);
    expect(split.hold).toBe(0);
    expect(split.dt).toBeCloseTo(0.06, 6);
    expect(advanceLookHold(0, -1).dt).toBe(0);
  });
});
