import * as THREE from "three";
import { Track } from "./track";
import {
  DEFAULT_SLOWMO,
  slowMoDuration,
  slowMoIntensity,
  slowMoTimeScale,
} from "./slowmo";
import { clamp, clamp01, damp, easeInOutCubic, lerp, mulberry32 } from "./math";

export type ShotType = "orbit" | "low" | "crane" | "close";

export interface CrashTrigger {
  point: THREE.Vector3;
  carPos: THREE.Vector3;
  forward: THREE.Vector3;
  right: THREE.Vector3;
  severity: number;
  zone: string;
}

export interface CameraContext {
  mode: "menu" | "drive";
  carPos: THREE.Vector3;
  carForward: THREE.Vector3;
  carRight: THREE.Vector3;
  carVelocity: THREE.Vector3;
  speedKmh: number;
}

export interface ShotInfo {
  type: ShotType;
  label: string;
  code: string;
}

interface ShotState extends ShotInfo {
  center: THREE.Vector3;
  forward: THREE.Vector3;
  right: THREE.Vector3;
  inward: THREE.Vector3;
  side: number;
  radius: number;
  height: number;
  seed: number;
}

const SHOTS: Record<ShotType, { label: string; code: string }> = {
  orbit: { label: "ORBITALE", code: "REGIA 01" },
  low: { label: "BORDO PISTA", code: "REGIA 02" },
  crane: { label: "CARRELLATA", code: "REGIA 03" },
  close: { label: "DETTAGLIO", code: "REGIA 04" },
};

interface ChaseMode {
  name: string;
  distance: number;
  height: number;
  ahead: number;
  fov: number;
}

const CHASE_MODES: ChaseMode[] = [
  { name: "INSEGUIMENTO", distance: 5.3, height: 2.02, ahead: 3.1, fov: 57 },
  { name: "RAVICINATA", distance: 3.95, height: 1.46, ahead: 2.5, fov: 64 },
  { name: "PANORAMICA", distance: 7.9, height: 3.45, ahead: 3.9, fov: 55 },
];

const UP = new THREE.Vector3(0, 1, 0);
const CINEMA_COOLDOWN_AFTER = 3.2;

export const CAMERA_LOOK = {
  /** Sensibilità del trascinamento touch (radianti per pixel). */
  YAW_SENSITIVITY: 0.0095,
  PITCH_SENSITIVITY: 0.005,
  MIN_PITCH: -0.28,
  MAX_PITCH: 0.55,
  /** Attesa prima di iniziare il ritorno in inseguimento dopo il rilascio (secondi). */
  RETURN_DELAY: 3.0,
  /** Velocità con cui la visuale torna in inseguimento al rilascio (più bassa = più lenta). */
  RETURN_RATE: 4.0,
} as const;

export interface LookOffset {
  yaw: number;
  pitch: number;
}

export interface LookHoldStep {
  /** Attesa residua prima che il ritorno possa iniziare. */
  hold: number;
  /** Quota del passo da usare per lo smorzamento del ritorno. */
  dt: number;
}

/**
 * Consuma l'attesa del ritorno della camera: durante i primi RETURN_DELAY secondi
 * dopo il rilascio l'orbita resta ferma, poi il tempo residuo del passo alimenta
 * lo smorzamento. Separare i due tempi rende il comportamento indipendente dal frame rate.
 */
export function advanceLookHold(holdRemaining: number, dt: number): LookHoldStep {
  const hold = Math.max(0, holdRemaining);
  const step = Math.max(0, dt);
  if (step <= hold) return { hold: hold - step, dt: 0 };
  return { hold: 0, dt: step - hold };
}

/** Applica un trascinamento (px) all'orbita libera attorno all'auto, con limiti. */
export function dragLookOffset(current: LookOffset, dx: number, dy: number): LookOffset {
  return {
    yaw: clamp(current.yaw - dx * CAMERA_LOOK.YAW_SENSITIVITY, -Math.PI, Math.PI),
    // Asse Y invertito: trascinando verso il basso la camera si alza.
    pitch: clamp(
      current.pitch + dy * CAMERA_LOOK.PITCH_SENSITIVITY,
      CAMERA_LOOK.MIN_PITCH,
      CAMERA_LOOK.MAX_PITCH,
    ),
  };
}

