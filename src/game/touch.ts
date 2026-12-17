import { EMPTY_TOUCH_STATE, type TouchDriveState } from "./input";

type DriveAction = keyof TouchDriveState;
type TouchCommand = "camera" | "recover" | "pause";

const DRIVE_ACTIONS: readonly DriveAction[] = ["throttle", "brake", "left", "right"];
const TOUCH_COMMANDS: readonly TouchCommand[] = ["camera", "recover", "pause"];

export interface TouchControlsHandlers {
  onDrive: (state: TouchDriveState) => void;
  onCamera: () => void;
  onRecover: () => void;
  onPause: () => void;
  /** Trascinamento in un'area libera: orbita la visuale attorno all'auto. */
  onLookDrag: (dx: number, dy: number) => void;
  /** Rilascio del dito che stava orbitando la visuale. */
  onLookEnd: () => void;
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
 * sterzo, gas e freno restano premuti insieme senza conflitti.
 */
export class TouchControls {
  private readonly root: HTMLElement;
  private readonly canvas: HTMLCanvasElement;
  private readonly driveButtons: Array<{ button: HTMLButtonElement; action: DriveAction }> = [];
  private readonly commandButtons: Array<{ button: HTMLButtonElement; command: TouchCommand }> = [];
  private readonly pointers = new Map<number, { action: DriveAction; button: HTMLButtonElement }>();
  private readonly counts: Record<DriveAction, number> = {
    throttle: 0,
    brake: 0,
    left: 0,
    right: 0,
  };
  private enabled = false;
  private abort: AbortController | null = null;
  private lookPointer: number | null = null;
  private lookLastX = 0;
  private lookLastY = 0;

  constructor(private readonly handlers: TouchControlsHandlers) {
    const root = document.getElementById("touch-controls");
    if (!root) throw new Error("Elemento UI mancante: #touch-controls");
    this.root = root;
    const canvas = document.getElementById("game");
    if (!(canvas instanceof HTMLCanvasElement)) throw new Error("Canvas di gioco non trovato");
    this.canvas = canvas;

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
    if (this.lookPointer !== null) {
      const pointerId = this.lookPointer;
      this.lookPointer = null;
      try {
        this.canvas.releasePointerCapture(pointerId);
      } catch {
        // Il pointer era già stato rilasciato.
      }
      this.handlers.onLookEnd();
    }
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

    // Trascinamento in area libera (canvas): orbita la visuale attorno all'auto.
    // I pulsanti sono elementi separati sopra il canvas, quindi non attivano il look.
    this.canvas.addEventListener("pointerdown", (e) => this.lookDown(e), { signal });
    this.canvas.addEventListener("pointermove", (e) => this.lookMove(e), { signal });
    this.canvas.addEventListener("pointerup", (e) => this.lookUp(e), { signal });
    this.canvas.addEventListener("pointercancel", (e) => this.lookUp(e), { signal });
    this.canvas.addEventListener("lostpointercapture", (e) => this.lookUp(e), { signal });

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

  private lookDown(e: PointerEvent): void {
    if (!this.enabled || this.lookPointer !== null) return;
    if (e.pointerType === "mouse" && e.button !== 0) return;
    this.lookPointer = e.pointerId;
    this.lookLastX = e.clientX;
    this.lookLastY = e.clientY;
    try {
      this.canvas.setPointerCapture(e.pointerId);
    } catch {
      // Fallback: pointermove/pointerup sul canvas continuano a funzionare.
    }
  }

  private lookMove(e: PointerEvent): void {
    if (e.pointerId !== this.lookPointer) return;
    const dx = e.clientX - this.lookLastX;
    const dy = e.clientY - this.lookLastY;
    this.lookLastX = e.clientX;
    this.lookLastY = e.clientY;
    if (dx === 0 && dy === 0) return;
    e.preventDefault();
    this.handlers.onLookDrag(dx, dy);
  }

  private lookUp(e: PointerEvent): void {
    if (e.pointerId !== this.lookPointer) return;
    this.lookPointer = null;
    this.handlers.onLookEnd();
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
    };
    this.handlers.onDrive(state);
  }
}
