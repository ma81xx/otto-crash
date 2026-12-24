/** Scala di risoluzione iniziale per la qualità Prestazioni su dispositivi modesti. */
export function initialLowPowerScale(cores: number, memoryGb: number, touch = false): number {
  if (cores <= 4 || memoryGb <= 3) return 0.65;
  if (cores <= 6 || memoryGb <= 4) return 0.8;
  if (touch) return 0.85;
  return 1;
}

/**
 * Su hardware molto limitato o su touch (dove il costo di compositing è maggiore)
 * meglio evitare l'MSAA del contesto WebGL.
 */
export function shouldDisableAntialias(cores: number, memoryGb: number, touch = false): boolean {
  return touch || cores <= 6 || memoryGb <= 4;
}

/**
 * Frazione del passo fisso da interpolare sul render (0..1). L'accumulatore
 * contiene il tempo trascorso dopo l'ultimo passo: senza interpolazione le auto
 * avanzano a scatti di 1/120 s e il difetto cresce con la velocità.
 */
export function renderInterpolationAlpha(accumulator: number, step: number): number {
  if (!(step > 0) || !Number.isFinite(accumulator)) return 0;
  return Math.min(1, Math.max(0, accumulator / step));
}

export interface AdaptiveResolutionState {
  scale: number;
  slowTime: number;
  fastTime: number;
}

export const ADAPTIVE_RESOLUTION = {
  min: 0.6,
  max: 1,
  stepDown: 0.1,
  stepUp: 0.1,
  lowFps: 42,
  highFps: 56,
  slowSeconds: 2,
  fastSeconds: 5,
} as const;

/**
 * Risoluzione dinamica per la qualità Prestazioni: abbassa il pixel ratio se gli
 * FPS restano sotto 42, lo rialza se restano sopra 56. Le isteresi evitano oscillazioni.
 */
export function nextAdaptiveResolution(
  state: AdaptiveResolutionState,
  fps: number,
  dt: number,
): AdaptiveResolutionState {
  const c = ADAPTIVE_RESOLUTION;
  const eps = 1e-6;
  if (fps < c.lowFps) {
    const slowTime = state.slowTime + dt;
    if (slowTime >= c.slowSeconds - eps && state.scale > c.min) {
      return { scale: Math.max(c.min, state.scale - c.stepDown), slowTime: 0, fastTime: 0 };
    }
    return { scale: state.scale, slowTime, fastTime: 0 };
  }
  if (fps > c.highFps) {
    const fastTime = state.fastTime + dt;
    if (fastTime >= c.fastSeconds - eps && state.scale < c.max) {
      return { scale: Math.min(c.max, state.scale + c.stepUp), slowTime: 0, fastTime: 0 };
    }
    return { scale: state.scale, slowTime: 0, fastTime };
  }
  return { scale: state.scale, slowTime: 0, fastTime: 0 };
}
