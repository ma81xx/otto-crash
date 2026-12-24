import * as THREE from "three";
import { EMPTY_INPUT, integrityPerformanceFactor, type Car, type CarInput } from "./car";
import { clamp, clamp01, damp, TAU, wrap01 } from "./math";
import {
  createRaceTracker,
  raceCompleted,
  raceProgress as computeRaceProgress,
  registerStartLineCrossing,
  type RaceTracker,
} from "./race";
import type { Track } from "./track";
import type { TrackGridDef } from "./track-defs";
import {
  AIRacecraft,
  type AILevel,
  type RacecraftPlan,
  type RacecraftSnapshot,
} from "./ai-racecraft";

/** Griglia di partenza a due colonne: slot pari a lateral negativo, dispari a positivo. */
export const START_GRID = {
  FRONT_U: 0.985,
  ROW_STEP_U: 0.0125,
  LATERAL: 2.7,
  SLOTS: 6,
  PLAYER_SLOT: 5,
} as const;

export interface GridSlot {
  index: number;
  u: number;
  lateral: number;
}

/** La griglia può essere espressa in frazioni di giro o in metri dalla linea di partenza. */
export function gridSlot(index: number, grid?: Partial<TrackGridDef>): GridSlot {
  const slot = clamp(Math.round(index), 0, START_GRID.SLOTS - 1);
  const row = Math.floor(slot / 2);
  const side = slot % 2 === 0 ? -1 : 1;
  const frontU = grid?.frontU ?? START_GRID.FRONT_U;
  const rowStepU = grid?.rowStepU ?? START_GRID.ROW_STEP_U;
  const lateral = grid?.lateral ?? START_GRID.LATERAL;
  return {
    index: slot,
    u: wrap01(frontU - row * rowStepU),
    lateral: side * lateral,
  };
}

/**
 * Sterzo normalizzato (-1 sinistra, +1 destra) per puntare un bersaglio in XZ.
 * La destra del pilota, con forward (fx, fz) e up +Y, è (-fz, fx).
 */
export function steerToPoint(forwardX: number, forwardZ: number, dx: number, dz: number): number {
  const targetLen = Math.hypot(dx, dz);
  const forwardLen = Math.hypot(forwardX, forwardZ);
  if (targetLen < 1e-5 || forwardLen < 1e-5) return 0;
  const nx = dx / targetLen;
  const nz = dz / targetLen;
  const fx = forwardX / forwardLen;
  const fz = forwardZ / forwardLen;
  const ahead = nx * fx + nz * fz;
  const right = nx * -fz + nz * fx;
  return clamp(Math.atan2(right, ahead) / 0.5, -1, 1);
}

export const AI_DRIVING = {
  /** Finestra di anticipo per la traiettoria che taglia l'interno della curva. */
  CORNER_LOOK_START_M: 4,
  CORNER_LOOK_END_M: 28,
  CORNER_STEP_M: 2,
  CORNER_REF_CURVATURE: 0.035,
  MAX_CORNER_LINE_CUT_M: 3.6,
  /** Offset laterale massimo storico sul circuito otto; il GP lo ricava dalla propria larghezza. */
  MAX_LINE_OFFSET_M: 5.05,
  /** Orizzonte di frenata e passo di campionamento della curvatura. */
  BRAKE_HORIZON_M: 72,
  BRAKE_STEP_M: 2,
} as const;

/**
 * Offset laterale (metri, verso +right della pista) per tagliare l'interno della
 * prossima curva. La curvatura con segno viene mediata su una finestra davanti
 * all'auto con più peso verso l'apice; lineSkill 0 = nessun taglio, 1 = deciso.
 */
