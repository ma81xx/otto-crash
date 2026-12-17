export const RACE_LAPS = 8;

export interface RaceTracker {
  started: boolean;
  laps: number;
}

export function createRaceTracker(): RaceTracker {
  return { started: false, laps: 0 };
}

/**
 * Registra un passaggio in avanti sulla linea di partenza.
 * Il primo passaggio avvia il primo giro; dal secondo in poi completa un giro.
 * Restituisce true quando vengono completati gli 8 giri della gara.
 */
export function registerStartLineCrossing(tracker: RaceTracker, prevU: number, u: number): boolean {
  if (!(prevU > 0.8 && u < 0.2)) return false;
  if (!tracker.started) {
    tracker.started = true;
    return false;
  }
  tracker.laps += 1;
  return tracker.laps >= RACE_LAPS;
}

/** Progresso continuo di gara: cresce senza salti attraverso la linea di partenza. */
export function raceProgress(tracker: RaceTracker, u: number): number {
  return tracker.started ? tracker.laps + 1 + u : u;
}

export function raceCompleted(tracker: RaceTracker): boolean {
  return tracker.started && tracker.laps >= RACE_LAPS;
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
