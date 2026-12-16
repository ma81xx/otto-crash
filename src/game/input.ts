import type { CarInput } from "./car";
import { clamp, damp } from "./math";

const PREVENT = new Set([
  "ArrowUp",
  "ArrowDown",
  "ArrowLeft",
  "ArrowRight",
  "Space",
]);

/** Tastiera con assi morbidi: throttle, freno e sterzo non sono mai a scatti. */
export class InputController {
  private keys = new Set<string>();
  private throttle = 0;
  private brake = 0;
  private steer = 0;
  private attached = false;

  private onKeyDown = (e: KeyboardEvent): void => {
    if (PREVENT.has(e.code)) e.preventDefault();
    if (e.repeat) return;
    this.keys.add(e.code);
  };

  private onKeyUp = (e: KeyboardEvent): void => {
    this.keys.delete(e.code);
  };

  private onBlur = (): void => {
    this.keys.clear();
  };

  attach(): void {
    if (this.attached) return;
    this.attached = true;
    window.addEventListener("keydown", this.onKeyDown, { passive: false });
    window.addEventListener("keyup", this.onKeyUp);
    window.addEventListener("blur", this.onBlur);
  }

  detach(): void {
    if (!this.attached) return;
    this.attached = false;
    window.removeEventListener("keydown", this.onKeyDown);
    window.removeEventListener("keyup", this.onKeyUp);
    window.removeEventListener("blur", this.onBlur);
    this.keys.clear();
  }

  releaseAll(): void {
    this.keys.clear();
  }

  /** Azzera gli assi (usato quando si riprende da una pausa). */
  resetAxes(): void {
    this.throttle = 0;
    this.brake = 0;
    this.steer = 0;
  }

  isDown(...codes: string[]): boolean {
    for (const c of codes) if (this.keys.has(c)) return true;
    return false;
  }

  private down(code: string): boolean {
    return this.keys.has(code);
  }

  sample(dt: number): CarInput {
    const up = this.down("KeyW") || this.down("ArrowUp");
    const down = this.down("KeyS") || this.down("ArrowDown");
    const left = this.down("KeyA") || this.down("ArrowLeft");
    const right = this.down("KeyD") || this.down("ArrowRight");
    const handbrake = this.down("Space");

    const throttleTarget = up && !down ? 1 : 0;
    const brakeTarget = down && !up ? 1 : 0;
    const steerTarget = (right ? 1 : 0) - (left ? 1 : 0);

    this.throttle = damp(this.throttle, throttleTarget, throttleTarget > this.throttle ? 7 : 11, dt);
    this.brake = damp(this.brake, brakeTarget, brakeTarget > this.brake ? 10 : 12, dt);
    this.steer = damp(this.steer, steerTarget, steerTarget !== 0 ? 5.6 : 8.5, dt);

    return {
      throttle: clamp(this.throttle, 0, 1),
      brake: clamp(this.brake, 0, 1),
      steer: clamp(this.steer, -1, 1),
      handbrake,
    };
  }
}