export function cornerLineBias(
  signedCurvature: ArrayLike<number>,
  sampleIndex: number,
  samplesPerMeter: number,
  lineSkill: number,
): number {
  const skill = clamp01(lineSkill);
  const n = signedCurvature.length;
  if (skill <= 0 || n === 0) return 0;
  const span = AI_DRIVING.CORNER_LOOK_END_M - AI_DRIVING.CORNER_LOOK_START_M;
  let sum = 0;
  let weightSum = 0;
  for (let d = AI_DRIVING.CORNER_LOOK_START_M; d <= AI_DRIVING.CORNER_LOOK_END_M; d += AI_DRIVING.CORNER_STEP_M) {
    const offset = Math.round(d * samplesPerMeter);
    const idx = ((sampleIndex + offset) % n + n) % n;
    const t = (d - AI_DRIVING.CORNER_LOOK_START_M) / span;
    const weight = 0.65 + 0.7 * Math.sin(Math.PI * t);
    sum += signedCurvature[idx] * weight;
    weightSum += weight;
  }
  const avg = sum / weightSum;
  return Math.tanh(avg / AI_DRIVING.CORNER_REF_CURVATURE) * skill * AI_DRIVING.MAX_CORNER_LINE_CUT_M;
}

/**
 * Velocità massima consentita ADESSO per arrivare alla velocità di curva corretta
 * nei prossimi metri: v = sqrt(v_curva² + 2·a_frenata·distanza). Più alta è
 * brakeDecel, più il pilota può staccare tardi; il minimo su tutto l'orizzonte
 * tiene conto delle curve successive e della frenata progressiva.
 */
export function cornerEntrySpeedLimit(
  curvature: ArrayLike<number>,
  sampleIndex: number,
  samplesPerMeter: number,
  maxLatAccel: number,
  brakeDecel: number,
  horizonMeters: number = AI_DRIVING.BRAKE_HORIZON_M,
  stepMeters: number = AI_DRIVING.BRAKE_STEP_M,
  grades?: ArrayLike<number>,
): number {
  const n = curvature.length;
  if (n === 0) return Infinity;
  const lat = Math.max(0.5, maxLatAccel);
  const decel = Math.max(0.5, brakeDecel);
  let limit = Infinity;
  const step = Math.max(0.5, stepMeters);
  for (let d = 0; d <= horizonMeters + 1e-6; d += step) {
    const offset = Math.round(d * samplesPerMeter);
    const idx = ((sampleIndex + offset) % n + n) % n;
    const k = Math.max(curvature[idx], 1e-4);
    const corner = Math.sqrt(lat / k);
    // In discesa la gravità aiuta l'auto: la frenata disponibile cala e si stacca prima.
    // In salita succede il contrario. La pendenza è il componente y della tangente.
    const grade = grades && grades.length > 0 ? clamp(grades[idx], -0.12, 0.12) : 0;
    const effectiveDecel = Math.max(0.5, decel + 9.81 * grade);
    const allowed = Math.sqrt(corner * corner + 2 * effectiveDecel * d);
    if (allowed < limit) limit = allowed;
  }
  return limit;
}

export interface AIDriverConfig {
  startU: number;
  laneOffset: number;
  laneSwing: number;
  lanePhase: number;
  pace: number;
  reactionTime: number;
  maxLatAccel?: number;
  maxSpeed?: number;
  /** 0..1: quanto taglia l'interno in curva (0 = linea personale, 1 = deciso). */
  lineSkill?: number;
  /** Decelerazione efficace (m/s²): più alta = stacca più tardi. */
  brakeDecel?: number;
  /** Reattività dello sterzo (1 = base). */
  steerResponse?: number;
}

/** Giocatore osservato dalla condotta di gara, con progresso continuo in giri. */
export interface AIDriverOpponent {
  car: Car;
  progress: number;
}

/**
 * Pilota automatico per le auto rivali: segue la linea della pista con una
 * traiettoria personale, rallenta in curva usando la curvatura precalcolata e
 * si rimette in carreggiata se viene ribaltato o bloccato da un urto.
 */
export class AIDriver {
  readonly input: CarInput = { ...EMPTY_INPUT };
  u: number;
  sampleIndex: number;
  recoveries = 0;
  private raceTracker: RaceTracker;

