import { clamp01, smoothstep } from "./math";

/**
 * Parametri della frenata con assistenza di stabilità. A ruote dritte la forza
 * resta quella storica (50/50, 105 per ruota). Ad alta velocità, appena si sterza,
 * il freno totale cala fino al 12% e si sposta sul davanti, lasciando aderenza
 * laterale alle gomme. Sotto i ~43 km/h l'assistenza non interviene.
 */
export const BRAKE_BALANCE = {
  FORCE_PER_WHEEL: 105,
  BASE_FRONT_SHARE: 0.5,
  STEERED_FRONT_SHARE: 0.7,
  ASSIST_START_SPEED: 12,
  ASSIST_FULL_SPEED: 34,
  ASSIST_START_STEER: 0.005,
  ASSIST_FULL_STEER: 0.05,
  MAX_STEER_REDUCTION: 0.88,
  FRONT_FRICTION_SLIP: 2.65,
  REAR_FRICTION_SLIP: 2.55,
  REAR_BRAKING_FRICTION_SLIP: 2.85,
  REAR_HANDBRAKE_FRICTION_SLIP: 1.3,
} as const;

export interface BrakeDistribution {
  /** Forza frenante per ruota anteriore. */
  front: number;
  /** Forza frenante per ruota posteriore. */
  rear: number;
  /** Quota della forza totale assegnata all'anteriore (0.5..0.7). */
  frontShare: number;
  /** Frazione della forza storica mantenuta (0.12..1). */
  scale: number;
}

/**
 * Ripartisce il freno tra gli assi. La riduzione in sterzata cresce con velocità
 * e angolo di sterzo ed è simmetrica tra destra e sinistra.
 */
export function distributeBraking(
  brake: number,
  steer: number,
  forwardSpeed: number,
): BrakeDistribution {
  const input = clamp01(brake);
  const speedFactor = smoothstep(
    BRAKE_BALANCE.ASSIST_START_SPEED,
    BRAKE_BALANCE.ASSIST_FULL_SPEED,
    Math.abs(forwardSpeed),
  );
  const steerFactor = smoothstep(
    BRAKE_BALANCE.ASSIST_START_STEER,
    BRAKE_BALANCE.ASSIST_FULL_STEER,
    Math.abs(steer),
  );
  const assist = speedFactor * steerFactor;
  const scale = 1 - BRAKE_BALANCE.MAX_STEER_REDUCTION * assist;
  const frontShare =
    BRAKE_BALANCE.BASE_FRONT_SHARE +
    (BRAKE_BALANCE.STEERED_FRONT_SHARE - BRAKE_BALANCE.BASE_FRONT_SHARE) * assist;
  const total = BRAKE_BALANCE.FORCE_PER_WHEEL * 2 * input * scale;
  return {
    front: total * frontShare,
    rear: total * (1 - frontShare),
    frontShare,
    scale,
  };
}

/**
 * Aderenza laterale della ruota. Il posteriore guadagna tenuta solo in frenata,
 * mentre il freno a mano torna al valore che favorisce la derapata voluta.
 */
export function wheelFrictionSlip(isFront: boolean, braking: boolean, handbrake: boolean): number {
  if (isFront) return BRAKE_BALANCE.FRONT_FRICTION_SLIP;
  if (handbrake) return BRAKE_BALANCE.REAR_HANDBRAKE_FRICTION_SLIP;
  return braking ? BRAKE_BALANCE.REAR_BRAKING_FRICTION_SLIP : BRAKE_BALANCE.REAR_FRICTION_SLIP;
}
