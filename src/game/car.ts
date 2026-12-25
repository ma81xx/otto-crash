import * as THREE from "three";
import RAPIER from "@dimforge/rapier3d-compat";
import { applyDent } from "./deformation";
import { pickShardsByProximity } from "./fracture";
import {
  createCarVisual,
  type CarVisual,
  type DeformablePanel,
  type GlassPane,
  type PanelZone,
  type SimplePart,
} from "./car-model";
import { DebrisSystem } from "./debris";
import { Effects } from "./effects";
import { GameAudio } from "./audio";
import { COLLISION, interactionGroups, type TrackFrame } from "./track";
import { clamp, clamp01, damp, lerp, mulberry32, smoothstep } from "./math";
import { headlightEmissive, wheelSprayInterval, wheelSprayStrength } from "./weather";
import { CAR_MODELS, type CarModelId } from "./car-models";
import { distributeBraking, wheelFrictionSlip } from "./brake-balance";

export interface CarInput {
  throttle: number;
  brake: number;
  steer: number;
  handbrake: boolean;
}

export const EMPTY_INPUT: CarInput = { throttle: 0, brake: 0, steer: 0, handbrake: false };

/** Sotto questa integrità (0% arrotondato in HUD) l'auto è distrutta e non può più muoversi. */
export const INTEGRITY_WRECKED = 0.005;

/** Quanto la carrozzeria danneggiata penalizza motore e velocità (1 = integra, 0.55 = distrutta). */
export function integrityPerformanceFactor(integrity: number): number {
  return lerp(0.55, 1, clamp01(integrity));
}

/** Velocità massima teorica (m/s) in base all'integrità: 259 km/h da integra, 166 km/h a zero. */
export function integrityTopSpeed(integrity: number): number {
  return lerp(46, 72, clamp01(integrity));
}

export interface CarOptions {
  id?: string;
  paintColor?: number;
  skidOffset?: number;
  /** Modello di carrozzeria procedurale; il telaio fisico è condiviso tra tutti i modelli. */
  model?: CarModelId;
}

export type ColliderZone = "front" | "mid" | "rear";

export interface DetachedInfo {
  id: string;
  label: string;
  zone: PanelZone;
}

export interface DamageReport {
  panelId: string;
  panelLabel: string;
  zone: PanelZone;
  severity: number;
  dentDepth: number;
  critical: boolean;
  detached: DetachedInfo[];
  glassShattered: string[];
  glassJustShattered: boolean;
  primaryDetached: boolean;
}

export interface CarTelemetry {
  speed: number;
  speedKmh: number;
  forwardSpeed: number;
  rpm: number;
  gear: string;
  throttle: number;
  brake: number;
  steer: number;
  handbrake: boolean;
  slip: number;
  skid: number;
  contacts: boolean[];
  wheelsOnGround: number;
  integrity: number;
  engineHealth: number;
  airborne: boolean;
}

export type PipState = "ok" | "warn" | "bad" | "lost";

interface WheelSpec {
  connection: THREE.Vector3;
  isFront: boolean;
  side: -1 | 1;
  radius: number;
  width: number;
}

const WHEEL_SPECS: WheelSpec[] = [
  { connection: new THREE.Vector3(-0.83, -0.02, 1.34), isFront: true, side: -1, radius: 0.35, width: 0.3 },
  { connection: new THREE.Vector3(-0.84, -0.03, -1.3), isFront: false, side: -1, radius: 0.35, width: 0.3 },
  { connection: new THREE.Vector3(0.83, -0.02, 1.34), isFront: true, side: 1, radius: 0.35, width: 0.3 },
  { connection: new THREE.Vector3(0.84, -0.03, -1.3), isFront: false, side: 1, radius: 0.35, width: 0.3 },
];

const SUSPENSION_REST = 0.2;
const SUSPENSION_TRAVEL = 0.24;
const SPAWN_HEIGHT = 0.6;
const WORLD_UP = new THREE.Vector3(0, 1, 0);
const RAY_GROUPS = interactionGroups(COLLISION.WORLD, COLLISION.WORLD);
const GEAR_LIMITS_KMH = [42, 74, 112, 155, 205, 262];

function distancePointToBox(point: THREE.Vector3, box: THREE.Box3): number {
  const dx = Math.max(box.min.x - point.x, 0, point.x - box.max.x);
  const dy = Math.max(box.min.y - point.y, 0, point.y - box.max.y);
  const dz = Math.max(box.min.z - point.z, 0, point.z - box.max.z);
  return Math.hypot(dx, dy, dz);
}

/**
 * Auto sportiva: rigid body Rapier con veicolo a ray-cast, carrozzeria
 * deformabile a pannelli e parti staccabili.
 */
export class Car {
  readonly visual: CarVisual;
  readonly group: THREE.Group;
  readonly body: RAPIER.RigidBody;
  readonly vehicle: RAPIER.DynamicRayCastVehicleController;
  readonly colliders: RAPIER.Collider[] = [];
  readonly colliderZones = new Map<number, ColliderZone>();
  readonly mass = 1100;
  readonly id: string;
  readonly model: CarModelId;
  private readonly skidOffset: number;
  private readonly sourcePrefix: string;

  telemetry: CarTelemetry = {
    speed: 0,
    speedKmh: 0,
    forwardSpeed: 0,
    rpm: 900,
    gear: "N",
    throttle: 0,
    brake: 0,
    steer: 0,
    handbrake: false,
    slip: 0,
    skid: 0,
    contacts: [true, true, true, true],
    wheelsOnGround: 4,
    integrity: 1,
    engineHealth: 1,
    airborne: false,
  };

  private steerActual = 0;
  private rpmSmooth = 900;
  private engineDamage = 0;
  private impactCounter = 0;
  private skidTimers = [0, 0, 0, 0];
  private skidActivity = [0, 0, 0, 0];
  private sprayTimers = [0, 0, 0, 0];
  private rainActive = false;
  private dirtActive = false;
  private engineSmokeTimer = 0;
  private rng = mulberry32(8123);
  private flippedTime = 0;

  private tmpRight = new THREE.Vector3();
  private tmpUp = new THREE.Vector3();
  private tmpV1 = new THREE.Vector3();
  private tmpV2 = new THREE.Vector3();
  private tmpQ = new THREE.Quaternion();
  private tmpRoadRight = new THREE.Vector3();
  private tmpRoadUp = new THREE.Vector3();
  private tmpRoadMat = new THREE.Matrix4();

  // Istantanee della posa fisica prima/dopo l'ultimo passo, interpolate sul render
  // per evitare scatti tra frame quando i passi a 120 Hz non cadono a ogni frame.
  private readonly prevRenderPos = new THREE.Vector3();
  private readonly currRenderPos = new THREE.Vector3();
  private readonly prevRenderQuat = new THREE.Quaternion();
  private readonly currRenderQuat = new THREE.Quaternion();
  private readonly prevGroundPos = new THREE.Vector3();
  private readonly currGroundPos = new THREE.Vector3();
  private readonly prevGroundQuat = new THREE.Quaternion();
  private readonly currGroundQuat = new THREE.Quaternion();
  private readonly renderPos = new THREE.Vector3();
  private readonly renderQuat = new THREE.Quaternion();
  private readonly renderGroundPos = new THREE.Vector3();
  private readonly renderGroundQuat = new THREE.Quaternion();