/** Ritorno esponenziale verso l'inseguimento quando il dito non sta trascinando. */
export function recenterLookOffset(value: number, dt: number): number {
  if (Math.abs(value) <= 0.0005) return 0;
  return damp(value, 0, CAMERA_LOOK.RETURN_RATE, dt);
}

export class CameraDirector {
  readonly camera: THREE.PerspectiveCamera;
  timeScale = 1;
  slowMo = 0;
  cinemaActive = false;
  cinemaElapsed = 0;
  shotInfo: ShotInfo | null = null;
  readonly slowMoConfig = { ...DEFAULT_SLOWMO };

  private chaseIndex = 0;
  private camPos = new THREE.Vector3(0, 8, -12);
  private camTarget = new THREE.Vector3();
  private camFov = 58;
  private initialized = false;
  private time = 0;
  private cooldown = 0;
  private shake = 0;
  private lastShot: ShotType | null = null;
  private shot: ShotState | null = null;
  /** Solo per i collaudi automatici: forza la prossima inquadratura. */
  debugNextShot: ShotType | null = null;
  private lastLook = new THREE.Vector3();
  private rng = mulberry32(4913);
  private lookYaw = 0;
  private lookPitch = 0;
  private lookHold = 0;
  private lookDragging = false;
  private lookPivot = new THREE.Vector3();
  private lookRelPos = new THREE.Vector3();
  private lookRelLook = new THREE.Vector3();
  private lookAxis = new THREE.Vector3();

  private v1 = new THREE.Vector3();
  private v2 = new THREE.Vector3();
  private v3 = new THREE.Vector3();
  private v4 = new THREE.Vector3();
  private v5 = new THREE.Vector3();
  private targetLook = new THREE.Vector3();
  private shakeOffset = new THREE.Vector3();

  constructor(aspect: number, private readonly track: Track) {
    this.camera = new THREE.PerspectiveCamera(58, aspect, 0.12, 1600);
    this.camera.position.copy(this.camPos);
  }

  setAspect(aspect: number): void {
    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();
  }

  get cameraModeName(): string {
    return CHASE_MODES[this.chaseIndex].name;
  }

  cycleCameraMode(): string {
    if (this.cinemaActive) return this.shotInfo?.label ?? "REGIA";
    this.chaseIndex = (this.chaseIndex + 1) % CHASE_MODES.length;
    return CHASE_MODES[this.chaseIndex].name;
  }

  /** Orbita libera attorno all'auto durante un trascinamento touch (dx, dy in pixel). */
  addLookDelta(dx: number, dy: number): void {
    if (this.cinemaActive || !Number.isFinite(dx) || !Number.isFinite(dy)) return;
    this.lookDragging = true;
    this.lookHold = CAMERA_LOOK.RETURN_DELAY;
    const next = dragLookOffset({ yaw: this.lookYaw, pitch: this.lookPitch }, dx, dy);
    this.lookYaw = next.yaw;
    this.lookPitch = next.pitch;
  }

  /** Fine del trascinamento: la visuale resta libera per 3 s, poi torna dolcemente dietro l'auto. */
  endLookDrag(): void {
    this.lookDragging = false;
    this.lookHold = CAMERA_LOOK.RETURN_DELAY;
  }

  private resetLook(): void {
    this.lookYaw = 0;
    this.lookPitch = 0;
    this.lookHold = 0;
    this.lookDragging = false;
  }

  addShake(amount: number): void {
    this.shake = Math.max(this.shake, Math.min(0.6, amount));
  }

  canTrigger(): boolean {
    return !this.cinemaActive && this.cooldown <= 0;
  }

