import * as THREE from "three";
import RAPIER from "@dimforge/rapier3d-compat";
import { COLLISION, interactionGroups } from "./track";

export type DebrisKind = "panel" | "part" | "glass";

export interface DebrisSpawnOptions {
  mesh: THREE.Mesh;
  position: THREE.Vector3;
  quaternion: THREE.Quaternion;
  velocity: THREE.Vector3;
  angularVelocity: THREE.Vector3;
  mass: number;
  kind: DebrisKind;
  convexPoints?: Float32Array;
  halfExtents?: THREE.Vector3;
  ttl: number;
  disposeGeometry?: boolean;
  sourceId?: string;
  ccd?: boolean;
}

export interface DebrisEntry {
  id: number;
  body: RAPIER.RigidBody;
  collider: RAPIER.Collider;
  mesh: THREE.Mesh;
  kind: DebrisKind;
  age: number;
  ttl: number;
  disposeGeometry: boolean;
  sourceId?: string;
}

/**
 * Gestisce i detriti fisici: pannelli strappati, componenti e schegge di vetro.
 * I pezzi originali mantengono la geometria (utile per la riparazione), le schegge
 * vengono eliminate e riciclate quando superano i limiti.
 */
export class DebrisSystem {
  readonly entries: DebrisEntry[] = [];
  private nextId = 1;

  constructor(
    private readonly world: RAPIER.World,
    private readonly scene: THREE.Scene,
    private maxGlass = 88,
    private maxEntries = 132,
  ) {}

  /** Adeguia i tetti di detriti alla qualità: meno corpi rigidi su dispositivi modesti. */
  setLimits(maxGlass: number, maxEntries: number): void {
    this.maxGlass = Math.max(8, Math.round(maxGlass));
    this.maxEntries = Math.max(16, Math.round(maxEntries));
    this.enforceCap(false);
    this.enforceCap(true);
  }

  spawn(opts: DebrisSpawnOptions): DebrisEntry {
    if (opts.kind === "glass") this.enforceCap(true);
    this.enforceCap(false);

    const isGlass = opts.kind === "glass";
    const membership = isGlass ? COLLISION.GLASS : COLLISION.DEBRIS;
    const filter = isGlass
      ? COLLISION.WORLD | COLLISION.CAR | COLLISION.DEBRIS
      : COLLISION.WORLD | COLLISION.CAR | COLLISION.DEBRIS | COLLISION.GLASS;

    const body = this.world.createRigidBody(
      RAPIER.RigidBodyDesc.dynamic()
        .setTranslation(opts.position.x, opts.position.y, opts.position.z)
        .setRotation({ x: opts.quaternion.x, y: opts.quaternion.y, z: opts.quaternion.z, w: opts.quaternion.w })
        .setLinvel(opts.velocity.x, opts.velocity.y, opts.velocity.z)
        .setAngvel({ x: opts.angularVelocity.x, y: opts.angularVelocity.y, z: opts.angularVelocity.z })
        .setLinearDamping(isGlass ? 0.16 : 0.06)
        .setAngularDamping(isGlass ? 0.32 : 0.18)
        .setCcdEnabled(opts.ccd ?? !isGlass)
        .setCanSleep(true),
    );

    let desc: RAPIER.ColliderDesc | null = null;
    if (opts.convexPoints && opts.convexPoints.length >= 12 && opts.kind !== "glass") {
      // Un hull convesso di una lamiera curva può fallire se i punti sono complanari.
      try {
        desc = RAPIER.ColliderDesc.convexHull(opts.convexPoints);
      } catch {
        desc = null;
      }
    }
    if (!desc) {
      const h = opts.halfExtents ?? new THREE.Vector3(0.1, 0.03, 0.1);
      desc = RAPIER.ColliderDesc.cuboid(Math.max(h.x, 0.018), Math.max(h.y, 0.018), Math.max(h.z, 0.018));
    }
    desc
      .setMass(Math.max(0.035, opts.mass))
      .setFriction(isGlass ? 0.42 : 0.58)
      .setRestitution(isGlass ? 0.3 : 0.16)
      .setCollisionGroups(interactionGroups(membership, filter));

    const collider = this.world.createCollider(desc, body);

    opts.mesh.position.copy(opts.position);
    opts.mesh.quaternion.copy(opts.quaternion);
    opts.mesh.castShadow = opts.kind !== "glass";
    opts.mesh.receiveShadow = opts.kind !== "glass";
    opts.mesh.userData.debris = true;
    this.scene.add(opts.mesh);

    const entry: DebrisEntry = {
      id: this.nextId++,
      body,
      collider,
      mesh: opts.mesh,
      kind: opts.kind,
      age: 0,
      ttl: opts.ttl,
      disposeGeometry: opts.disposeGeometry ?? false,
      sourceId: opts.sourceId,
    };
    this.entries.push(entry);
    return entry;
  }