  constructor(
    private readonly scene: THREE.Scene,
    private readonly world: RAPIER.World,
    private readonly debris: DebrisSystem,
    private readonly effects: Effects,
    private readonly audio: GameAudio,
    spawnFrame: TrackFrame,
    options: CarOptions = {},
  ) {
    this.id = options.id ?? "player";
    this.model = options.model ?? "originale";
    this.skidOffset = options.skidOffset ?? 0;
    this.sourcePrefix = `${this.id}:`;
    this.visual = createCarVisual(options.paintColor ?? CAR_MODELS[this.model].paint, this.model);
    this.group = this.visual.group;
    this.scene.add(this.group);
    // La proiezione dei fari vive nello spazio mondo, appoggiata all'asfalto:
    // beccheggio e rollio dell'auto (per esempio in frenata) non la spostano.
    this.group.remove(this.visual.headlightBeams);
    this.scene.add(this.visual.headlightBeams);

    const pos = spawnFrame.pos.clone().addScaledVector(spawnFrame.up, SPAWN_HEIGHT);
    const q = spawnFrame.quaternion;
    this.body = this.world.createRigidBody(
      RAPIER.RigidBodyDesc.dynamic()
        .setTranslation(pos.x, pos.y, pos.z)
        .setRotation({ x: q.x, y: q.y, z: q.z, w: q.w })
        .setLinearDamping(0.03)
        .setAngularDamping(0.5)
        .setCanSleep(false)
        .setCcdEnabled(true)
        .setAdditionalSolverIterations(4),
    );

    const groups = interactionGroups(
      COLLISION.CAR,
      COLLISION.WORLD | COLLISION.CAR | COLLISION.DEBRIS | COLLISION.GLASS,
    );
    const makeCollider = (half: [number, number, number], center: [number, number, number], mass: number, zone: ColliderZone) => {
      const col = this.world.createCollider(
        RAPIER.ColliderDesc.cuboid(half[0], half[1], half[2])
          .setTranslation(center[0], center[1], center[2])
          .setMass(mass)
          .setFriction(0.34)
          .setRestitution(0.04)
          .setCollisionGroups(groups)
          .setActiveEvents(RAPIER.ActiveEvents.CONTACT_FORCE_EVENTS)
          .setContactForceEventThreshold(15000),
        this.body,
      );
      this.colliders.push(col);
      this.colliderZones.set(col.handle, zone);
      return col;
    };
    // Il fondo dei collider sta ~18 cm sopra l'asfalto a riposo: evita che in appoggio
    // (dosso, staccata decisa o pista in pendenza) il telaio "aragni" sull'asfalto e
    // generi contatti fantasma che fanno sbandare l'auto.
    makeCollider([0.88, 0.25, 0.62], [0, -0.02, 1.45], 340, "front");
    makeCollider([0.93, 0.32, 1.02], [0, -0.02, 0], 440, "mid");
    makeCollider([0.88, 0.25, 0.62], [0, -0.02, -1.5], 320, "rear");

    this.vehicle = this.world.createVehicleController(this.body);
    this.vehicle.indexUpAxis = 1;
    this.vehicle.setIndexForwardAxis = 2;

    for (const spec of WHEEL_SPECS) {
      this.vehicle.addWheel(
        { x: spec.connection.x, y: spec.connection.y, z: spec.connection.z },
        { x: 0, y: -1, z: 0 },
        { x: -1, y: 0, z: 0 },
        SUSPENSION_REST,
        spec.radius,
      );
      const i = this.vehicle.numWheels() - 1;
      this.vehicle.setWheelSuspensionStiffness(i, 42);
      this.vehicle.setWheelSuspensionCompression(i, 0.55);
      this.vehicle.setWheelSuspensionRelaxation(i, 0.85);
      this.vehicle.setWheelMaxSuspensionForce(i, 60000);
      this.vehicle.setWheelMaxSuspensionTravel(i, SUSPENSION_TRAVEL);
      this.vehicle.setWheelFrictionSlip(i, spec.isFront ? 2.65 : 2.55);
      this.vehicle.setWheelSideFrictionStiffness(i, 1.0);
    }

    this.syncVisualFromBody();
    this.updateWheelVisuals(0, EMPTY_INPUT);
    this.updateTelemetry(0, EMPTY_INPUT);
    this.snapRenderHistory();
  }

  // ───────────────────────────── Meteo ─────────────────────────────

  /** Accende fari e pozze di luce: 0 = spenti, 1 = notte piena (pioggia ~0.22). */
  setHeadlights(level: number): void {
    const l = clamp01(level);
    const on = l > 0.01;
    this.visual.headlightBeams.visible = on;
    this.visual.headlightBeamMaterial.opacity = l * 0.6;
    this.visual.lightWhite.emissiveIntensity = headlightEmissive(l);
  }

  /**
   * In qualità Alta il composer HDR con bloom enfatizza il sole riflesso sulle
   * scocche: vernice e clearcoat restano lucidi ma con una risposta più morbida.
   */
  setReflectionQuality(high: boolean): void {
    const envIntensity = high ? 0.78 : 1.1;
    const coatRoughness = high ? 0.095 : 0.055;
    for (const mat of [this.visual.paint, this.visual.paintPlain]) {
      if (
        Math.abs(mat.envMapIntensity - envIntensity) < 1e-4 &&
        Math.abs(mat.clearcoatRoughness - coatRoughness) < 1e-4
      ) {
        continue;
      }
      mat.envMapIntensity = envIntensity;
      mat.clearcoatRoughness = coatRoughness;
    }
  }

  /** Con pioggia le ruote a contatto sollevano spruzzi proporzionati a velocità e derapata. */
  setRain(active: boolean): void {
    this.rainActive = active;
    if (!active) {
      for (let i = 0; i < 4; i++) this.sprayTimers[i] = 0;
    }
  }

  /** Sullo sterrato le ruote sollevano polvere anche con il tempo asciutto. */
  setDirt(active: boolean): void {
    this.dirtActive = active;
    if (!active) {
      for (let i = 0; i < 4; i++) this.sprayTimers[i] = 0;
    }
  }

  // ───────────────────────────── Fisica ─────────────────────────────