  /**
   * Attiva il rallentatore e sceglie la regia. Restituisce false se un altro
   * incidente è già in scena o se il tempo di recupero non è terminato.
   */
  trigger(ctx: CrashTrigger): boolean {
    if (!this.canTrigger()) return false;
    this.cinemaActive = true;
    this.cinemaElapsed = 0;
    this.resetLook();

    const candidates: ShotType[] =
      ctx.severity >= 5.2
        ? ["crane", "orbit", "close", "low"]
        : ctx.zone === "left" || ctx.zone === "right"
          ? ["close", "orbit", "crane"]
          : ctx.zone === "front"
            ? ["orbit", "crane", "low", "close"]
            : ["close", "orbit", "low", "crane"];
    const pool = candidates.filter((c) => c !== this.lastShot);
    const type = this.debugNextShot ?? pool[Math.floor(this.rng() * pool.length)] ?? candidates[0];
    this.debugNextShot = null;
    this.lastShot = type;

    const forward = new THREE.Vector3(ctx.forward.x, 0, ctx.forward.z);
    if (forward.lengthSq() < 1e-4) forward.set(0, 0, 1);
    forward.normalize();
    const right = new THREE.Vector3().crossVectors(forward, UP).normalize();
    // In questo progetto la destra dell'auto è +X quando forward = +Z.
    right.copy(ctx.right);
    right.y = 0;
    if (right.lengthSq() < 1e-4) right.crossVectors(UP, forward);
    right.normalize();

    // Direzione verso il centro della pista (utile per telecamere a bordo pista)
    const near = this.track.nearest(ctx.point, undefined);
    const center = near.sample.pos;
    const inward = new THREE.Vector3(center.x - ctx.point.x, 0, center.z - ctx.point.z);
    if (inward.lengthSq() < 0.5) inward.copy(right).multiplyScalar(-1);
    inward.normalize();

    const base = SHOTS[type];
    // La macchina da presa sta dal lato dell'impatto, così il danno resta in vista.
    const sideDot = (ctx.point.x - ctx.carPos.x) * right.x + (ctx.point.z - ctx.carPos.z) * right.z;
    const impactSide = Math.abs(sideDot) > 0.3 ? (sideDot > 0 ? 1 : -1) : this.rng() < 0.5 ? -1 : 1;
    this.shot = {
      type,
      label: base.label,
      code: base.code,
      center: ctx.point.clone(),
      forward,
      right,
      inward,
      side: impactSide,
      radius: clamp(4.3 + ctx.severity * 0.32, 4.2, 6.7),
      height: 1.45 + Math.min(1.25, ctx.severity * 0.18),
      seed: this.rng() * 100,
    };
    this.shotInfo = { type, label: base.label, code: base.code };
    this.cooldown = slowMoDuration(this.slowMoConfig) + CINEMA_COOLDOWN_AFTER;
    this.addShake(clamp(0.22 + ctx.severity * 0.045, 0.22, 0.52));
    return true;
  }

  /** Da chiamare quando si entra in modalità guida o si riposiziona l'auto. */
  snapToChase(ctx: CameraContext): void {
    this.cinemaActive = false;
    this.shotInfo = null;
    this.shot = null;
    this.slowMo = 0;
    this.timeScale = 1;
    this.resetLook();
    this.computeChaseTarget(ctx, this.v1, this.v2);
    this.camPos.copy(this.v1);
    this.camTarget.copy(this.v2);
    this.lastLook.copy(this.v2);
    this.camFov = this.chaseFov(ctx);
    this.initialized = true;
    this.applyCamera(this.camPos, this.camTarget, this.camFov);
  }

  /** Interrompe il rallentatore e riporta subito il tempo a 1. */
  cancelCinema(): void {
    if (!this.cinemaActive && this.timeScale === 1) return;
    this.cinemaActive = false;
    this.shotInfo = null;
    this.shot = null;
    this.slowMo = 0;
    this.timeScale = 1;
    this.cinemaElapsed = 0;
    this.initialized = false;
    this.resetLook();
  }

  /** Azzera lo stato della regia quando si ricomincia una sessione. */
  resetForSession(): void {
    this.cinemaActive = false;
    this.shotInfo = null;
    this.shot = null;
    this.slowMo = 0;
    this.timeScale = 1;
    this.cinemaElapsed = 0;
    this.cooldown = 0;
    this.shake = 0;
    this.lastShot = null;
    this.initialized = false;
    this.resetLook();
  }

  private chaseFov(ctx: CameraContext): number {
    const mode = CHASE_MODES[this.chaseIndex];
    const boost = clamp01(ctx.speedKmh / 265);
    return mode.fov + boost * 7.5;
  }

