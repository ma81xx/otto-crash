import type { CarInput } from "./car";
import { clamp, damp } from "./math";

const PREVENT = new Set([
  "ArrowUp",
  "ArrowDown",
  "ArrowLeft",
  "ArrowRight",
  "Space",
]);

export interface TouchDriveState {
  throttle: boolean;
  brake: boolean;
  left: boolean;
  right: boolean;
}

export const EMPTY_TOUCH_STATE: Readonly<TouchDriveState> = Object.freeze({
  throttle: false,
  brake: false,
  left: false,
  right: false,
});

/** Tastiera e comandi touch con assi morbidi: throttle, freno e sterzo non sono mai a scatti. */
export class InputController {
  private keys = new Set<string>();
  private touch: TouchDriveState = { ...EMPTY_TOUCH_STATE };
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
    this.clearTouchState();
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
    this.clearTouchState();
  }

  /** Aggiorna lo stato dei pulsanti touch; i campi omessi mantengono il valore attuale. */
  setTouchState(state: Partial<TouchDriveState>): void {
    this.touch = { ...this.touch, ...state };
  }

  clearTouchState(): void {
    this.touch = { ...EMPTY_TOUCH_STATE };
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
    const up = this.down("KeyW") || this.down("ArrowUp") || this.touch.throttle;
    const down = this.down("KeyS") || this.down("ArrowDown") || this.touch.brake;
    const left = this.down("KeyA") || this.down("ArrowLeft") || this.touch.left;
    const right = this.down("KeyD") || this.down("ArrowRight") || this.touch.right;
    // Il freno a mano resta solo da tastiera: su touch non c'è più un pulsante dedicato.
    const handbrake = this.down("Space");

    const throttleTarget = up && !down ? 1 : 0;
    const brakeTarget = down && !up ? 1 : 0;
    const steerTarget = (right ? 1 : 0) - (left ? 1 : 0);

    // Acceleratore quasi istantaneo: ~45% al primo frame a 60 fps, ~97% in 100 ms.
    this.throttle = damp(this.throttle, throttleTarget, throttleTarget > this.throttle ? 36 : 20, dt);
    this.brake = damp(this.brake, brakeTarget, brakeTarget > this.brake ? 10 : 12, dt);
    // Sterzo digitale reattivo: ~80% in 100 ms in ingresso, ritorno rapido al centro.
    this.steer = damp(this.steer, steerTarget, steerTarget !== 0 ? 16 : 20, dt);

    return {
      throttle: clamp(this.throttle, 0, 1),
      brake: clamp(this.brake, 0, 1),
      steer: clamp(this.steer, -1, 1),
      handbrake,
    };
  }
}