  private steer = 0;
  private throttle = 0;
  private brake = 0;
  private reaction: number;
  private readonly lineSkill: number;
  private readonly brakeDecel: number;
  private readonly maxLatAccel: number;
  private readonly steerResponse: number;
  private readonly maxLineOffset: number;
  private stuckTime = 0;
  private wrongWayTime = 0;
  private flippedTime = 0;
  private readonly racecraft: AIRacecraft;
  private readonly tmpPos = new THREE.Vector3();
  private readonly tmpForward = new THREE.Vector3();
  private readonly tmpUp = new THREE.Vector3();
  private readonly tmpTarget = new THREE.Vector3();
  private readonly tmpOpponentPos = new THREE.Vector3();
  private readonly tmpOpponentForward = new THREE.Vector3();

  constructor(
    private readonly car: Car,
    private readonly track: Track,
    private readonly config: AIDriverConfig,
    level: AILevel = "base",
  ) {
    this.u = wrap01(config.startU);
    this.sampleIndex = Math.floor(this.u * this.track.def.samples) % this.track.def.samples;
    this.reaction = config.reactionTime;
    this.maxLineOffset = Math.max(2, this.track.halfWidth - 2.35);
    this.raceTracker = createRaceTracker(this.track.raceLaps);
    this.lineSkill = clamp01(config.lineSkill ?? 0.5);
    this.brakeDecel = clamp(config.brakeDecel ?? 8, 4, 14);
    this.maxLatAccel = clamp(config.maxLatAccel ?? 7.5, 4, 14);
    this.steerResponse = clamp(config.steerResponse ?? 1, 0.7, 1.3);
    this.racecraft = new AIRacecraft(level);
  }

  setLevel(level: AILevel): void {
    this.racecraft.setLevel(level);
  }

  racecraftSnapshot(): RacecraftSnapshot {
    return this.racecraft.snapshot();
  }

  reset(u = this.config.startU, reaction = this.config.reactionTime): void {
    this.u = wrap01(u);
    this.sampleIndex = Math.floor(this.u * this.track.def.samples) % this.track.def.samples;
    this.reaction = reaction;
    this.steer = 0;
    this.throttle = 0;
    this.brake = 0;
    this.stuckTime = 0;
    this.wrongWayTime = 0;
    this.flippedTime = 0;
    this.recoveries = 0;
    this.raceTracker = createRaceTracker(this.track.raceLaps);
    this.racecraft.reset();
    this.writeInput(0, 0, 0, false);
  }

  get raceProgress(): number {
    return computeRaceProgress(this.raceTracker, this.u);
  }

  get raceFinished(): boolean {
    return raceCompleted(this.raceTracker);
  }

  get raceLaps(): number {
    return this.raceTracker.laps;
  }