  private computeChaseTarget(ctx: CameraContext, outPos: THREE.Vector3, outLook: THREE.Vector3): void {
    const mode = CHASE_MODES[this.chaseIndex];
    const fwd = this.v3.set(ctx.carForward.x, 0, ctx.carForward.z);
    if (fwd.lengthSq() < 1e-4) fwd.set(0, 0, 1);
    fwd.normalize();
    const speedNorm = clamp01(ctx.speedKmh / 265);
    const dist = mode.distance + speedNorm * 0.55;
    outPos.copy(ctx.carPos).addScaledVector(fwd, -dist);
    outPos.y += mode.height + speedNorm * 0.16;

    // Non far mai passare la telecamera sotto la pista.
    const groundRef = ctx.carPos.y - 0.5;
    const floor = this.track.groundHeightNear(outPos, groundRef);
    outPos.y = Math.max(outPos.y, floor + 0.55);

    outLook.copy(ctx.carPos).addScaledVector(fwd, mode.ahead);
    outLook.y += 0.78;
    // Anticipo di inseguimento: compensa il ritardo dello smorzamento in velocità.
    outPos.addScaledVector(ctx.carVelocity, 0.058);
    outLook.addScaledVector(ctx.carVelocity, 0.03);
  }

  private updateLookRecenter(realDt: number): void {
    if (this.lookDragging) return;
    const step = advanceLookHold(this.lookHold, realDt);
    this.lookHold = step.hold;
    if (step.dt <= 0) return;
    this.lookYaw = recenterLookOffset(this.lookYaw, step.dt);
    this.lookPitch = recenterLookOffset(this.lookPitch, step.dt);
  }

  /**
   * Orbita libera attorno all'auto: ruota posizione e punto osservato attorno a un
   * perno sul telaio, così l'auto resta inquadrata mentre si guarda di lato o da davanti.
   */
  private applyLookOrbit(ctx: CameraContext, outPos: THREE.Vector3, outLook: THREE.Vector3): void {
    if (Math.abs(this.lookYaw) < 1e-4 && Math.abs(this.lookPitch) < 1e-4) return;
    const pivot = this.lookPivot.copy(ctx.carPos).addScaledVector(UP, 0.45);
    const relPos = this.lookRelPos.copy(outPos).sub(pivot);
    const relLook = this.lookRelLook.copy(outLook).sub(pivot);
    relPos.applyAxisAngle(UP, this.lookYaw);
    relLook.applyAxisAngle(UP, this.lookYaw);
    if (Math.abs(this.lookPitch) > 1e-4) {
      const axis = this.lookAxis.set(1, 0, 0).applyAxisAngle(UP, this.lookYaw);
      relPos.applyAxisAngle(axis, this.lookPitch);
      relLook.applyAxisAngle(axis, this.lookPitch);
    }
    outPos.copy(pivot).add(relPos);
    outLook.copy(pivot).add(relLook);
    const floor = this.track.groundHeightNear(outPos, ctx.carPos.y - 0.5);
    outPos.y = Math.max(outPos.y, floor + 0.55);
  }

  private applyCamera(pos: THREE.Vector3, look: THREE.Vector3, fov: number): void {
    this.camera.position.copy(pos);
    this.camera.lookAt(look);
    this.lastLook.copy(look);
    if (Math.abs(this.camera.fov - fov) > 0.01) {
      this.camera.fov = fov;
      this.camera.updateProjectionMatrix();
    }
  }

