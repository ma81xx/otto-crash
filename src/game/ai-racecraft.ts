import { clamp, clamp01 } from "./math";

export type AILevel = "base" | "medium" | "high";
export const AI_LEVEL_IDS: readonly AILevel[] = ["base", "medium", "high"];

export const AI_LEVEL_LABELS: Record<AILevel, string> = {
  base: "BASE",
  medium: "MEDIO",
  high: "AGGRESSIVO",
};

export function isAILevel(value: unknown): value is AILevel {
  return value === "base" || value === "medium" || value === "high";
}

export function parseAILevel(value: string | null): AILevel {
  return isAILevel(value) ? value : "base";
}

export type RacecraftContact = "none" | "side" | "rear";

/**
 * Parametri comuni a tutti i livelli competitivi. Il boost è volutamente identico
 * tra MEDIO e AGGRESSIVO: il livello più alto deve lottare di più, non correre di più.
 * BASE non usa il modulo e mantiene la guida precedente.
 */
export const AI_RACECRAFT = {
  BOOST_STRENGTH: 0.05,
  BOOST_MIN_GAP_M: 1.5,
  BOOST_WINDOW_M: 26,
  BOOST_MIN_SPEED: 8,
  BOOST_RAMP_PER_S: 5,
  BOOST_DECAY_PER_S: 3.5,
  BOOST_MAX_ACTIVE_S: 3,
  BOOST_COOLDOWN_S: 4,
  /** Distanza tra i centri per affiancarsi senza toccarsi. */
  PASS_OFFSET_M: 2.25,
  /** Spostamento iniziale verso il lato di attacco. */
  SETUP_OFFSET_M: 1.45,
  /** Offset ridotto per cercare lo sportello con la fisica normale. */
  CONTACT_OFFSET_M: 1.45,
  CONTACT_REAR_OFFSET_M: 0.9,
  PASS_MARGIN_M: 3.2,
  PASS_HOLD_S: 1,
  FAILURE_HEAT: 0.36,
  HEAT_DECAY_PER_S: 0.03,
  CONTACT_HOLD_S: 0.65,
  WALL_MARGIN_M: 2.35,
} as const;

interface AILevelRules {
  attemptRange: number;
  failGap: number;
  confirmTime: number;
  maxAttemptTime: number;
  retryDelay: number;
  contactThreshold: number;
  contactCooldown: number;
  contactMaxClosing: number;
}

const BASE_RULES: AILevelRules = {
  attemptRange: 0,
  failGap: 0,
  confirmTime: 0,
  maxAttemptTime: 0,
  retryDelay: 0,
  contactThreshold: Infinity,
  contactCooldown: Infinity,
  contactMaxClosing: 0,
};

export const AI_LEVEL_RULES: Record<AILevel, AILevelRules> = {
  base: BASE_RULES,
  medium: {
    attemptRange: 16,
    failGap: 22,
    confirmTime: 0.5,
    maxAttemptTime: 9,
    retryDelay: 1.2,
    contactThreshold: Infinity,
    contactCooldown: Infinity,
    contactMaxClosing: 0,
  },
  high: {
    attemptRange: 20,
    failGap: 26,
    confirmTime: 0.3,
    maxAttemptTime: 14,
    retryDelay: 0.8,
    contactThreshold: 0.65,
    contactCooldown: 2.6,
    contactMaxClosing: 4.5,
  },
};

export interface RacecraftObservation {
  /** Falsa durante countdown, pausa, recupero o auto distrutta. */
  active: boolean;
  /** Positivo quando il giocatore è davanti al rivale, in metri di pista. */
  gapMeters: number;
  rivalLateral: number;
  playerLateral: number;
  halfWidth: number;
  /** Lato interno della curva: +1 destra, -1 sinistra, 0 rettilineo. */
  insideSide: -1 | 0 | 1;
  rivalSpeed: number;
  playerSpeed: number;
  playerWrecked: boolean;
  playerAligned: boolean;
}

export interface RacecraftPlan {
  /** Moltiplicatore del solo limite di punta; 1 = nessun boost. */
  boostMultiplier: number;
  /** Linea assoluta rispetto al centro pista, oppure null per la traiettoria personale. */
  laneOverride: number | null;
  contact: RacecraftContact;
  attacking: boolean;
  pressure: number;
  frustration: number;
}