  preStep(dt: number, input: CarInput): void {
    this.capturePrevRenderState();
    const forward = this.forwardVector();
    const lin = this.body.linvel();
    const forwardSpeed = lin.x * forward.x + lin.y * forward.y + lin.z * forward.z;
    const absSpeed = Math.hypot(lin.x, lin.z);
    const engineHealth = clamp01(1 - this.engineDamage);
    const integrity = clamp01(this.telemetry.integrity);
    // Carrozzeria danneggiata = meno potenza e velocità massima più bassa.
    const engineFactor = lerp(0.52, 1, engineHealth) * integrityPerformanceFactor(integrity);
    const topSpeed = integrityTopSpeed(integrity);
    const wrecked = this.isWrecked;

    // Sterzo progressivo, meno sensibile all'aumentare della velocità.
    // L'auto guarda verso +Z: in Rapier un angolo positivo gira a sinistra, quindi
    // invertiamo il segno per far corrispondere input.steer > 0 alla destra.
    const maxSteer = lerp(0.54, 0.078, smoothstep(0, 46, Math.abs(forwardSpeed)));
    const steerTarget = wrecked ? 0 : -clamp(input.steer, -1, 1) * maxSteer;
    // Insieme al filtro dell'input, ~50% di sterzata in 100 ms senza scatti.
    const steerRate = Math.abs(input.steer) < 0.02 ? 20 : 18;
    this.steerActual = damp(this.steerActual, steerTarget, steerRate, dt);

    const handbrake = wrecked ? false : input.handbrake;
    const braking = input.brake > 0.02 && forwardSpeed > 0.8;
    const reversing = input.brake > 0.02 && forwardSpeed <= 0.8 && input.throttle < 0.05;
    // In frenata alta e sterzata la forza cala e si sposta sull'anteriore.
    // Freno a mano e auto distrutta restano sui valori storici.
    const brakeDistribution =
      braking && !handbrake && !wrecked
        ? distributeBraking(input.brake, input.steer, forwardSpeed)
        : null;

    // Motore: trazione integrale a prevalenza posteriore, limitatore di velocità.
    // Un'auto con integrità a zero non riceve più coppia e resta frenata.
    let engineForce = 0;
    let reverseForce = 0;
    let brakeForce = wrecked ? 260 : 0;

    if (!wrecked) {
      if (input.throttle > 0.02 && !braking) {
        const limiter = 1 - smoothstep(topSpeed - 22, topSpeed, Math.max(0, forwardSpeed));
        engineForce = input.throttle * limiter * engineFactor;
      }
      if (input.brake > 0.02) {
        if (reversing) {
          const revLimiter = 1 - smoothstep(5.5, 9.5, Math.max(0, -forwardSpeed));
          reverseForce = input.brake * revLimiter * engineFactor;
        } else if (braking) {
          brakeForce = input.brake * 105;
        }
      }
      if (input.throttle > 0.02 && input.brake > 0.02) {
        // freno e acceleratore insieme: vince il freno
        engineForce *= 0.15;
      }
    }

    for (let i = 0; i < WHEEL_SPECS.length; i++) {
      const spec = WHEEL_SPECS[i];
      let force = 0;
      if (spec.isFront) {
        force = engineForce * 1000 - reverseForce * 300;
      } else {
        force = engineForce * 4350 - reverseForce * 2500;
      }
      this.vehicle.setWheelEngineForce(i, force);

      let brake = brakeForce;
      if (brakeDistribution) {
        brake = spec.isFront ? brakeDistribution.front : brakeDistribution.rear;
      }
      if (handbrake && !spec.isFront) brake += 185;
      if (handbrake && spec.isFront) brake += 18;
      this.vehicle.setWheelBrake(i, brake);
      this.vehicle.setWheelSteering(i, spec.isFront ? this.steerActual : 0);

      // Bloccando le ruote posteriori si perde aderenza laterale: derapata.
      // In frenata normale il posteriore guadagna invece tenuta per restare stabile.
      this.vehicle.setWheelFrictionSlip(
        i,
        wheelFrictionSlip(spec.isFront, braking && !handbrake && !wrecked, handbrake),
      );
    }

    // Forze aerodinamiche (reset obbligatorio: addForce persiste tra i passi)
    this.body.resetForces(true);
    const speed = Math.hypot(lin.x, lin.z);
    if (speed > 0.2) {
      const drag = 0.44 * speed;
      this.body.addForce({ x: -lin.x * drag, y: 0, z: -lin.z * drag }, true);
    }
    if (absSpeed > 4) {
      const up = this.tmpUp.set(0, 1, 0).applyQuaternion(this.body.rotation() as unknown as THREE.Quaternion);
      const downforce = Math.min(1750, absSpeed * absSpeed * 0.36);
      this.body.addForce({ x: -up.x * downforce, y: -up.y * downforce, z: -up.z * downforce }, true);
    }

    this.vehicle.updateVehicle(dt, RAPIER.QueryFilterFlags.EXCLUDE_SENSORS, RAY_GROUPS);
  }

  /** Da chiamare dopo world.step(): sincronizza la grafica e aggiorna la telemetria. */
  postStep(dt: number, input: CarInput): void {
    this.syncVisualFromBody();
    this.captureCurrRenderState();
    // I sincronismi a dt zero (reset, cambio auto) non devono interpolare da una posa vecchia.
    if (dt <= 0) this.snapRenderHistory();
    this.updateWheelVisuals(dt, input);
    this.updateTelemetry(dt, input);
    this.updateContinuousEffects(dt, input);
  }

  private syncVisualFromBody(): void {
    const t = this.body.translation();
    const r = this.body.rotation();
    this.group.position.set(t.x, t.y, t.z);
    this.group.quaternion.set(r.x, r.y, r.z, r.w);
    this.syncHeadlightProjection();
  }

  private capturePrevRenderState(): void {
    this.prevRenderPos.copy(this.currRenderPos);
    this.prevRenderQuat.copy(this.currRenderQuat);
    this.prevGroundPos.copy(this.currGroundPos);
    this.prevGroundQuat.copy(this.currGroundQuat);
  }

  private captureCurrRenderState(): void {
    this.currRenderPos.copy(this.group.position);
    this.currRenderQuat.copy(this.group.quaternion);
    const beam = this.visual.headlightBeams;
    this.currGroundPos.copy(beam.position);
    this.currGroundQuat.copy(beam.quaternion);
  }

  private snapRenderHistory(): void {
    this.captureCurrRenderState();
    this.capturePrevRenderState();
    this.applyRenderPose(0);
  }

  /** Riallinea subito grafica e storico di interpolazione dopo un teletrasporto. */
  syncRenderHistory(): void {
    this.syncVisualFromBody();
    this.snapRenderHistory();
  }

  /** Riporta il gruppo alla posa fisica prima dei passi: i contatti leggono il gruppo. */
  restorePhysicsPose(): void {
    const t = this.body.translation();
    const r = this.body.rotation();
    this.group.position.set(t.x, t.y, t.z);
    this.group.quaternion.set(r.x, r.y, r.z, r.w);
  }

  /** Posa grafica interpolata tra l'ultimo e il penultimo passo fisico. */
  applyRenderPose(alpha: number): void {
    const a = clamp01(alpha);
    this.renderPos.lerpVectors(this.prevRenderPos, this.currRenderPos, a);
    this.renderQuat.slerpQuaternions(this.prevRenderQuat, this.currRenderQuat, a);
    this.group.position.copy(this.renderPos);
    this.group.quaternion.copy(this.renderQuat);
    this.renderGroundPos.lerpVectors(this.prevGroundPos, this.currGroundPos, a);
    this.renderGroundQuat.slerpQuaternions(this.prevGroundQuat, this.currGroundQuat, a);
    const beam = this.visual.headlightBeams;
    beam.position.copy(this.renderGroundPos);
    beam.quaternion.copy(this.renderGroundQuat);
  }

  getRenderPosition(out: THREE.Vector3): THREE.Vector3 {
    return out.copy(this.renderPos);
  }

  getRenderForwardVector(out: THREE.Vector3): THREE.Vector3 {
    return out.set(0, 0, 1).applyQuaternion(this.renderQuat).normalize();
  }

  getRenderRightVector(out: THREE.Vector3): THREE.Vector3 {
    return out.set(1, 0, 0).applyQuaternion(this.renderQuat).normalize();
  }

  getRenderGroundPose(outPosition: THREE.Vector3, outQuaternion: THREE.Quaternion): void {
    outPosition.copy(this.renderGroundPos);
    outQuaternion.copy(this.renderGroundQuat);
  }