  update(dt: number, opponent?: AIDriverOpponent): CarInput {
    const car = this.car;
    const prevU = this.u;
    const pos = car.position(this.tmpPos);
    const nearest = this.track.nearest(pos, this.sampleIndex, 36);
    this.sampleIndex = nearest.index;
    this.u = this.track.refineU(pos, nearest);
    registerStartLineCrossing(this.raceTracker, prevU, this.u);

    // Auto distrutta: resta ferma dov'è, senza recupero automatico.
    if (car.isWrecked) {
      this.racecraft.idle(dt);
      this.reaction = 0;
      this.steer = damp(this.steer, 0, 10, dt);
      this.throttle = 0;
      this.brake = 0;
      this.stuckTime = 0;
      this.wrongWayTime = 0;
      this.flippedTime = 0;
      this.writeInput(0, 0, 0, false);
      return this.input;
    }

    if (this.reaction > 0) {
      this.reaction -= dt;
      this.racecraft.idle(dt);
      this.steer = damp(this.steer, 0, 10, dt);
      this.throttle = 0;
      this.brake = 0;
      this.writeInput(0, 0, this.steer, false);
      return this.input;
    }

    const forward = car.forwardVector(this.tmpForward);
    const up = car.upVector(this.tmpUp);
    const forwardSpeed = car.telemetry.forwardSpeed;
    const speed = Math.abs(forwardSpeed);
    const currentSample = this.track.samples[this.sampleIndex];
    const headingDot = forward.x * currentSample.forward.x + forward.z * currentSample.forward.z;
    const racecraft = opponent
      ? this.updateRacecraft(dt, opponent, pos, forward, forwardSpeed)
      : this.racecraft.idle(dt);

    // Traiettoria personale + taglio dell'interno: il punto bersaglio è sulla linea
    // calcolata all'altezza del punto di aggancio, non semplicemente traslato.
    // In attacco la condotta di gara può imporre il lato del giocatore.
    const samplesPerMeter = this.track.samples.length / this.track.length;
    // Nei contatti mirati si guarda più vicino, così la sterzata raggiunge l'auto rivale.
    const lookahead =
      racecraft.contact === "none"
        ? clamp(4.4 + speed * 0.48, 5, 13.5)
        : clamp(2.8 + speed * 0.16, 3.5, 7);
    const targetU = wrap01(this.u + lookahead / this.track.length);
    const aheadFrame = this.track.frameAtU(targetU);
    const baseLane = clamp(
      this.config.laneOffset + Math.sin(targetU * TAU + this.config.lanePhase) * this.config.laneSwing,
      -this.track.halfWidth + 2.8,
      this.track.halfWidth - 2.8,
    );
    const cornerBias = cornerLineBias(
      this.track.signedCurvature,
      this.sampleIndex,
      samplesPerMeter,
      this.lineSkill,
    );
    const racecraftLane =
      racecraft.laneOverride === null
        ? null
        : clamp(racecraft.laneOverride, -this.maxLineOffset, this.maxLineOffset);
    const lane = racecraftLane ?? clamp(baseLane + cornerBias, -this.maxLineOffset, this.maxLineOffset);
    this.tmpTarget.copy(aheadFrame.pos).addScaledVector(aheadFrame.right, lane);
    const steerTarget = clamp(
      steerToPoint(forward.x, forward.z, this.tmpTarget.x - pos.x, this.tmpTarget.z - pos.z) *
        this.steerResponse,
      -1,
      1,
    );

    // Velocità obiettivo: limite di punta e frenata calcolata sulla curvatura dei
    // prossimi metri (v = sqrt(v_curva² + 2·a_frenata·distanza)). L'integrità ridotta
    // scala sia il limite sia la velocità di curva, come per il giocatore.
    const integrityFactor = integrityPerformanceFactor(car.telemetry.integrity);
    // Il boost alza solo il limite di punta: la velocità di curva resta quella del pilota.
    const maxSpeed =
      (this.config.maxSpeed ?? 25.5) * this.config.pace * integrityFactor * racecraft.boostMultiplier;
    const cornerLimit =
      cornerEntrySpeedLimit(
        this.track.curvature,
        this.sampleIndex,
        samplesPerMeter,
        this.maxLatAccel,
        this.brakeDecel,
        AI_DRIVING.BRAKE_HORIZON_M,
        AI_DRIVING.BRAKE_STEP_M,
        this.track.grades,
      ) * integrityFactor;
    let targetSpeed = Math.min(maxSpeed, cornerLimit);
    targetSpeed = Math.max(targetSpeed, 7.5 * integrityFactor);

    const speedDiff = targetSpeed - Math.max(0, forwardSpeed);
    let throttleTarget = 0;
    let brakeTarget = 0;
    if (speedDiff > 0.25) {
      throttleTarget = clamp01(0.3 + speedDiff * 0.55);
      if (forwardSpeed < 2.2) throttleTarget = 1;
    } else if (speedDiff < -0.35) {
      brakeTarget = clamp01(-speedDiff * 0.28);
    } else {
      throttleTarget = 0.2;
    }

    this.steer = damp(this.steer, steerTarget, 11 * this.steerResponse, dt);
    this.throttle = damp(this.throttle, throttleTarget, throttleTarget > this.throttle ? 8 : 11, dt);
    this.brake = damp(this.brake, brakeTarget, brakeTarget > this.brake ? 10 : 12, dt);

    // Recupero automatico: ribaltata, bloccata o contro-mano.
    if (up.y < 0.35) this.flippedTime += dt;
    else this.flippedTime = 0;
    if (headingDot < -0.25 && speed > 2.5) this.wrongWayTime += dt;
    else this.wrongWayTime = Math.max(0, this.wrongWayTime - dt * 1.5);
    if (throttleTarget > 0.5 && speed < 1.6) this.stuckTime += dt;
    else this.stuckTime = Math.max(0, this.stuckTime - dt * 2);

    if (this.flippedTime > 1.1 || this.wrongWayTime > 2.2 || this.stuckTime > 2.8) {
      this.recover();
      return this.input;
    }

    this.writeInput(throttleTarget === 0 ? 0 : this.throttle, brakeTarget === 0 ? 0 : this.brake, this.steer, false);
    return this.input;
  }