  update(realDt: number, ctx: CameraContext): void {
    this.time += realDt;
    if (this.cooldown > 0) this.cooldown = Math.max(0, this.cooldown - realDt);
    this.shake *= Math.exp(-realDt * 4.2);
    if (this.shake < 0.0005) this.shake = 0;

    let outPos: THREE.Vector3;
    let outLook: THREE.Vector3;
    let outFov: number;

    if (ctx.mode === "menu") {
      this.timeScale = 1;
      this.slowMo = 0;
      this.cinemaActive = false;
      this.resetLook();
      outPos = this.v1;
      outLook = this.v2;
      // Orbita completa attorno all'auto selezionata (~23 s per giro), con leggero respiro.
      const orbit = this.time * 0.27 + 0.72;
      const radius = 6.9 + Math.sin(orbit * 2) * 0.25;
      outPos
        .copy(ctx.carPos)
        .addScaledVector(ctx.carRight, Math.sin(orbit) * radius)
        .addScaledVector(ctx.carForward, Math.cos(orbit) * radius);
      outPos.y = ctx.carPos.y + 1.72 + Math.sin(orbit * 2 + 0.6) * 0.14;
      const floor = this.track.groundHeightNear(outPos, ctx.carPos.y - 0.5);
      outPos.y = Math.max(outPos.y, floor + 0.7);

      // Sposta l'auto verso destra nello schermo, lasciando spazio al menu.
      const dirToCar = this.v4.copy(ctx.carPos).sub(outPos);
      dirToCar.y = 0;
      dirToCar.normalize();
      const screenRight = this.v5.crossVectors(dirToCar, UP).normalize();
      outLook.copy(ctx.carPos).addScaledVector(screenRight, -1.7);
      outLook.y += 0.24;
      outFov = 36;
      if (!this.initialized) {
        this.camFov = outFov;
        this.camPos.copy(outPos);
        this.camTarget.copy(outLook);
        this.initialized = true;
      } else {
        this.camPos.x = damp(this.camPos.x, outPos.x, 3.5, realDt);
        this.camPos.y = damp(this.camPos.y, outPos.y, 3.5, realDt);
        this.camPos.z = damp(this.camPos.z, outPos.z, 3.5, realDt);
        this.camTarget.x = damp(this.camTarget.x, outLook.x, 4, realDt);
        this.camTarget.y = damp(this.camTarget.y, outLook.y, 4, realDt);
        this.camTarget.z = damp(this.camTarget.z, outLook.z, 4, realDt);
        this.camFov = damp(this.camFov, outFov, 3, realDt);
      }
      this.applyShakeAndApply(this.camPos, this.camTarget, this.camFov, 0.25);
      return;
    }

    if (this.cinemaActive && this.shot) {
      this.cinemaElapsed += realDt;
      this.timeScale = slowMoTimeScale(this.cinemaElapsed, this.slowMoConfig);
      this.slowMo = slowMoIntensity(this.cinemaElapsed, this.slowMoConfig);
      outPos = this.v1;
      outLook = this.v2;
      outFov = this.computeCinemaShot(ctx, this.cinemaElapsed, outPos, outLook);
      // ammorbidisce leggermente il movimento della macchina da presa
      const blend = 1 - Math.exp(-realDt * 12);
      this.camPos.lerp(outPos, blend);
      this.camTarget.lerp(outLook, 1 - Math.exp(-realDt * 14));
      this.camFov = damp(this.camFov, outFov, 4.5, realDt);

      if (this.cinemaElapsed >= slowMoDuration(this.slowMoConfig)) {
        this.cinemaActive = false;
        this.slowMo = 0;
        this.timeScale = 1;
        this.shotInfo = null;
        this.shot = null;
        // ripresa morbida dall'inseguimento: si riparte dalla posa attuale
        this.camPos.copy(this.camera.position);
        this.camTarget.copy(this.lastLook);
        this.initialized = true;
      }
      this.applyShakeAndApply(this.camPos, this.camTarget, this.camFov, 1);
      // aggiorna il riferimento per l'uscita
      this.lastLook.copy(this.camTarget);
      return;
    }

    // ── Inseguimento ──
    this.timeScale = 1;
    this.slowMo = 0;
    outPos = this.v1;
    outLook = this.v2;
    this.updateLookRecenter(realDt);
    this.computeChaseTarget(ctx, outPos, outLook);
    this.applyLookOrbit(ctx, outPos, outLook);
    outFov = this.chaseFov(ctx);
    if (!this.initialized) {
      this.camPos.copy(outPos);
      this.camTarget.copy(outLook);
      this.camFov = outFov;
      this.initialized = true;
    } else {
      this.camPos.x = damp(this.camPos.x, outPos.x, 12, realDt);
      this.camPos.y = damp(this.camPos.y, outPos.y, 12, realDt);
      this.camPos.z = damp(this.camPos.z, outPos.z, 12, realDt);
      this.camTarget.x = damp(this.camTarget.x, outLook.x, 13, realDt);
      this.camTarget.y = damp(this.camTarget.y, outLook.y, 13, realDt);
      this.camTarget.z = damp(this.camTarget.z, outLook.z, 13, realDt);
      this.camFov = damp(this.camFov, outFov, 3.2, realDt);
    }
    this.applyShakeAndApply(this.camPos, this.camTarget, this.camFov, 0.38);
  }