export interface RacecraftSnapshot {
  attemptActive: boolean;
  failedAttempts: number;
  frustration: number;
  boostMultiplier: number;
  contact: RacecraftContact;
  contactCooldown: number;
}

const NEUTRAL_PLAN: RacecraftPlan = {
  boostMultiplier: 1,
  laneOverride: null,
  contact: "none",
  attacking: false,
  pressure: 0,
  frustration: 0,
};

/**
 * Pianificatore puro di condotta di gara contro il giocatore. Non conosce Three.js
 * né Rapier: riceve solo misure relative e restituisce boost, linea e intento di
 * contatto. Ogni contatto resta poi affidato alla normale fisica dell'auto.
 */
export class AIRacecraft {
  private level: AILevel;
  private attemptActive = false;
  private attemptTime = 0;
  private closeTime = 0;
  private successHold = 0;
  private retryCooldown = 0;
  private failedAttempts = 0;
  private frustration = 0;
  private attackSide: -1 | 0 | 1 = 0;
  private boostActiveTime = 0;
  private boostCooldown = 0;
  private boostLevel = 0;
  private contact: RacecraftContact = "none";
  private contactHold = 0;
  private contactCooldown = 0;

  constructor(level: AILevel = "base") {
    this.level = level;
  }

  get currentLevel(): AILevel {
    return this.level;
  }

  setLevel(level: AILevel): void {
    if (level === this.level) return;
    this.level = level;
    // Cambio da menu o pausa: nessuna aggressività eredita lo stato precedente.
    this.resetContest();
    this.frustration = 0;
    this.failedAttempts = 0;
    this.boostActiveTime = 0;
    this.boostCooldown = 0;
    this.boostLevel = 0;
    this.contactCooldown = 0;
  }

  reset(): void {
    this.resetContest();
    this.failedAttempts = 0;
    this.frustration = 0;
    this.boostActiveTime = 0;
    this.boostCooldown = 0;
    this.boostLevel = 0;
    this.contactCooldown = 0;
  }

  /** Ferma attacco e contatto in corso senza azzerare la memoria di gara. */
  interrupt(): void {
    this.resetContest();
  }

  /** Avanza solo i decadimenti quando il pilota non può attaccare. */
  idle(dt: number): RacecraftPlan {
    this.interrupt();
    this.boostLevel = moveToward(this.boostLevel, 0, AI_RACECRAFT.BOOST_DECAY_PER_S * dt);
    this.boostCooldown = Math.max(0, this.boostCooldown - dt);
    this.boostActiveTime = 0;
    this.retryCooldown = Math.max(0, this.retryCooldown - dt);
    this.contactCooldown = Math.max(0, this.contactCooldown - dt);
    this.decayFrustration(dt, false);
    return this.makePlan(null, false);
  }

  update(dt: number, obs: RacecraftObservation): RacecraftPlan {
    const step = Math.max(0, dt);
    this.boostCooldown = Math.max(0, this.boostCooldown - step);
    this.retryCooldown = Math.max(0, this.retryCooldown - step);
    this.contactCooldown = Math.max(0, this.contactCooldown - step);

    if (this.level === "base") {
      this.interrupt();
      this.boostLevel = 0;
      this.boostActiveTime = 0;
      return { ...NEUTRAL_PLAN };
    }

    const rules = AI_LEVEL_RULES[this.level];
    if (!obs.active) {
      return this.idle(step);
    }

    const boost = this.updateBoost(step, obs);
    this.updateAttempt(step, obs, rules);

    let laneOverride: number | null = null;
    const contesting = this.attemptActive && obs.gapMeters >= -1;
    this.updateContact(step, obs, rules, contesting);

    if (contesting) {
      if (this.contact === "side") {
        const side = this.attackSide !== 0 ? this.attackSide : this.contactSide(obs);
        laneOverride = this.clampLane(obs.playerLateral + side * AI_RACECRAFT.CONTACT_OFFSET_M, obs);
      } else if (this.contact === "rear") {
        const side = this.attackSide !== 0 ? this.attackSide : this.contactSide(obs);
        laneOverride = this.clampLane(obs.playerLateral + side * AI_RACECRAFT.CONTACT_REAR_OFFSET_M, obs);
      } else if (this.attackSide !== 0) {
        const offset =
          obs.gapMeters > 7 ? AI_RACECRAFT.SETUP_OFFSET_M : AI_RACECRAFT.PASS_OFFSET_M;
        laneOverride = this.clampLane(obs.playerLateral + this.attackSide * offset, obs);
      } else {
        laneOverride = this.clampLane(obs.playerLateral, obs);
      }
    }

    const contestWindow = obs.gapMeters > 0 && obs.gapMeters <= rules.attemptRange;
    this.decayFrustration(step, this.attemptActive || contestWindow);
    return this.makePlan(laneOverride, boost > 1);
  }