  private updateRacecraft(
    dt: number,
    opponent: AIDriverOpponent,
    pos: THREE.Vector3,
    forward: THREE.Vector3,
    rivalSpeed: number,
  ): RacecraftPlan {
    const player = opponent.car;
    const playerPos = player.position(this.tmpOpponentPos);
    const playerNearest = this.track.nearest(playerPos, this.sampleIndex, 72);
    const pRight = playerNearest.sample.right;
    const playerLateral =
      (playerPos.x - playerNearest.sample.pos.x) * pRight.x +
      (playerPos.z - playerNearest.sample.pos.z) * pRight.z;
    const currentSample = this.track.samples[this.sampleIndex];
    const rivalLateral =
      (pos.x - currentSample.pos.x) * currentSample.right.x +
      (pos.z - currentSample.pos.z) * currentSample.right.z;
    const playerForward = player.forwardVector(this.tmpOpponentForward);
    const aligned = forward.x * playerForward.x + forward.z * playerForward.z > 0.25;
    const curvature = this.track.signedCurvature[this.sampleIndex] ?? 0;
    const insideSide: -1 | 0 | 1 = curvature > 1e-4 ? 1 : curvature < -1e-4 ? -1 : 0;
    // Positivo = giocatore davanti. Il progresso continuo evita errori sul giro.
    const gapMeters = (opponent.progress - this.raceProgress) * this.track.length;
    return this.racecraft.update(dt, {
      active: true,
      gapMeters,
      rivalLateral,
      playerLateral,
      halfWidth: this.track.halfWidth,
      insideSide,
      rivalSpeed,
      playerSpeed: player.telemetry.forwardSpeed,
      playerWrecked: player.isWrecked,
      playerAligned: aligned,
    });
  }

  private recover(): void {
    const u = wrap01(this.u + 0.006);
    const frame = this.track.frameAtU(u);
    this.car.placeAt(frame, 2.5);
    this.u = u;
    this.sampleIndex = Math.floor(u * this.track.def.samples) % this.track.def.samples;
    this.steer = 0;
    this.throttle = 0;
    this.brake = 0;
    this.stuckTime = 0;
    this.wrongWayTime = 0;
    this.flippedTime = 0;
    this.reaction = 0.25;
    this.recoveries++;
    this.racecraft.reset();
    this.writeInput(0, 0, 0, false);
  }

  private writeInput(throttle: number, brake: number, steer: number, handbrake: boolean): void {
    this.input.throttle = clamp01(throttle);
    this.input.brake = clamp01(brake);
    this.input.steer = clamp(steer, -1, 1);
    this.input.handbrake = handbrake;
  }
}