  /**
   * Posa dell'auto appoggiata alla pista (quota e pendenza), senza beccheggio e
   * rollio della carrozzeria. Riusata da fari e ombre di contatto.
   */
  groundPose(outPosition: THREE.Vector3, outQuaternion: THREE.Quaternion): void {
    const t = this.body.translation();
    const forward = this.forwardVector(this.tmpV1);
    let groundY = t.y - 0.46;
    let count = 0;
    let sumY = 0;
    let fx = 0;
    let fy = 0;
    let fz = 0;
    let fc = 0;
    let rx = 0;
    let ry = 0;
    let rz = 0;
    let rc = 0;
    for (let i = 0; i < WHEEL_SPECS.length; i++) {
      if (!this.vehicle.wheelIsInContact(i)) continue;
      const cp = this.vehicle.wheelContactPoint(i);
      if (!cp) continue;
      count++;
      sumY += cp.y;
      if (WHEEL_SPECS[i].isFront) {
        fx += cp.x;
        fy += cp.y;
        fz += cp.z;
        fc++;
      } else {
        rx += cp.x;
        ry += cp.y;
        rz += cp.z;
        rc++;
      }
    }
    if (count > 0) groundY = sumY / count + 0.06;
    if (fc > 0 && rc > 0) {
      const slopeForward = this.tmpV2.set(fx / fc - rx / rc, fy / fc - ry / rc, fz / fc - rz / rc);
      if (slopeForward.lengthSq() > 0.25) forward.copy(slopeForward).normalize();
    }
    const right = this.tmpRoadRight.crossVectors(WORLD_UP, forward);
    if (right.lengthSq() < 1e-4) right.set(1, 0, 0);
    else right.normalize();
    const up = this.tmpRoadUp.crossVectors(forward, right).normalize();
    // Prima la rotazione: outPosition può essere lo stesso vettore temporaneo di
    // forward (come in syncHeadlightProjection) e non deve sovrascriverlo.
    outQuaternion.setFromRotationMatrix(this.tmpRoadMat.makeBasis(right, up, forward));
    outPosition.set(t.x, groundY, t.z);
  }

  /**
   * Proiezione fari appoggiata all'asfalto: segue quota e pendenza della pista,
   * ma non beccheggio e rollio della carrozzeria (frenate e sospensioni).
   */
  private syncHeadlightProjection(): void {
    this.groundPose(this.tmpV1, this.tmpQ);
    const mesh = this.visual.headlightBeams;
    mesh.position.copy(this.tmpV1);
    mesh.quaternion.copy(this.tmpQ);
  }

  private updateWheelVisuals(dt: number, input: CarInput): void {
    const forward = this.forwardVector();
    this.tmpRight.set(1, 0, 0).applyQuaternion(this.group.quaternion);
    const lin = this.body.linvel();
    const forwardSpeed = lin.x * forward.x + lin.y * forward.y + lin.z * forward.z;
    const lateralSpeed = Math.abs(lin.x * this.tmpRight.x + lin.z * this.tmpRight.z);
    const maxGroundY = this.group.position.y - 0.28;

    for (let i = 0; i < WHEEL_SPECS.length; i++) {
      const spec = WHEEL_SPECS[i];
      const wheel = this.visual.wheels[i];
      const susp = this.vehicle.wheelSuspensionLength(i) ?? SUSPENSION_REST;
      const clampedSusp = clamp(susp, 0.03, SUSPENSION_REST + SUSPENSION_TRAVEL);
      wheel.root.position.set(spec.connection.x + wheel.outset, spec.connection.y - clampedSusp, spec.connection.z);
      wheel.root.rotation.y = spec.isFront ? this.steerActual : 0;

      const lockedRear = input.handbrake && !spec.isFront;
      const brakingHard = input.brake > 0.6 && forwardSpeed > 3;
      const spinFactor = lockedRear ? 0.08 : brakingHard ? 0.55 : 1;
      wheel.spin.rotation.x += (forwardSpeed / spec.radius) * spinFactor * dt;

      const inContact = this.vehicle.wheelIsInContact(i);
      const cp = inContact ? this.vehicle.wheelContactPoint(i) : null;
      const contact: THREE.Vector3 | null = cp ? this.tmpV1.set(cp.x, cp.y, cp.z) : null;
      if (contact && contact.y > maxGroundY) contact.y = maxGroundY;

      const burnout = input.throttle > 0.8 && forwardSpeed < 8 && !spec.isFront;
      const drifting = lateralSpeed > 3.4 && Math.abs(forwardSpeed) > 4;
      const hardBrakeSkid = input.brake > 0.82 && Math.abs(forwardSpeed) > 11;
      const active = inContact && (drifting || (lockedRear && Math.abs(forwardSpeed) > 4) || hardBrakeSkid || burnout);
      let intensity = 0;
      if (active) {
        intensity = clamp01(
          (drifting ? (lateralSpeed - 2.6) / 7 : 0) +
            (lockedRear && Math.abs(forwardSpeed) > 4 ? 0.55 : 0) +
            (hardBrakeSkid ? 0.35 : 0) +
            (burnout ? 0.45 : 0),
        );
      }
      this.skidActivity[i] = damp(this.skidActivity[i], intensity, 10, dt);
      this.effects.updateSkid(this.skidOffset + i, active && intensity > 0.08, contact, this.tmpRight, spec.width * 0.48);

      if (active && intensity > 0.25 && contact) {
        this.skidTimers[i] += dt;
        const interval = lerp(0.065, 0.028, intensity);
        if (this.skidTimers[i] >= interval) {
          this.skidTimers[i] = 0;
          this.effects.emitSmoke(contact, 1, {
            velocity: this.tmpV2.set(lin.x, lin.y, lin.z),
            spread: 0.28,
            rise: 0.55,
            size: 0.3 + intensity * 0.12,
            alpha: 0.15 + intensity * 0.12,
            life: 1.25,
          });
        }
      } else {
        this.skidTimers[i] = 0;
      }

      if (this.rainActive || this.dirtActive) {
        const speed = Math.abs(forwardSpeed);
        const interval = inContact && contact ? wheelSprayInterval(speed, intensity) : null;
        if (interval !== null && contact) {
          this.sprayTimers[i] += dt;
          if (this.sprayTimers[i] >= interval) {
            this.sprayTimers[i] = 0;
            const strength = wheelSprayStrength(speed, intensity);
            if (this.dirtActive) {
              this.effects.emitDust(contact, this.tmpV2.set(lin.x, lin.y, lin.z), strength);
            } else {
              this.effects.emitSpray(contact, this.tmpV2.set(lin.x, lin.y, lin.z), strength);
            }
          }
        } else {
          this.sprayTimers[i] = 0;
        }
      }
    }
  }

