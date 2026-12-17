import { clamp01, easeInOutCubic, easeOutCubic, lerp } from "./math";

export interface SlowMoConfig {
  intro: number;
  hold: number;
  outro: number;
  slowScale: number;
}

export const DEFAULT_SLOWMO: SlowMoConfig = {
  intro: 0.11,
  hold: 1.55,
  outro: 0.48,
  slowScale: 0.16,
};

/**
 * Curva puramente temporale del rallentatore.
 * elapsed è in secondi reali dall'attivazione; il risultato è il timeScale della simulazione.
 */
export function slowMoTimeScale(elapsed: number, config: SlowMoConfig = DEFAULT_SLOWMO): number {
  const { intro, hold, outro, slowScale } = config;
  if (elapsed < 0) return 1;
  if (elapsed < intro) {
    return lerp(1, slowScale, easeOutCubic(elapsed / intro));
  }
  if (elapsed < intro + hold) {
    return slowScale;
  }
  if (elapsed < intro + hold + outro) {
    const t = (elapsed - intro - hold) / outro;
    return lerp(slowScale, 1, easeInOutCubic(t));
  }
  return 1;
}

export function slowMoPhase(
  elapsed: number,
  config: SlowMoConfig = DEFAULT_SLOWMO,
): "idle" | "intro" | "hold" | "outro" {
  if (elapsed < 0) return "idle";
  if (elapsed < config.intro) return "intro";
  if (elapsed < config.intro + config.hold) return "hold";
  if (elapsed < config.intro + config.hold + config.outro) return "outro";
  return "idle";
}

export function slowMoDuration(config: SlowMoConfig = DEFAULT_SLOWMO): number {
  return config.intro + config.hold + config.outro;
}

/** Intensità 0..1 usata dagli effetti visivi e dall'audio. */
export function slowMoIntensity(elapsed: number, config: SlowMoConfig = DEFAULT_SLOWMO): number {
  const scale = slowMoTimeScale(elapsed, config);
  return clamp01((1 - scale) / (1 - config.slowScale));
}

/** Soglie di attivazione della regia rallentata (delta-v equivalente). */
export const SLOWMO_TRIGGER = {
  minSeverity: 3.0,
  detachSeverity: 3.1,
  glassSeverity: 3.4,
  directSeverity: 3.6,
} as const;

export interface SlowMoTriggerInput {
  severity: number;
  detachedCount: number;
  glassJustShattered: boolean;
}

/**
 * Decide se un incidente merita la regia rallentata.
 * Le soglie sono volutamente selettive: sotto 3.1 non scatta mai, tra 3.1 e 3.6
 * serve un distacco o un vetro rotto, oltre 3.6 scatta anche senza detriti.
 */
export function shouldTriggerSlowMo(input: SlowMoTriggerInput, enabled = true): boolean {
  if (!enabled) return false;
  const { severity, detachedCount, glassJustShattered } = input;
  if (severity < SLOWMO_TRIGGER.minSeverity) return false;
  return (
    severity >= SLOWMO_TRIGGER.directSeverity ||
    (detachedCount > 0 && severity >= SLOWMO_TRIGGER.detachSeverity) ||
    (glassJustShattered && severity >= SLOWMO_TRIGGER.glassSeverity)
  );
}