  private computeCinemaShot(ctx: CameraContext, elapsed: number, outPos: THREE.Vector3, outLook: THREE.Vector3): number {
    const shot = this.shot!;
    const total = slowMoDuration(this.slowMoConfig);
    const t = clamp01(elapsed / total);
    const holdN = clamp01((elapsed - this.slowMoConfig.intro) / (this.slowMoConfig.hold + this.slowMoConfig.outro));
    const e = easeInOutCubic(holdN);
    const groundRef = ctx.carPos.y - 0.5;
    const center = shot.center;

    if (shot.type === "orbit") {
      const ang = (holdN - 0.5) * 0.95 * shot.side + Math.sin(holdN * Math.PI) * 0.08;
      const base = this.v3
        .copy(shot.right)
        .multiplyScalar(shot.side * shot.radius)
        .addScaledVector(shot.inward, 1.5)
        .addScaledVector(UP, shot.height);
      base.applyAxisAngle(UP, ang);
      outPos.copy(center).add(base);
      outPos.y += 0.15 * Math.sin(holdN * Math.PI);
      outLook.copy(center).lerp(this.v4.copy(ctx.carPos).addScaledVector(UP, 0.25), 0.25 + 0.2 * e);
    } else if (shot.type === "low") {
      // Camera bassa sul lato interno della pista: l'auto sfreccia di lato,
      // senza venire addosso all'obiettivo.
      outPos
        .copy(center)
        .addScaledVector(shot.forward, 3.5 + holdN * 0.8)
        .addScaledVector(shot.inward, 7.15);
      outPos.y = center.y + 0.72 + 0.12 * Math.sin(holdN * Math.PI);
      outLook
        .copy(center)
        .lerp(this.v4.copy(ctx.carPos).addScaledVector(UP, 0.32), 0.28 + 0.5 * e);
      // inquadra l'auto leggermente più in alto, lasciando respiro alla didascalia
      outLook.y += 0.1;
    } else if (shot.type === "crane") {
      const back = lerp(8.6, 5.2, e);
      const side = lerp(3.5, 1.9, e) * shot.side;
      const height = lerp(5.1, 2.35, e);
      outPos
        .copy(ctx.carPos)
        .addScaledVector(shot.forward, -back)
        .addScaledVector(shot.right, side)
        .addScaledVector(UP, height);
      outLook
        .copy(center)
        .lerp(this.v4.copy(ctx.carPos).addScaledVector(UP, 0.2), 0.25 + 0.35 * e);
    } else {
      // close
      const side = shot.side * lerp(2.7, 2.1, e);
      const back = lerp(4.8, 4.0, e);
      const height = lerp(1.7, 1.32, e);
      outPos
        .copy(ctx.carPos)
        .addScaledVector(shot.forward, -back)
        .addScaledVector(shot.right, side)
        .addScaledVector(UP, height);
      outLook
        .copy(center)
        .lerp(this.v4.copy(ctx.carPos).addScaledVector(shot.forward, 0.25).addScaledVector(UP, 0.18), 0.28 + 0.22 * e);
    }

    // La telecamera non scende mai sotto il piano stradale
    const floor = this.track.groundHeightNear(outPos, groundRef);
    outPos.y = Math.max(outPos.y, floor + 0.55);

    let fov: number;
    switch (shot.type) {
      case "orbit":
        fov = 42 - 3 * e;
        break;
      case "low":
        fov = 46 - 6 * e;
        break;
      case "crane":
        fov = 37 + 3 * e;
        break;
      default:
        fov = 47 - 4 * e;
    }
    void t;
    return fov;
  }

  private applyShakeAndApply(pos: THREE.Vector3, look: THREE.Vector3, fov: number, amp: number): void {
    if (this.shake <= 0) {
      this.applyCamera(pos, look, fov);
      return;
    }
    const t = this.time;
    const s = this.shake * amp;
    this.shakeOffset.set(
      (Math.sin(t * 61.3) * 0.55 + Math.sin(t * 113.7 + 1.3) * 0.3) * s * 0.5,
      (Math.sin(t * 77.1 + 0.6) * 0.5 + Math.sin(t * 141.3) * 0.25) * s * 0.45,
      (Math.sin(t * 53.7 + 2.1) * 0.5 + Math.sin(t * 97.9) * 0.25) * s * 0.5,
    );
    this.v5.copy(pos).add(this.shakeOffset);
    this.targetLook.copy(look);
    this.targetLook.x += Math.sin(t * 83.3) * s * 0.16;
    this.targetLook.y += Math.sin(t * 67.9 + 0.8) * s * 0.14;
    this.applyCamera(this.v5, this.targetLook, fov);
  }

  /** Intensità del rallentatore per shader/UI. */
  get slowMoIntensity(): number {
    return this.slowMo;
  }
}