  private updateTelemetry(dt: number, input: CarInput): void {
    const forward = this.forwardVector();
    const lin = this.body.linvel();
    const fwd = lin.x * forward.x + lin.y * forward.y + lin.z * forward.z;
    const horizontalSpeed = Math.hypot(lin.x, lin.z);
    this.tmpRight.set(1, 0, 0).applyQuaternion(this.group.quaternion);
    const lateral = Math.abs(lin.x * this.tmpRight.x + lin.z * this.tmpRight.z);
    const speedKmh = horizontalSpeed * 3.6;

    const skid = clamp01(Math.max(...this.skidActivity));
    let slip = clamp01((lateral - 1.4) / 7 + skid * 0.55);
    let gear = "N";
    let targetRpm = 900;
    if (fwd < -0.8) {
      gear = "R";
      targetRpm = 950 + Math.min(1, -fwd / 12) * 4200;
      slip = Math.max(slip, input.handbrake && Math.abs(fwd) > 3 ? 0.6 : 0);
    } else if (speedKmh > 3) {
      let g = 0;
      while (g < GEAR_LIMITS_KMH.length - 1 && speedKmh > GEAR_LIMITS_KMH[g]) g++;
      gear = String(g + 1);
      const low = g === 0 ? 0 : GEAR_LIMITS_KMH[g - 1];
      const high = GEAR_LIMITS_KMH[g];
      const ratio = clamp01((speedKmh - low) / Math.max(1, high - low));
      targetRpm = lerp(1450, 7800, Math.pow(ratio, 0.85));
    } else {
      gear = "N";
      targetRpm = 900 + input.throttle * (input.throttle > 0.1 ? 1400 : 0);
    }
    if (input.handbrake) slip = Math.max(slip, currentSkidBoost(this.skidActivity));
    this.rpmSmooth = damp(this.rpmSmooth, targetRpm, 10, dt);

    const contacts: boolean[] = [];
    let wheelsOnGround = 0;
    for (let i = 0; i < 4; i++) {
      const c = this.vehicle.wheelIsInContact(i);
      contacts.push(c);
      if (c) wheelsOnGround++;
    }
    this.telemetry = {
      speed: horizontalSpeed,
      speedKmh,
      forwardSpeed: fwd,
      rpm: this.rpmSmooth,
      gear,
      throttle: clamp01(input.throttle),
      brake: clamp01(input.brake),
      steer: -this.steerActual / 0.54,
      handbrake: input.handbrake,
      slip: clamp01(slip),
      skid: skid,
      contacts,
      wheelsOnGround,
      integrity: this.computeIntegrity(),
      engineHealth: clamp01(1 - this.engineDamage),
      airborne: wheelsOnGround === 0,
    };

    // Luci di stop
    this.visual.lightRed.emissiveIntensity = input.brake > 0.08 || input.handbrake ? 2.6 : 1.15;

    // Ribaltamento
    const up = this.tmpUp.set(0, 1, 0).applyQuaternion(this.group.quaternion);
    if (up.y < 0.3) this.flippedTime += dt;
    else this.flippedTime = 0;
  }

  private updateContinuousEffects(dt: number, input: CarInput): void {
    const engineHealth = clamp01(1 - this.engineDamage);
    if (engineHealth < 0.55) {
      this.engineSmokeTimer += dt;
      const interval = lerp(0.14, 0.055, 1 - engineHealth);
      if (this.engineSmokeTimer >= interval) {
        this.engineSmokeTimer = 0;
        const p = this.group.localToWorld(this.tmpV1.set(0, 0.3, -1.35));
        this.effects.emitSmoke(p, 1, {
          spread: 0.35,
          rise: 1.25,
          size: 0.42,
          alpha: 0.27,
          dark: engineHealth < 0.3,
          life: 1.8,
        });
      }
    }
    void input;
  }

  // ───────────────────────────── API di stato ─────────────────────────────

  position(out = new THREE.Vector3()): THREE.Vector3 {
    const t = this.body.translation();
    return out.set(t.x, t.y, t.z);
  }

  velocity(out = new THREE.Vector3()): THREE.Vector3 {
    const v = this.body.linvel();
    return out.set(v.x, v.y, v.z);
  }

  forwardVector(out = new THREE.Vector3()): THREE.Vector3 {
    const r = this.body.rotation();
    return out.set(0, 0, 1).applyQuaternion(this.tmpQ.set(r.x, r.y, r.z, r.w)).normalize();
  }

  rightVector(out = new THREE.Vector3()): THREE.Vector3 {
    const r = this.body.rotation();
    return out.set(1, 0, 0).applyQuaternion(this.tmpQ.set(r.x, r.y, r.z, r.w)).normalize();
  }

  upVector(out = new THREE.Vector3()): THREE.Vector3 {
    const r = this.body.rotation();
    return out.set(0, 1, 0).applyQuaternion(this.tmpQ.set(r.x, r.y, r.z, r.w)).normalize();
  }

  isFlipped(): boolean {
    return this.flippedTime > 1.35;
  }

  isAirborne(): boolean {
    return this.telemetry.airborne;
  }

  getEngineHealth(): number {
    return clamp01(1 - this.engineDamage);
  }

  private computeIntegrity(): number {
    let total = 0;
    let count = 0;
    for (const p of this.visual.panels) {
      total += p.health;
      count += 1;
    }
    for (const g of this.visual.glassPanes) {
      total += g.shattered ? 0 : 1;
      count += 1;
    }
    for (const part of this.visual.parts) {
      total += part.detached ? 0 : 1;
      count += 1;
    }
    return clamp01(total / Math.max(1, count));
  }

  getIntegrity(): number {
    return this.computeIntegrity();
  }

  /** Auto distrutta: integrità a zero, motore spento e freni bloccati. */
  get isWrecked(): boolean {
    return this.telemetry.integrity <= INTEGRITY_WRECKED;
  }

  getDamagePips(): Record<"front" | "left" | "right" | "rear", PipState> {
    const find = (id: string) => this.visual.panels.find((p) => p.id === id)!;
    const stateFrom = (panels: DeformablePanel[], lostWhenAllDetached: boolean, glassShattered = false): PipState => {
      const attached = panels.filter((p) => !p.detached);
      if (lostWhenAllDetached && attached.length === 0) return "lost";
      const avg = panels.reduce((a, p) => a + p.health, 0) / panels.length;
      if (attached.length === 0 || avg < 0.35) return "bad";
      if (attached.length < panels.length || glassShattered || avg < 0.72) return "warn";
      return "ok";
    };
    const hood = find("hood");
    const frontBumper = find("frontBumper");
    const fenderL = find("fender-sx");
    const fenderR = find("fender-dx");
    const doorL = find("door-sx");
    const doorR = find("door-dx");
    const quarterL = find("quarter-sx");
    const quarterR = find("quarter-dx");
    const rearDeck = find("rearDeck");
    const rearBumper = find("rearBumper");
    const windshield = this.visual.glassPanes.find((g) => g.id === "windshield")!;
    const sideL = this.visual.glassPanes.find((g) => g.id === "sideGlass-sx")!;
    const sideR = this.visual.glassPanes.find((g) => g.id === "sideGlass-dx")!;
    const rearGlass = this.visual.glassPanes.find((g) => g.id === "rearGlass")!;
    return {
      front: stateFrom([hood, frontBumper, fenderL, fenderR], frontBumper.detached && hood.detached, windshield.shattered),
      left: stateFrom([fenderL, doorL, quarterL], fenderL.detached && doorL.detached && quarterL.detached, sideL.shattered),
      right: stateFrom([fenderR, doorR, quarterR], fenderR.detached && doorR.detached && quarterR.detached, sideR.shattered),
      rear: stateFrom([rearDeck, rearBumper], rearDeck.detached && rearBumper.detached, rearGlass.shattered),
    };
  }

  /** Velocità del punto del telaio che coincide con pointWorld. */
  private velocityAtWorldPoint(pointWorld: THREE.Vector3, out = new THREE.Vector3()): THREE.Vector3 {
    const lin = this.body.linvel();
    const ang = this.body.angvel();
    const com = this.body.worldCom();
    const rx = pointWorld.x - com.x;
    const ry = pointWorld.y - com.y;
    const rz = pointWorld.z - com.z;
    return out.set(
      lin.x + (ang.y * rz - ang.z * ry),
      lin.y + (ang.z * rx - ang.x * rz),
      lin.z + (ang.x * ry - ang.y * rx),
    );
  }

  // ───────────────────────────── Danni ─────────────────────────────

  /**
   * Elabora un impatto reale: ammacca i pannelli vicini, strappa via i pezzi
   * oltre soglia e frantuma i vetri. severity è il delta-v equivalente in m/s.
   */
  applyImpact(
    pointWorld: THREE.Vector3,
    forceDirWorld: THREE.Vector3,
    severity: number,
    zoneHint: ColliderZone = "mid",
  ): DamageReport | null {
    if (severity < 0.14) return null;
    this.syncVisualFromBody();
    this.group.updateMatrixWorld(true);
    const invQ = this.group.quaternion.clone().invert();
    const localPoint = pointWorld.clone().sub(this.group.position).applyQuaternion(invQ);
    const localDir = forceDirWorld.clone().applyQuaternion(invQ);
    return this.applyLocalImpact(localPoint, localDir, severity, zoneHint);
  }

