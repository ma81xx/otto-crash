import { EMPTY_TOUCH_STATE, type TouchDriveState } from "./input";

type DriveAction = keyof TouchDriveState;
type TouchCommand = "camera" | "recover" | "pause";

const DRIVE_ACTIONS: readonly DriveAction[] = ["throttle", "brake", "left", "right", "handbrake"];
const TOUCH_COMMANDS: readonly TouchCommand[] = ["camera", "recover", "pause"];

export interface TouchControlsHandlers {
  onDrive: (state: TouchDriveState) => void;
  onCamera: () => void;
  onRecover: () => void;
  onPause: () => void;
}

function isDriveAction(value: string | undefined): value is DriveAction {
  return value !== undefined && (DRIVE_ACTIONS as readonly string[]).includes(value);
}

function isTouchCommand(value: string | undefined): value is TouchCommand {
  return value !== undefined && (TOUCH_COMMANDS as readonly string[]).includes(value);
}

/**
 * Attiva l'interfaccia touch sui dispositivi senza puntatore preciso.
 * `?touch=1` e `?touch=0` forzano la scelta per il collaudo da desktop.
 */
export function prefersTouchControls(): boolean {
  const override = new URLSearchParams(window.location.search).get("touch");
  if (override === "1" || override === "on" || override === "true") return true;
  if (override === "0" || override === "off" || override === "false") return false;

  const coarse = window.matchMedia("(pointer: coarse)").matches;
  const noHover = window.matchMedia("(hover: none)").matches;
  return coarse || (noHover && navigator.maxTouchPoints > 0);
}

/**
 * Pulsanti di guida su schermo. Ogni dito è tracciato per pointerId, così
 * sterzo, gas, freno e freno a mano restano premuti insieme senza conflitti.
 */
export class TouchControls {
  private readonly root: HTMLElement;
  private readonly driveButtons: Array<{ button: HTMLButtonElement; action: DriveAction }> = [];
  private readonly commandButtons: Array<{ button: HTMLButtonElement; command: TouchCommand }> = [];
  private readonly pointers = new Map<number, { action: DriveAction; button: HTMLButtonElement }>();
  private readonly counts: Record<DriveAction, number> = {
    throttle: 0,
    brake: 0,
    left: 0,
    right: 0,
    handbrake: 0,
  };
  private enabled = false;
  private abort: AbortController | null = null;

  constructor(private readonly handlers: TouchControlsHandlers) {
    const root = document.getElementById("touch-controls");
    if (!root) throw new Error("Elemento UI mancante: #touch-controls");
    this.root = root;

    for (const button of root.querySelectorAll<HTMLButtonElement>("[data-touch-action]")) {
      const action = button.dataset.touchAction;
      if (isDriveAction(action)) this.driveButtons.push({ button, action });
    }
    for (const button of root.querySelectorAll<HTMLButtonElement>("[data-touch-command]")) {
      const command = button.dataset.touchCommand;
      if (isTouchCommand(command)) this.commandButtons.push({ button, command });
    }
  }

  setEnabled(enabled: boolean): void {
    if (enabled === this.enabled) return;
    this.enabled = enabled;
    if (enabled) {
      this.attach();
    } else {
      this.detach();
      this.releaseAll();
    }
  }

  /** Rilascia tutti i tocchi attivi (pausa, recupero, cambio di orientamento). */
  releaseAll(): void {
    for (const active of this.pointers.values()) active.button.classList.remove("is-pressed");
    this.pointers.clear();
    for (const action of DRIVE_ACTIONS) this.counts[action] = 0;
    this.emit();
  }

  dispose(): void {
    this.setEnabled(false);
  }

  private attach(): void {
    if (this.abort) return;
    const controller = new AbortController();
    this.abort = controller;
    const { signal } = controller;

    window.addEventListener("blur", () => this.releaseAll(), { signal });
    document.addEventListener(
      "visibilitychange",
      () => {
        if (document.hidden) this.releaseAll();
      },
      { signal },
    );
    window.addEventListener("pointerup", (e) => this.releasePointer(e.pointerId), { signal });
    window.addEventListener("pointercancel", (e) => this.releasePointer(e.pointerId), { signal });
    this.root.addEventListener("contextmenu", (e) => e.preventDefault(), { signal });

    for (const { button, action } of this.driveButtons) {
      button.addEventListener(
        "pointerdown",
        (e) => {
          if (e.pointerType === "mouse" && e.button !== 0) return;
          e.preventDefault();
          if (this.pointers.has(e.pointerId)) return;
          this.pointers.set(e.pointerId, { action, button });
          this.counts[action]++;
          button.classList.add("is-pressed");
          try {
            button.setPointerCapture(e.pointerId);
          } catch {
            // La cattura non è disponibile: pointerup sul window farà comunque da fallback.
          }
          this.emit();
        },
        { signal },
      );
      button.addEventListener("lostpointercapture", (e) => this.releasePointer(e.pointerId), { signal });
    }

    for (const { button, command } of this.commandButtons) {
      button.addEventListener(
        "click",
        (e) => {
          e.preventDefault();
          if (!this.enabled) return;
          switch (command) {
            case "camera":
              this.handlers.onCamera();
              break;
            case "recover":
              this.handlers.onRecover();
              break;
            case "pause":
              this.handlers.onPause();
              break;
          }
        },
        { signal },
      );
    }
  }

  private detach(): void {
    this.abort?.abort();
    this.abort = null;
  }

  private releasePointer(pointerId: number): void {
    const active = this.pointers.get(pointerId);
    if (!active) return;
    this.pointers.delete(pointerId);
    this.counts[active.action] = Math.max(0, this.counts[active.action] - 1);
    if (this.counts[active.action] === 0) active.button.classList.remove("is-pressed");
    this.emit();
  }

  private emit(): void {
    const state: TouchDriveState = {
      ...EMPTY_TOUCH_STATE,
      throttle: this.counts.throttle > 0,
      brake: this.counts.brake > 0,
      left: this.counts.left > 0,
      right: this.counts.right > 0,
      handbrake: this.counts.handbrake > 0,
    };
    this.handlers.onDrive(state);
  }
}