  /** Limita il numero di detriti attivi, partendo dalle schegge più vecchie. */
  private enforceCap(onlyGlass: boolean): void {
    if (onlyGlass) {
      let glassCount = this.entries.filter((e) => e.kind === "glass").length;
      let idx = 0;
      while (glassCount >= this.maxGlass && idx < this.entries.length) {
        const e = this.entries[idx];
        if (e.kind === "glass") {
          this.destroyEntry(e);
          glassCount--;
          continue;
        }
        idx++;
      }
      return;
    }
    while (this.entries.length >= this.maxEntries) {
      const victim =
        this.entries.find((e) => e.kind === "glass") ??
        this.entries.find((e) => e.kind === "part") ??
        this.entries[0];
      if (!victim) break;
      this.destroyEntry(victim);
    }
  }

  private destroyEntry(entry: DebrisEntry): void {
    const idx = this.entries.indexOf(entry);
    if (idx >= 0) this.entries.splice(idx, 1);
    this.scene.remove(entry.mesh);
    this.world.removeRigidBody(entry.body);
    if (entry.disposeGeometry) {
      entry.mesh.geometry.dispose();
    }
  }

  update(dt: number): void {
    for (let i = this.entries.length - 1; i >= 0; i--) {
      const entry = this.entries[i];
      entry.age += dt;
      if (entry.age >= entry.ttl) {
        this.destroyEntry(entry);
        continue;
      }
      const p = entry.body.translation();
      const r = entry.body.rotation();
      entry.mesh.position.set(p.x, p.y, p.z);
      entry.mesh.quaternion.set(r.x, r.y, r.z, r.w);
    }
  }

  /** Rimuove i detriti associati a un pezzo riparato (senza toccarne la geometria). */
  removeBySource(sourceId: string): void {
    for (let i = this.entries.length - 1; i >= 0; i--) {
      const e = this.entries[i];
      if (e.sourceId === sourceId) {
        this.destroyEntry(e);
      }
    }
  }

  /** Rimuove tutti i detriti di un'auto (es. prima di sostituirne il modello). */
  removeBySourcePrefix(prefix: string): void {
    for (let i = this.entries.length - 1; i >= 0; i--) {
      const e = this.entries[i];
      if (e.sourceId && e.sourceId.startsWith(prefix)) {
        this.destroyEntry(e);
      }
    }
  }

  removeByMesh(mesh: THREE.Object3D): boolean {
    const entry = this.entries.find((e) => e.mesh === mesh);
    if (!entry) return false;
    this.destroyEntry(entry);
    return true;
  }

  clearAll(): void {
    for (let i = this.entries.length - 1; i >= 0; i--) {
      this.destroyEntry(this.entries[i]);
    }
  }

  counts(): { glass: number; parts: number } {
    let glass = 0;
    let parts = 0;
    for (const e of this.entries) {
      if (e.kind === "glass") glass++;
      else parts++;
    }
    return { glass, parts };
  }
}