  /**
   * Come applyImpact, ma con punto e direzione già espressi nello spazio locale
   * dell'auto al momento dell'urto. È il percorso usato dal gioco: il contatto
   * viene congelato quando avviene, non quando il gruppo di forze viene elaborato.
   */
  applyLocalImpact(
    localPoint: THREE.Vector3,
    localDir: THREE.Vector3,
    severity: number,
    zoneHint: ColliderZone = "mid",
  ): DamageReport | null {
    if (severity < 0.14) return null;
    if (localDir.lengthSq() < 1e-6) localDir.set(0, -1, 0);
    localDir.normalize();
    localPoint = localPoint.clone();
    // Clamp difensivo: eventuali contatti fuori sagoma non devono deformare tutto.
    localPoint.x = clamp(localPoint.x, -1.15, 1.15);
    localPoint.y = clamp(localPoint.y, -0.45, 1.3);
    localPoint.z = clamp(localPoint.z, -2.45, 2.45);

    const report: DamageReport = {
      panelId: "",
      panelLabel: "",
      zone: "front",
      severity,
      dentDepth: 0,
      critical: false,
      detached: [],
      glassShattered: [],
      glassJustShattered: false,
      primaryDetached: false,
    };

    // 1. Scelta del pannello principale
    let best: DeformablePanel | null = null;
    let bestScore = Infinity;
    for (const panel of this.visual.panels) {
      if (panel.detached) continue;
      // Il tetto è raggiungibile solo da sopra il bordo superiore della cellula abitativa
      // (varia molto tra supercar basse e SUV/utilitarie alte).
      if (panel.id === "roof" && localPoint.y < panel.bbox.min.y - 0.04) continue;
      let score = distancePointToBox(localPoint, panel.bbox);
      if (panel.id === "roof") score += 0.12;
      if (zoneHint === "front" && panel.zone === "front") score -= 0.1;
      if (zoneHint === "rear" && panel.zone === "rear") score -= 0.1;
      if (zoneHint === "mid") {
        if (localPoint.x < -0.25 && panel.zone === "left") score -= 0.1;
        if (localPoint.x > 0.25 && panel.zone === "right") score -= 0.1;
        if (panel.zone === "front" || panel.zone === "rear") score += 0.18;
      }
      if (score < bestScore) {
        bestScore = score;
        best = panel;
      }
    }
    if (!best) return null;

    report.panelId = best.id;
    report.panelLabel = best.label;
    report.zone = best.zone;

    // 2. Ammaccatura principale
    const sevNorm = clamp(severity / 4, 0, 1.5);
    const depth = clamp((0.035 + 0.048 * sevNorm) * (1.05 - (best.toughness - 0.85) * 0.25), 0.028, 0.17);
    const radius = best.dentRadius * (0.6 + 0.4 * clamp01(severity / 3.2));
    this.impactCounter++;
    const dentResult = this.deformPanel(best, localPoint, localDir, depth, radius, clamp01(0.2 + severity * 0.22));
    report.dentDepth = dentResult.appliedDepth;

    // 3. Ammaccature secondarie sui pannelli vicini
    for (const panel of this.visual.panels) {
      if (panel === best || panel.detached) continue;
      if (panel.id === "roof" && localPoint.y < panel.bbox.min.y - 0.02) continue;
      const d = distancePointToBox(localPoint, panel.bbox);
      if (d < 0.12) {
        const scale = 1 - d / 0.12;
        this.deformPanel(
          panel,
          localPoint,
          localDir,
          depth * 0.26 * scale,
          radius * 0.7,
          0.08 * scale,
        );
      }
    }

    // 4. Salute, danno motore e distacco del pannello principale
    const damageAmount = severity / (4.6 * best.toughness);
    best.health = clamp01(best.health - damageAmount * 0.32);
    const effectiveThreshold = best.detachThreshold * (0.55 + 0.45 * best.health);
    const shouldDetach = best.detachable && (best.health <= 0 || severity >= effectiveThreshold);
    if (shouldDetach) {
      const info = this.detachPanel(best, localPoint, localDir, severity);
      report.detached.push(info);
      report.primaryDetached = true;
      best.health = 0;
      best.detached = true;
    } else if (best.health <= 0) {
      best.health = 0.06;
    }
    if (best.zone === "front" && (best.id === "hood" || best.id === "frontBumper")) {
      const factor = best.id === "hood" ? 0.085 : 0.065;
      this.engineDamage = clamp01(this.engineDamage + severity * factor);
    }
    report.critical = best.health < 0.35 || severity > 2.75;

    // 5. Parti semplici (fari, specchietti, alettone...) vicino al contatto
    for (const part of this.visual.parts) {
      if (part.detached) continue;
      const d = distancePointToBox(localPoint, part.bbox);
      const threshold = part.detachThreshold * (0.82 + 0.18 * part.health);
      const closeHit = d < 0.09 || (d < 0.17 && severity > threshold * 1.4);
      // I fanali possono rompersi anche per urti sul paraurti adiacente.
      const zonePart =
        (part.id.startsWith("headlight") && best.zone === "front" && severity > threshold * 1.25) ||
        (part.id.startsWith("taillight") && best.zone === "rear" && severity > threshold * 1.25);
      if ((closeHit && severity >= threshold) || zonePart) {
        part.health = 0;
        part.detached = true;
        this.detachPart(part, localPoint, localDir, severity);
        report.detached.push({ id: part.id, label: part.label, zone: part.zone });
      }
    }

    // 6. Vetri: vicinanza diretta o propagazione dell'urto
    const panes = this.visual.glassPanes;
    const tryShatter = (pane: GlassPane, forced: boolean) => {
      if (pane.shattered) return;
      const d = distancePointToBox(localPoint, pane.bbox);
      const near = d < 0.2;
      const direct = near && severity >= pane.shatterThreshold * (pane.id.startsWith("windshield") ? 1.25 : 1);
      // Un colpo molto violento sul cofano/paraurti fa esplodere il parabrezza.
      const propagatedWindshield =
        pane.id === "windshield" &&
        forced &&
        (best.id === "hood" || best.id === "frontBumper") &&
        severity >= 3.5;
      const propagatedRear =
        pane.id === "rearGlass" && forced && (best.id === "rearDeck" || best.id === "rearBumper") && severity >= 2.8;
      const propagatedSide =
        forced &&
        pane.id === `sideGlass-${best.zone === "left" ? "sx" : best.zone === "right" ? "dx" : ""}` &&
        severity >= 2.4;
      if (direct || propagatedWindshield || propagatedRear || propagatedSide) {
        this.shatterPane(pane, localPoint, localDir, severity);
        report.glassShattered.push(pane.label);
        report.glassJustShattered = true;
      }
    };
    for (const pane of panes) tryShatter(pane, true);

    // 7. Danno cumulativo: un secondo urto può far cadere un pannello già provato.
    if (!best.detached && best.detachable) {
      for (const panel of this.visual.panels) {
        if (panel.detached || panel.id === best.id || !panel.detachable) continue;
        const d = distancePointToBox(localPoint, panel.bbox);
        if (d < 0.2) {
          const amount = severity / (7.5 * panel.toughness);
          panel.health = clamp01(panel.health - amount);
          if (panel.health <= 0.08) {
            panel.health = 0;
            panel.detached = true;
            const info = this.detachPanel(panel, localPoint, localDir, severity * 0.75);
            report.detached.push(info);
          }
        }
      }
    }

    return report;
  }