  snapshot(): RacecraftSnapshot {
    return {
      attemptActive: this.attemptActive,
      failedAttempts: this.failedAttempts,
      frustration: this.frustration,
      boostMultiplier: 1 + this.boostLevel * (this.level === "base" ? 0 : AI_RACECRAFT.BOOST_STRENGTH),
      contact: this.contact,
      contactCooldown: this.contactCooldown,
    };
  }

  private updateBoost(dt: number, obs: RacecraftObservation): number {
    const eligible =
      !obs.playerWrecked &&
      obs.playerAligned &&
      obs.rivalSpeed >= AI_RACECRAFT.BOOST_MIN_SPEED &&
      obs.gapMeters >= AI_RACECRAFT.BOOST_MIN_GAP_M &&
      obs.gapMeters <= AI_RACECRAFT.BOOST_WINDOW_M;

    if (eligible && this.boostCooldown <= 0) {
      this.boostActiveTime += dt;
      if (this.boostActiveTime >= AI_RACECRAFT.BOOST_MAX_ACTIVE_S) {
        this.boostActiveTime = 0;
        this.boostCooldown = AI_RACECRAFT.BOOST_COOLDOWN_S;
      } else {
        this.boostLevel = moveToward(this.boostLevel, 1, AI_RACECRAFT.BOOST_RAMP_PER_S * dt);
      }
    } else {
      this.boostLevel = moveToward(this.boostLevel, 0, AI_RACECRAFT.BOOST_DECAY_PER_S * dt);
      if (!eligible) this.boostActiveTime = 0;
    }
    return 1 + this.boostLevel * AI_RACECRAFT.BOOST_STRENGTH;
  }

  private updateAttempt(dt: number, obs: RacecraftObservation, rules: AILevelRules): void {
    if (!this.attemptActive) {
      const approaching =
        obs.gapMeters > 0 && obs.gapMeters <= rules.attemptRange && obs.rivalSpeed > 4;
      this.closeTime = approaching ? this.closeTime + dt : 0;
      if (this.closeTime >= rules.confirmTime && this.retryCooldown <= 0) {
        this.attemptActive = true;
        this.attemptTime = 0;
        this.successHold = 0;
        this.attackSide = this.chooseAttackSide(obs);
      }
      return;
    }

    this.attemptTime += dt;
    if (obs.gapMeters <= -AI_RACECRAFT.PASS_MARGIN_M) this.successHold += dt;
    else this.successHold = 0;

    if (this.successHold >= AI_RACECRAFT.PASS_HOLD_S) {
      // Sorpasso completato: il pilota torna alla propria traiettoria e si calma.
      this.attemptActive = false;
      this.frustration = 0;
      this.failedAttempts = 0;
      this.retryCooldown = 0;
      this.attackSide = 0;
      this.contact = "none";
      this.contactHold = 0;
      return;
    }

    if (obs.gapMeters > rules.failGap || this.attemptTime >= rules.maxAttemptTime) {
      this.failAttempt(rules);
    }
  }

  private failAttempt(rules: AILevelRules): void {
    this.attemptActive = false;
    this.attemptTime = 0;
    this.successHold = 0;
    this.closeTime = 0;
    this.retryCooldown = rules.retryDelay;
    this.attackSide = 0;
    this.contact = "none";
    this.contactHold = 0;
    this.failedAttempts++;
    this.frustration = clamp01(this.frustration + AI_RACECRAFT.FAILURE_HEAT);
  }

