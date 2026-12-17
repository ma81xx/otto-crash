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
import { TRACK, type Track } from "./track";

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

export function gridSlot(index: number): GridSlot {
  const slot = clamp(Math.round(index), 0, START_GRID.SLOTS - 1);
  const row = Math.floor(slot / 2);
  const side = slot % 2 === 0 ? -1 : 1;
  return {
    index: slot,
    u: wrap01(START_GRID.FRONT_U - row * START_GRID.ROW_STEP_U),
    lateral: side * START_GRID.LATERAL,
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

export interface AIDriverConfig {
  startU: number;
  laneOffset: number;
  laneSwing: number;
  lanePhase: number;
  pace: number;
  reactionTime: number;
  maxLatAccel?: number;
  maxSpeed?: number;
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
  private raceTracker: RaceTracker = createRaceTracker();

  private steer = 0;
  private throttle = 0;
  private brake = 0;
  private reaction: number;
  private stuckTime = 0;
  private wrongWayTime = 0;
  private flippedTime = 0;
  private readonly tmpPos = new THREE.Vector3();
  private readonly tmpForward = new THREE.Vector3();
  private readonly tmpUp = new THREE.Vector3();
  private readonly tmpTarget = new THREE.Vector3();

  constructor(
    private readonly car: Car,
    private readonly track: Track,
    private readonly config: AIDriverConfig,
  ) {
    this.u = wrap01(config.startU);
    this.sampleIndex = Math.floor(this.u * TRACK.SAMPLES) % TRACK.SAMPLES;
    this.reaction = config.reactionTime;
  }

  reset(u = this.config.startU, reaction = this.config.reactionTime): void {
    this.u = wrap01(u);
    this.sampleIndex = Math.floor(this.u * TRACK.SAMPLES) % TRACK.SAMPLES;
    this.reaction = reaction;
    this.steer = 0;
    this.throttle = 0;
    this.brake = 0;
    this.stuckTime = 0;
    this.wrongWayTime = 0;
    this.flippedTime = 0;
    this.recoveries = 0;
    this.raceTracker = createRaceTracker();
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

  update(dt: number): CarInput {
    const car = this.car;
    const prevU = this.u;
    const pos = car.position(this.tmpPos);
    const nearest = this.track.nearest(pos, this.sampleIndex, 36);
    this.sampleIndex = nearest.index;
    this.u = this.track.refineU(pos, nearest);
    registerStartLineCrossing(this.raceTracker, prevU, this.u);

    // Auto distrutta: resta ferma dov'è, senza recupero automatico.
    if (car.isWrecked) {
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

    // Traiettoria personale: offset fisso più una lenta oscillazione lungo il giro.
    const lane = clamp(
      this.config.laneOffset + Math.sin(this.u * TAU + this.config.lanePhase) * this.config.laneSwing,
      -(TRACK.HALF_WIDTH - 2.8),
      TRACK.HALF_WIDTH - 2.8,
    );
    const lookahead = clamp(5 + speed * 0.55, 5.5, 15);
    const aheadFrame = this.track.frameAtU(wrap01(this.u + lookahead / this.track.length));
    this.tmpTarget.copy(aheadFrame.pos).addScaledVector(aheadFrame.right, lane);
    const steerTarget = steerToPoint(
      forward.x,
      forward.z,
      this.tmpTarget.x - pos.x,
      this.tmpTarget.z - pos.z,
    );

    // Velocità obiettivo: limite di punta più il vincolo di curvatura dei prossimi metri.
    // Un'auto con integrità ridotta rallenta anche nelle traiettorie scelte dall'IA.
    const integrityFactor = integrityPerformanceFactor(car.telemetry.integrity);
    const maxSpeed = this.config.maxSpeed ?? 25.5;
    const maxLatAccel = this.config.maxLatAccel ?? 7.5;
    let targetSpeed = maxSpeed * this.config.pace * integrityFactor;
    const samplesPerMeter = this.track.samples.length / this.track.length;
    const lookSamples = Math.round(34 * samplesPerMeter);
    for (let d = 2; d <= lookSamples; d += 4) {
      const k = this.track.curvature[(this.sampleIndex + d) % this.track.samples.length];
      const corner = Math.sqrt(maxLatAccel / Math.max(k, 1e-4)) * this.config.pace * integrityFactor;
      if (corner < targetSpeed) targetSpeed = corner;
    }
    targetSpeed = Math.max(targetSpeed, 7.5 * integrityFactor);

    const speedDiff = targetSpeed - Math.max(0, forwardSpeed);
    let throttleTarget = 0;
    let brakeTarget = 0;
    if (speedDiff > 0.3) {
      throttleTarget = clamp01(0.25 + speedDiff * 0.5);
      if (forwardSpeed < 2.2) throttleTarget = 1;
    } else if (speedDiff < -0.7) {
      brakeTarget = clamp01(-speedDiff * 0.22);
    } else {
      throttleTarget = 0.2;
    }

    this.steer = damp(this.steer, steerTarget, 11, dt);
    this.throttle = damp(this.throttle, throttleTarget, throttleTarget > this.throttle ? 8 : 11, dt);
    this.brake = damp(this.brake, brakeTarget, brakeTarget > this.brake ? 9 : 12, dt);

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

  private recover(): void {
    const u = wrap01(this.u + 0.006);
    const frame = this.track.frameAtU(u);
    this.car.placeAt(frame, 2.5);
    this.u = u;
    this.sampleIndex = Math.floor(u * TRACK.SAMPLES) % TRACK.SAMPLES;
    this.steer = 0;
    this.throttle = 0;
    this.brake = 0;
    this.stuckTime = 0;
    this.wrongWayTime = 0;
    this.flippedTime = 0;
    this.reaction = 0.25;
    this.recoveries++;
    this.writeInput(0, 0, 0, false);
  }

  private writeInput(throttle: number, brake: number, steer: number, handbrake: boolean): void {
    this.input.throttle = clamp01(throttle);
    this.input.brake = clamp01(brake);
    this.input.steer = clamp(steer, -1, 1);
    this.input.handbrake = handbrake;
  }
}