  private deformPanel(
    panel: DeformablePanel,
    localPoint: THREE.Vector3,
    localDir: THREE.Vector3,
    depth: number,
    radius: number,
    scrape: number,
  ): { appliedDepth: number } {
    if (panel.detached || depth <= 0.0005) return { appliedDepth: 0 };
    const attr = panel.geometry.getAttribute("position") as THREE.BufferAttribute;
    const positions = attr.array as Float32Array;
    const result = applyDent(positions, {
      point: localPoint,
      direction: localDir,
      radius,
      depth,
      maxDisplacement: panel.maxDisplacement,
      accum: panel.accum,
      damage: panel.damage,
      scrape,
      seed: this.impactCounter,
    });
    if (result.affected === 0) return { appliedDepth: 0 };
    attr.needsUpdate = true;
    (panel.geometry.getAttribute("aDamage") as THREE.BufferAttribute).needsUpdate = true;
    panel.geometry.computeVertexNormals();
    panel.geometry.computeBoundingSphere();
    return { appliedDepth: result.appliedDepth };
  }

  private detachPanel(
    panel: DeformablePanel,
    localPoint: THREE.Vector3,
    localDir: THREE.Vector3,
    severity: number,
  ): DetachedInfo {
    panel.detached = true;
    const mesh = panel.mesh;
    const geo = panel.geometry;
    const posAttr = geo.getAttribute("position") as THREE.BufferAttribute;
    const positions = posAttr.array as Float32Array;

    // Ricentra la geometria attorno al baricentro del pezzo.
    const c = panel.centroid;
    let minX = Infinity,
      minY = Infinity,
      minZ = Infinity,
      maxX = -Infinity,
      maxY = -Infinity,
      maxZ = -Infinity;
    for (let i = 0; i < positions.length; i += 3) {
      positions[i] -= c.x;
      positions[i + 1] -= c.y;
      positions[i + 2] -= c.z;
      if (positions[i] < minX) minX = positions[i];
      if (positions[i] > maxX) maxX = positions[i];
      if (positions[i + 1] < minY) minY = positions[i + 1];
      if (positions[i + 1] > maxY) maxY = positions[i + 1];
      if (positions[i + 2] < minZ) minZ = positions[i + 2];
      if (positions[i + 2] > maxZ) maxZ = positions[i + 2];
    }
    posAttr.needsUpdate = true;
    geo.computeVertexNormals();
    geo.computeBoundingBox();
    geo.computeBoundingSphere();

    const worldCentroid = this.group.localToWorld(c.clone());
    const carQuat = this.group.quaternion.clone();
    const contactWorld = this.group.localToWorld(localPoint.clone());
    const worldDir = localDir.clone().applyQuaternion(carQuat).normalize();
    const carVel = this.velocityAtWorldPoint(contactWorld);
    const lin = this.body.linvel();
    const ang = this.body.angvel();

    const vel = carVel
      .clone()
      .addScaledVector(worldDir, 0.9 + severity * 0.42)
      .add(this.tmpV1.set((this.rng() - 0.5) * 1.8, 0.5 + this.rng() * 1.3, (this.rng() - 0.5) * 1.8));
    const angular = this.tmpV2.set(
      ang.x + (this.rng() - 0.5) * (2.5 + severity * 0.9),
      ang.y + (this.rng() - 0.5) * (2.5 + severity * 1.1),
      ang.z + (this.rng() - 0.5) * (2.5 + severity * 0.9),
    );
    void lin;

    this.debris.spawn({
      mesh,
      position: worldCentroid,
      quaternion: carQuat,
      velocity: vel,
      angularVelocity: angular.clone(),
      mass: Math.max(1.2, panel.mass),
      kind: "panel",
      convexPoints: new Float32Array(positions),
      halfExtents: new THREE.Vector3((maxX - minX) / 2, (maxY - minY) / 2, (maxZ - minZ) / 2),
      ttl: 48,
      sourceId: this.sourcePrefix + panel.id,
      disposeGeometry: false,
      ccd: true,
    });

    this.effects.emitSparks(contactWorld, worldDir.clone().negate(), Math.round(10 + severity * 4), 0.9 + severity * 0.25, carVel, 0.8);
    this.effects.emitSmoke(contactWorld, 2 + Math.round(Math.min(4, severity)), {
      velocity: carVel,
      spread: 0.35,
      rise: 0.65,
      size: 0.42,
      alpha: 0.22,
      life: 1.6,
    });

    return { id: panel.id, label: panel.label, zone: panel.zone };
  }

  private detachPart(part: SimplePart, localPoint: THREE.Vector3, localDir: THREE.Vector3, severity: number): void {
    part.detached = true;
    const mesh = part.mesh;
    const geo = mesh.geometry;
    const posArr = geo.getAttribute("position").array as Float32Array;
    // geometry del pezzo è già relativa al baricentro
    let minX = Infinity,
      minY = Infinity,
      minZ = Infinity,
      maxX = -Infinity,
      maxY = -Infinity,
      maxZ = -Infinity;
    for (let i = 0; i < posArr.length; i += 3) {
      minX = Math.min(minX, posArr[i]);
      maxX = Math.max(maxX, posArr[i]);
      minY = Math.min(minY, posArr[i + 1]);
      maxY = Math.max(maxY, posArr[i + 1]);
      minZ = Math.min(minZ, posArr[i + 2]);
      maxZ = Math.max(maxZ, posArr[i + 2]);
    }
    const worldCentroid = this.group.localToWorld(part.centroid.clone());
    const carQuat = this.group.quaternion.clone();
    const contactWorld = this.group.localToWorld(localPoint.clone());
    const worldDir = localDir.clone().applyQuaternion(carQuat).normalize();
    const carVel = this.velocityAtWorldPoint(contactWorld);
    const ang = this.body.angvel();
    const vel = carVel
      .clone()
      .addScaledVector(worldDir, 1.1 + severity * 0.5)
      .add(this.tmpV1.set((this.rng() - 0.5) * 1.6, 0.7 + this.rng() * 1.5, (this.rng() - 0.5) * 1.6));
    const angular = new THREE.Vector3(
      ang.x + (this.rng() - 0.5) * 9,
      ang.y + (this.rng() - 0.5) * 9,
      ang.z + (this.rng() - 0.5) * 9,
    );
    this.debris.spawn({
      mesh,
      position: worldCentroid,
      quaternion: carQuat,
      velocity: vel,
      angularVelocity: angular,
      mass: Math.max(0.4, part.mass),
      kind: "part",
      convexPoints: new Float32Array(posArr),
      halfExtents: new THREE.Vector3((maxX - minX) / 2, (maxY - minY) / 2, (maxZ - minZ) / 2),
      ttl: 42,
      sourceId: this.sourcePrefix + part.id,
      disposeGeometry: false,
      ccd: true,
    });
    this.effects.emitSparks(contactWorld, worldDir.clone().negate(), Math.round(5 + severity * 2.5), 0.7 + severity * 0.2, carVel, 0.8);
  }

