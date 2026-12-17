export const START_COUNTDOWN = {
  /** Secondi per ciascun numero (3, 2, 1). */
  STEP_SECONDS: 1,
  STEPS: 3,
  /** Quanto resta visibile il verde "VIA!" dopo lo sblocco. */
  GO_HOLD_SECONDS: 1.2,
} as const;

/** Istante in cui il semaforo diventa verde e le auto possono partire. */
export const COUNTDOWN_RELEASE_SECONDS = START_COUNTDOWN.STEP_SECONDS * START_COUNTDOWN.STEPS;

/** Durata totale dell'overlay di partenza (countdown + permanenza del verde). */
export const COUNTDOWN_TOTAL_SECONDS = COUNTDOWN_RELEASE_SECONDS + START_COUNTDOWN.GO_HOLD_SECONDS;

export type CountdownPhase = "3" | "2" | "1" | "go" | "done";

export interface CountdownSnapshot {
  phase: CountdownPhase;
  label: string;
  red: boolean;
  green: boolean;
  /** Overlay e semaforo ancora visibili. */
  active: boolean;
  /** true da "VIA!" in poi: la griglia è sbloccata e la fisica può partire. */
  go: boolean;
}

/** Fotografia pura del countdown di partenza a partire dai secondi trascorsi. */
export function countdownSnapshot(elapsed: number): CountdownSnapshot {
  const t = Number.isNaN(elapsed) ? 0 : Math.max(0, elapsed);
  if (t < COUNTDOWN_RELEASE_SECONDS) {
    const remaining = Math.ceil((COUNTDOWN_RELEASE_SECONDS - t) / START_COUNTDOWN.STEP_SECONDS);
    const number = Math.min(START_COUNTDOWN.STEPS, Math.max(1, remaining));
    const phase = String(number) as "3" | "2" | "1";
    return { phase, label: phase, red: true, green: false, active: true, go: false };
  }
  if (t < COUNTDOWN_TOTAL_SECONDS) {
    return { phase: "go", label: "VIA!", red: false, green: true, active: true, go: true };
  }
  return { phase: "done", label: "", red: false, green: false, active: false, go: true };
}