  private updateContact(
    dt: number,
    obs: RacecraftObservation,
    rules: AILevelRules,
    contesting: boolean,
  ): void {
    const unsafe =
      !contesting ||
      obs.playerWrecked ||
      !obs.playerAligned ||
      obs.rivalSpeed - obs.playerSpeed > rules.contactMaxClosing;
    if (this.contactHold > 0) {
      if (unsafe) {
        this.contactHold = 0;
        this.contact = "none";
      } else {
        this.contactHold = Math.max(0, this.contactHold - dt);
        if (this.contactHold <= 0) this.contact = "none";
      }
      return;
    }

    this.contact = "none";
    if (
      unsafe ||
      !this.attemptActive ||
      this.frustration < rules.contactThreshold ||
      this.contactCooldown > 0
    ) {
      return;
    }

    const lateralGap = obs.playerLateral - obs.rivalLateral;
    const speedDiff = obs.rivalSpeed - obs.playerSpeed;
    const alongside =
      obs.gapMeters >= -2.5 &&
      obs.gapMeters <= 4.5 &&
      Math.abs(lateralGap) >= 1.3 &&
      Math.abs(lateralGap) <= 3.4 &&
      Math.abs(speedDiff) <= 5;
    const closeBehind =
      obs.gapMeters > 4.5 &&
      obs.gapMeters <= 8.5 &&
      Math.abs(lateralGap) <= AI_RACECRAFT.SETUP_OFFSET_M + 0.2 &&
      speedDiff >= 0 &&
      speedDiff <= rules.contactMaxClosing;
    if (!alongside && !closeBehind) return;

    this.contact = alongside ? "side" : "rear";
    this.contactHold = AI_RACECRAFT.CONTACT_HOLD_S;
    this.contactCooldown = rules.contactCooldown;
  }

  private chooseAttackSide(obs: RacecraftObservation): -1 | 0 | 1 {
    const limit = Math.max(2, obs.halfWidth - AI_RACECRAFT.WALL_MARGIN_M);
    const fits = (side: -1 | 1) => {
      const lane = obs.playerLateral + side * AI_RACECRAFT.PASS_OFFSET_M;
      return lane >= -limit && lane <= limit;
    };
    const currentSide: -1 | 1 = obs.rivalLateral <= obs.playerLateral ? -1 : 1;
    const preference: Array<-1 | 1> =
      obs.gapMeters < 8
        ? [currentSide, -currentSide as -1 | 1]
        : obs.insideSide !== 0
          ? [obs.insideSide, -obs.insideSide as -1 | 1]
          : [currentSide, -currentSide as -1 | 1];
    for (const side of preference) if (fits(side)) return side;
    return 0;
  }

  private contactSide(obs: RacecraftObservation): -1 | 1 {
    // Senza lato d'attacco valido, spinge dal lato in cui già si trova.
    if (Math.abs(obs.playerLateral - obs.rivalLateral) < 0.2) {
      return obs.insideSide !== 0 ? obs.insideSide : 1;
    }
    return obs.rivalLateral <= obs.playerLateral ? -1 : 1;
  }

  private clampLane(lane: number, obs: RacecraftObservation): number {
    const limit = Math.max(2, obs.halfWidth - AI_RACECRAFT.WALL_MARGIN_M);
    return clamp(lane, -limit, limit);
  }

  private decayFrustration(dt: number, contesting: boolean): void {
    if (!contesting) {
      this.frustration = Math.max(0, this.frustration - AI_RACECRAFT.HEAT_DECAY_PER_S * dt);
    }
  }

  private resetContest(): void {
    this.attemptActive = false;
    this.attemptTime = 0;
    this.closeTime = 0;
    this.successHold = 0;
    this.retryCooldown = 0;
    this.attackSide = 0;
    this.contact = "none";
    this.contactHold = 0;
  }

  private makePlan(laneOverride: number | null, boosting: boolean): RacecraftPlan {
    const rules = AI_LEVEL_RULES[this.level];
    const pressure = rules.attemptRange > 0 ? clamp01(this.frustration / 0.36) : 0;
    return {
      boostMultiplier: 1 + this.boostLevel * (this.level === "base" ? 0 : AI_RACECRAFT.BOOST_STRENGTH),
      laneOverride,
      contact: this.contact,
      attacking: this.attemptActive || boosting,
      pressure,
      frustration: this.frustration,
    };
  }
}

function moveToward(value: number, target: number, maxDelta: number): number {
  if (value < target) return Math.min(target, value + maxDelta);
  if (value > target) return Math.max(target, value - maxDelta);
  return value;
}