  private shatterPane(pane: GlassPane, localPoint: THREE.Vector3, localDir: THREE.Vector3, severity: number): void {
    if (pane.shattered) return;
    pane.shattered = true;
    pane.health = 0;
    this.group.remove(pane.mesh);

    const carQuat = this.group.quaternion.clone();
    const ang = this.body.angvel();
    const count = Math.min(34, Math.round(14 + severity * 8));
    const indices = pickShardsByProximity(pane.shards, localPoint, count, 0.06);
    let spawned = 0;
    for (const idx of indices) {
      const shard = pane.shards[idx];
      const geom = new THREE.BufferGeometry();
      geom.setAttribute("position", new THREE.BufferAttribute(shard.vertices, 3));
      geom.computeVertexNormals();
      geom.computeBoundingSphere();
      const mesh = new THREE.Mesh(geom, this.visual.shardMaterial);
      mesh.renderOrder = 5;
      const worldCentroid = this.group.localToWorld(new THREE.Vector3(shard.centroid.x, shard.centroid.y, shard.centroid.z));
      const carVel = this.velocityAtWorldPoint(worldCentroid);
      const dirWorld = localDir.clone().applyQuaternion(carQuat).normalize();
      const vel = carVel
        .clone()
        .multiplyScalar(0.72)
        .addScaledVector(dirWorld, 0.8 + this.rng() * 2.6 * Math.min(1.6, severity * 0.5 + 0.5))
        .add(
          new THREE.Vector3(
            (this.rng() - 0.5) * 2.6,
            0.7 + this.rng() * 1.9,
            (this.rng() - 0.5) * 2.6,
          ),
        );
      const angular = new THREE.Vector3(
        ang.x + (this.rng() - 0.5) * 20,
        ang.y + (this.rng() - 0.5) * 20,
        ang.z + (this.rng() - 0.5) * 20,
      );
      let minX = Infinity,
        minY = Infinity,
        minZ = Infinity,
        maxX = -Infinity,
        maxY = -Infinity,
        maxZ = -Infinity;
      for (let k = 0; k < 9; k += 3) {
        const x = shard.vertices[k];
        const y = shard.vertices[k + 1];
        const z = shard.vertices[k + 2];
        minX = Math.min(minX, x);
        maxX = Math.max(maxX, x);
        minY = Math.min(minY, y);
        maxY = Math.max(maxY, y);
        minZ = Math.min(minZ, z);
        maxZ = Math.max(maxZ, z);
      }
      this.debris.spawn({
        mesh,
        position: worldCentroid,
        quaternion: carQuat,
        velocity: vel,
        angularVelocity: angular,
        mass: Math.max(0.035, shard.area * 16),
        kind: "glass",
        halfExtents: new THREE.Vector3(Math.max(0.014, (maxX - minX) / 2), Math.max(0.014, (maxY - minY) / 2), Math.max(0.014, (maxZ - minZ) / 2)),
        ttl: 9 + this.rng() * 4,
        sourceId: `${this.sourcePrefix}glass:${pane.id}`,
        disposeGeometry: true,
        ccd: false,
      });
      spawned++;
    }
    this.effects.emitSparks(this.group.localToWorld(pane.centroid.clone()), new THREE.Vector3(0, 0.4, 0), 8 + Math.round(severity * 2), 0.4, undefined, 1.2);
    this.audio.glass(clamp01(0.3 + severity * 0.16));
    void spawned;
  }

  // ───────────────────────────── Riparazione / reset ─────────────────────────────

  /** Ripristina carrozzeria, vetri e componenti. Non muove il telaio. */
  repair(): void {
    for (const panel of this.visual.panels) {
      if (panel.detached) {
        this.debris.removeBySource(this.sourcePrefix + panel.id);
        panel.mesh.position.set(0, 0, 0);
        panel.mesh.quaternion.identity();
        this.group.add(panel.mesh);
      }
      panel.detached = false;
      panel.health = 1;
      panel.accum.fill(0);
      panel.damage.fill(0);
      const posAttr = panel.geometry.getAttribute("position") as THREE.BufferAttribute;
      (posAttr.array as Float32Array).set(panel.restPositions);
      posAttr.needsUpdate = true;
      const colAttr = panel.geometry.getAttribute("color") as THREE.BufferAttribute;
      (colAttr.array as Float32Array).set(panel.originalColors);
      colAttr.needsUpdate = true;
      (panel.geometry.getAttribute("aDamage") as THREE.BufferAttribute).needsUpdate = true;
      panel.geometry.computeVertexNormals();
      panel.geometry.computeBoundingBox();
      panel.geometry.computeBoundingSphere();
    }
    for (const part of this.visual.parts) {
      if (part.detached) {
        this.debris.removeBySource(this.sourcePrefix + part.id);
        this.group.add(part.mesh);
      }
      part.detached = false;
      part.health = 1;
      part.mesh.position.copy(part.centroid);
      part.mesh.quaternion.identity();
      const posAttr = part.mesh.geometry.getAttribute("position") as THREE.BufferAttribute;
      (posAttr.array as Float32Array).set(part.restPositions);
      posAttr.needsUpdate = true;
      part.mesh.geometry.computeVertexNormals();
      part.mesh.geometry.computeBoundingSphere();
    }
    for (const pane of this.visual.glassPanes) {
      this.debris.removeBySource(`${this.sourcePrefix}glass:${pane.id}`);
      if (pane.shattered) {
        this.group.add(pane.mesh);
      }
      pane.shattered = false;
      pane.health = 1;
    }
    this.engineDamage = 0;
    this.impactCounter = 0;
    this.engineSmokeTimer = 0;
    this.syncVisualFromBody();
    this.snapRenderHistory();
  }

  /** Riporta l'auto in un punto della pista, ferma e allineata al verso di marcia. */
  placeAt(frame: TrackFrame, velocityAlong = 0): void {
    const p = frame.pos.clone().addScaledVector(frame.up, SPAWN_HEIGHT);
    this.body.setTranslation({ x: p.x, y: p.y, z: p.z }, true);
    this.body.setRotation({ x: frame.quaternion.x, y: frame.quaternion.y, z: frame.quaternion.z, w: frame.quaternion.w }, true);
    this.body.setLinvel(
      {
        x: frame.forward.x * velocityAlong,
        y: frame.forward.y * velocityAlong,
        z: frame.forward.z * velocityAlong,
      },
      true,
    );
    this.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
    this.body.resetForces(true);
    this.body.resetTorques(true);
    this.steerActual = 0;
    this.flippedTime = 0;
    this.rpmSmooth = 900;
    for (let i = 0; i < 4; i++) {
      this.skidActivity[i] = 0;
      this.skidTimers[i] = 0;
      this.sprayTimers[i] = 0;
    }
    this.syncVisualFromBody();
    this.snapRenderHistory();
    this.updateWheelVisuals(0.016, EMPTY_INPUT);
  }

  /** Riporta l'auto nella posizione attuale della pista mantenendo i danni. */
  recover(frame: TrackFrame): void {
    this.placeAt(frame, 0);
    this.effects.clearParticles();
  }

  dispose(): void {
    this.scene.remove(this.visual.headlightBeams);
    // Le geometrie e i materiali sono unici per auto (tranne il materiale condiviso dei fasci).
    this.visual.headlightBeams.geometry.dispose();
    const geometries = new Set<THREE.BufferGeometry>();
    const materials = new Set<THREE.Material>();
    this.group.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (!mesh.isMesh) return;
      if (mesh.geometry) geometries.add(mesh.geometry);
      const list = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      for (const mat of list) {
        if (mat && mat !== this.visual.headlightBeamMaterial && mat !== this.visual.lightHousing) {
          materials.add(mat);
        }
      }
    });
    for (const geo of geometries) geo.dispose();
    for (const mat of materials) mat.dispose();
    this.scene.remove(this.group);
    this.world.removeRigidBody(this.body);
  }
}

function currentSkidBoost(activity: number[]): number {
  return clamp01(Math.max(...activity) * 0.72);
}
