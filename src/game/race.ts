export const RACE_LAPS = 8;

export interface RaceTracker {
  started: boolean;
  laps: number;
  /** Giri previsti dal tracciato: il circuito otto ne fa 8, il GP meno. */
  targetLaps: number;
}

export function createRaceTracker(targetLaps = RACE_LAPS): RaceTracker {
  return { started: false, laps: 0, targetLaps: Math.max(1, Math.round(targetLaps)) };
}

/**
 * Registra un passaggio in avanti sulla linea di partenza.
 * Il primo passaggio avvia il primo giro; dal secondo in poi completa un giro.
 * Restituisce true quando vengono completati i giri previsti dal tracciato.
 */
export function registerStartLineCrossing(tracker: RaceTracker, prevU: number, u: number): boolean {
  if (!(prevU > 0.8 && u < 0.2)) return false;
  if (!tracker.started) {
    tracker.started = true;
    return false;
  }
  tracker.laps += 1;
  return tracker.laps >= tracker.targetLaps;
}

/** Progresso continuo di gara: cresce senza salti attraverso la linea di partenza. */
export function raceProgress(tracker: RaceTracker, u: number): number {
  return tracker.started ? tracker.laps + 1 + u : u;
}

export function raceCompleted(tracker: RaceTracker): boolean {
  return tracker.started && tracker.laps >= tracker.targetLaps;
}

export interface RaceRankEntry {
  progress: number;
  finishedOrder: number | null;
}

/** Posizioni 1-based nell'ordine dell'array di ingresso. */
export function computeRacePositions(entries: readonly RaceRankEntry[]): number[] {
  const order = entries.map((_, i) => i).sort((a, b) => {
    const ea = entries[a];
    const eb = entries[b];
    if (ea.finishedOrder !== null || eb.finishedOrder !== null) {
      if (ea.finishedOrder === null) return 1;
      if (eb.finishedOrder === null) return -1;
      return ea.finishedOrder - eb.finishedOrder;
    }
    return eb.progress - ea.progress;
  });
  const positions = new Array<number>(entries.length).fill(1);
  order.forEach((entryIndex, rank) => {
    positions[entryIndex] = rank + 1;
  });
  return positions;
}
