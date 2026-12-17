import { describe, expect, it } from "vitest";
import { InputController } from "../src/game/input";

const STEP = 1 / 120;

function run(input: InputController, steps: number): void {
  for (let i = 0; i < steps; i++) input.sample(STEP);
}

describe("input touch", () => {
  it("gas e sterzo raggiungono i valori pieni con lo smorzamento", () => {
    const input = new InputController();
    input.setTouchState({ throttle: true, right: true });
    run(input, 240);

    const out = input.sample(STEP);
    expect(out.throttle).toBeCloseTo(1, 4);
    expect(out.brake).toBe(0);
    expect(out.steer).toBeCloseTo(1, 3);
    // Il freno a mano non ha più un comando touch: resta solo da tastiera (Spazio).
    expect(out.handbrake).toBe(false);
  });

  it("gas e freno premuti insieme si annullano, come da tastiera", () => {
    const input = new InputController();
    input.setTouchState({ throttle: true, brake: true });
    run(input, 120);

    const out = input.sample(STEP);
    expect(out.throttle).toBeCloseTo(0, 4);
    expect(out.brake).toBeCloseTo(0, 4);
    expect(out.steer).toBe(0);
  });

  it("sterzo opposto si annulla e il rilascio riporta gli assi verso lo zero", () => {
    const input = new InputController();
    input.setTouchState({ throttle: true, left: true, right: true });
    run(input, 240);

    let out = input.sample(STEP);
    expect(out.throttle).toBeCloseTo(1, 4);
    expect(out.steer).toBeCloseTo(0, 3);

    input.clearTouchState();
    run(input, 240);
    out = input.sample(STEP);
    expect(out.throttle).toBeLessThan(0.001);
    expect(out.brake).toBeLessThan(0.001);
    expect(out.steer).toBeLessThan(0.001);
    expect(out.handbrake).toBe(false);
  });

  it("setTouchState aggiorna solo i campi indicati e releaseAll azzera tutto", () => {
    const input = new InputController();
    input.setTouchState({ throttle: true });
    input.setTouchState({ right: true });
    run(input, 240);

    let out = input.sample(STEP);
    expect(out.throttle).toBeCloseTo(1, 4);
    expect(out.steer).toBeCloseTo(1, 3);

    input.releaseAll();
    run(input, 240);
    out = input.sample(STEP);
    expect(out.throttle).toBeLessThan(0.001);
    expect(out.steer).toBeLessThan(0.001);
    expect(out.handbrake).toBe(false);
  });

  it("il pulsante sinistra produce sterzo negativo e quello destra positivo", () => {
    const input = new InputController();
    input.setTouchState({ left: true });
    run(input, 240);
    expect(input.sample(STEP).steer).toBeCloseTo(-1, 3);

    input.setTouchState({ left: false, right: true });
    run(input, 240);
    expect(input.sample(STEP).steer).toBeCloseTo(1, 3);
  });

  it("l'acceleratore risponde subito: ~97% in 100 ms e cala in fretta al rilascio", () => {
    const input = new InputController();
    input.setTouchState({ throttle: true });
    run(input, 11);
    const pressed = input.sample(STEP); // 12 passi = 100 ms
    expect(pressed.throttle).toBeGreaterThan(0.96);
    expect(pressed.throttle).toBeLessThan(0.98);

    input.clearTouchState();
    run(input, 11);
    const released = input.sample(STEP); // 100 ms dal rilascio
    expect(released.throttle).toBeLessThan(0.25);
  });

  it("lo sterzo è reattivo: ~80% in 100 ms e quasi azzerato 200 ms dopo il rilascio", () => {
    const input = new InputController();
    input.setTouchState({ right: true });
    run(input, 11);
    const pressed = input.sample(STEP); // 12 passi = 100 ms
    expect(pressed.steer).toBeGreaterThan(0.78);
    expect(pressed.steer).toBeLessThan(0.82);

    input.clearTouchState();
    run(input, 23);
    const released = input.sample(STEP); // 24 passi = 200 ms
    expect(released.steer).toBeLessThan(0.02);
  });
});
