import * as THREE from "three";
import RAPIER from "@dimforge/rapier3d-compat";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { clamp01, mulberry32, TAU, wrap01 } from "./math";
import {
  createAsphaltTexture,
  createBannerTexture,
  createCheckerTexture,
  createGravelTexture,
} from "./textures";

const PUDDLE_VERTEX = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const PUDDLE_FRAGMENT = /* glsl */ `
  precision highp float;
  varying vec2 vUv;
  uniform float uTime;

  float hash21(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
  }

  void main() {
    vec2 c = vUv - 0.5;
    float d = length(c * vec2(0.92, 1.12));
    float mask = smoothstep(0.5, 0.24, d);

    // Riflesso freddo del cielo con leggere increspature
    float sheen = 0.5 + 0.5 * sin((c.x * 15.0 + c.y * 8.0) + uTime * 0.8 + c.y * 9.0);

    // Gocce di pioggia che allargano cerchi indipendenti sulla pozza
    vec2 grid = vUv * vec2(7.0, 4.0);
    vec2 cell = floor(grid);
    vec2 cf = fract(grid) - 0.5 + (vec2(hash21(cell + 2.3), hash21(cell + 7.1)) - 0.5) * 0.35;
    float seed = hash21(cell);
    float phase = fract(uTime * (0.5 + seed * 0.55) + seed * 9.0);
    float ring = smoothstep(0.065, 0.0, abs(length(cf) - phase * 0.32)) * (1.0 - phase);

    vec3 baseCol = mix(vec3(0.12, 0.18, 0.27), vec3(0.4, 0.5, 0.63), 0.32 + 0.48 * sheen);
    vec3 col = baseCol + vec3(0.12, 0.16, 0.2) * ring;
    float alpha = mask * (0.1 + 0.12 * sheen + 0.3 * ring);
    gl_FragColor = vec4(col, alpha);
  }
`;

export const COLLISION = {
  WORLD: 0x0001,
  CAR: 0x0002,
  DEBRIS: 0x0004,
  GLASS: 0x0008,
  ALL: 0xffff,
} as const;

export function interactionGroups(membership: number, filter: number): number {
  return ((membership << 16) | filter) >>> 0;
}

export const TRACK = {
  A: 72,
  B: 48,
  SAMPLES: 640,
  HALF_WIDTH: 7.4,
  KERB_WIDTH: 0.8,
  WALL_OFFSET: 9.6,
  WALL_THICKNESS: 0.26,
  WALL_LOWER: 0.6,
  WALL_UPPER: 0.28,
  SPAWN_U: 0.96,
  START_U: 0,
  CP_US: [0.125, 0.375, 0.625, 0.875] as const,
  CROSSING_US: [0.25, 0.75] as const,
  CROSSING_CLEAR_RADIUS: 14,
} as const;

export type StaticSurface = "road" | "wall" | "pillar";
export type StartLightState = "off" | "red" | "green";

export interface TrackSample {
  index: number;
  u: number;
  pos: THREE.Vector3;
  forward: THREE.Vector3;
  right: THREE.Vector3;
  up: THREE.Vector3;
  quaternion: THREE.Quaternion;
  yaw: number;
  distance: number;
}

export interface TrackFrame {
  pos: THREE.Vector3;
  forward: THREE.Vector3;
  right: THREE.Vector3;
  up: THREE.Vector3;
  quaternion: THREE.Quaternion;
  yaw: number;
}

export interface NearestSample {
  index: number;
  u: number;
  sample: TrackSample;
  distance: number;
  horizontalDistance: number;
}

const UP = new THREE.Vector3(0, 1, 0);

/** Pista piatta: i due rami dell'otto si incrociano allo stesso livello al centro. */
export function rawTrackPoint(u: number, target = new THREE.Vector3()): THREE.Vector3 {
  const a = wrap01(u) * TAU;
  return target.set(TRACK.A * Math.cos(a), 0, TRACK.B * Math.sin(2 * a));
}

/** Zona dell'incrocio centrale in cui si aprono barriere, cordoli e segnaletica. */
function nearCrossing(pos: THREE.Vector3, extra = 0): boolean {
  const r = TRACK.CROSSING_CLEAR_RADIUS + extra;
  return pos.x * pos.x + pos.z * pos.z < r * r;
}

function buildSamples(): {
  samples: TrackSample[];
  length: number;
  curvature: Float32Array;
  signedCurvature: Float32Array;
} {
  const n = TRACK.SAMPLES;
  const p = new THREE.Vector3();
  const pNext = new THREE.Vector3();
  const pPrev = new THREE.Vector3();
  const raw: TrackSample[] = [];
  for (let i = 0; i < n; i++) {
    const u = i / n;
    rawTrackPoint(u, p);
    rawTrackPoint(u + 1 / n, pNext);
    rawTrackPoint(u - 1 / n, pPrev);
    const forward = pNext.clone().sub(pPrev).normalize();
    const right = new THREE.Vector3().crossVectors(UP, forward).normalize();
    const up = new THREE.Vector3().crossVectors(forward, right).normalize();
    const quaternion = new THREE.Quaternion().setFromRotationMatrix(
      new THREE.Matrix4().makeBasis(right, up, forward),
    );
    const yaw = Math.atan2(forward.x, forward.z);
    raw.push({
      index: i,
      u,
      pos: p.clone(),
      forward,
      right,
      up,
      quaternion,
      yaw,
      distance: 0,
    });
  }
  let dist = 0;
  for (let i = 0; i < n; i++) {
    raw[i].distance = dist;
    const a = raw[i].pos;
    const b = raw[(i + 1) % n].pos;
    dist += a.distanceTo(b);
  }

  // Curvatura (1/m) per campione: serve alla guida autonoma delle rivali.
  // signedCurvature è positiva quando la tangente ruota verso +right (interno curva).
  const curvature = new Float32Array(n);
  const signedCurvature = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const a = raw[(i - 2 + n) % n].forward;
    const b = raw[(i + 2) % n].forward;
    const dot = Math.min(1, Math.max(-1, a.x * b.x + a.z * b.z));
    let span = 0;
    for (let k = -2; k < 2; k++) {
      span += raw[(i + k + n) % n].pos.distanceTo(raw[(i + k + 1 + n) % n].pos);
    }
    const magnitude = Math.acos(dot) / Math.max(0.001, span);
    curvature[i] = magnitude;
    const crossY = a.z * b.x - a.x * b.z;
    signedCurvature[i] = (crossY >= 0 ? 1 : -1) * magnitude;
  }
  return { samples: raw, length: dist, curvature, signedCurvature };
}

function buildRibbonGeometry(
  samples: TrackSample[],
  offsetA: number,
  offsetB: number,
  yOffset: number,
  uRepeat = 1,
  vScale = 1,
  include?: (a: TrackSample, b: TrackSample) => boolean,
): THREE.BufferGeometry {
  const n = samples.length;
  const positions = new Float32Array((n + 1) * 2 * 3);
  const uvs = new Float32Array((n + 1) * 2 * 2);
  const indices: number[] = [];
  const loopLength = samples[n - 1].distance + samples[n - 1].pos.distanceTo(samples[0].pos);

  for (let i = 0; i <= n; i++) {
    const s = samples[i % n];
    const along = i === n ? loopLength : s.distance;
    for (let j = 0; j < 2; j++) {
      const off = j === 0 ? offsetA : offsetB;
      const vi = (i * 2 + j) * 3;
      positions[vi] = s.pos.x + s.right.x * off;
      positions[vi + 1] = s.pos.y + s.right.y * off + yOffset;
      positions[vi + 2] = s.pos.z + s.right.z * off;
      const ti = (i * 2 + j) * 2;
      uvs[ti] = j * uRepeat;
      uvs[ti + 1] = along / vScale;
    }
    if (i < n && (!include || include(samples[i], samples[(i + 1) % n]))) {
      const a = i * 2;
      const b = a + 1;
      const c = a + 2;
      const d = a + 3;
      indices.push(a, c, b, b, c, d);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  geo.setAttribute("uv", new THREE.BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/** Striscia continua con vertici duplicati alle estremità (necessaria per UV di collisione). */
function buildColliderRibbon(samples: TrackSample[], halfWidth: number) {
  // Il trimesh non deve condividere vertici tra la fine e l'inizio del giro.
  const n = samples.length;
  const positions = new Float32Array((n + 1) * 2 * 3);
  const indices: number[] = [];
  for (let i = 0; i <= n; i++) {
    const s = samples[i % n];
    for (let j = 0; j < 2; j++) {
      const off = j === 0 ? -halfWidth : halfWidth;
      const vi = (i * 2 + j) * 3;
      positions[vi] = s.pos.x + s.right.x * off;
      positions[vi + 1] = s.pos.y;
      positions[vi + 2] = s.pos.z + s.right.z * off;
    }
    if (i < n) {
      const a = i * 2;
      indices.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
    }
  }
  return { positions, indices: new Uint32Array(indices) };
}

function buildKerbGeometry(samples: TrackSample[], side: 1 | -1, inner: number, outer: number): THREE.BufferGeometry {
  const n = samples.length;
  const block = 4; // campioni per blocco di colore (~4 m)
  const positions: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];
  const cRed = new THREE.Color(0xd83a20);
  const cCream = new THREE.Color(0xf1e9d9);
  const yOff = 0.032;

  for (let start = 0; start < n; start += block) {
    const end = Math.min(start + block, n);
    if (end - start < 1) break;
    let openCrossing = false;
    for (let k = 0; k <= block; k++) {
      if (nearCrossing(samples[(start + k) % n].pos)) openCrossing = true;
    }
    if (openCrossing) continue;
    const isRed = Math.floor(start / block) % 2 === 0;
    const c = isRed ? cRed : cCream;
    const base = positions.length / 3;
    const count = end - start + 1;
    for (let k = 0; k < count; k++) {
      const s = samples[(start + k) % n];
      const a = side * inner;
      const b = side * outer;
      positions.push(
        s.pos.x + s.right.x * a,
        s.pos.y + yOff,
        s.pos.z + s.right.z * a,
        s.pos.x + s.right.x * b,
        s.pos.y + yOff,
        s.pos.z + s.right.z * b,
      );
      colors.push(c.r, c.g, c.b, c.r, c.g, c.b);
      if (k < count - 1) {
        const q = base + k * 2;
        indices.push(q, q + 2, q + 1, q + 1, q + 2, q + 3);
      }
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

function buildDashedLineGeometry(samples: TrackSample[], halfWidth: number, yOff: number): THREE.BufferGeometry {
  const n = samples.length;
  const positions: number[] = [];
  const indices: number[] = [];
  const dashSamples = 3;
  const gapSamples = 6;
  for (let start = 0; start < n; start += dashSamples + gapSamples) {
    let openCrossing = false;
    for (let k = 0; k <= dashSamples; k++) {
      if (nearCrossing(samples[(start + k) % n].pos)) openCrossing = true;
    }
    if (openCrossing) continue;
    const base = positions.length / 3;
    for (let k = 0; k <= dashSamples; k++) {
      const s = samples[(start + k) % n];
      positions.push(
        s.pos.x - s.right.x * halfWidth,
        s.pos.y + yOff,
        s.pos.z - s.right.z * halfWidth,
        s.pos.x + s.right.x * halfWidth,
        s.pos.y + yOff,
        s.pos.z + s.right.z * halfWidth,
      );
      if (k < dashSamples) {
        const q = base + k * 2;
        indices.push(q, q + 2, q + 1, q + 1, q + 2, q + 3);
      }
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/** Muro continuo con fascia superiore a strisce alternate. */
function buildBarrierGeometry(samples: TrackSample[]): THREE.BufferGeometry {
  const n = samples.length;
  const positions: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];
  const concrete = new THREE.Color(0x4b505f);
  const dark = new THREE.Color(0x2f3442);
  const stripeA = new THREE.Color(0xff5b1f);
  const stripeB = new THREE.Color(0xf2eadb);
  const totalH = TRACK.WALL_LOWER + TRACK.WALL_UPPER;
  const inner = TRACK.WALL_OFFSET;
  const outer = TRACK.WALL_OFFSET + TRACK.WALL_THICKNESS;
  const block = 4;

  const pushQuad = (
    a: number[],
    b: number[],
    c: number[],
    d: number[],
    ca: THREE.Color,
    cb: THREE.Color,
    cc: THREE.Color,
    cd: THREE.Color,
  ) => {
    const base = positions.length / 3;
    positions.push(...a, ...b, ...c, ...d);
    colors.push(ca.r, ca.g, ca.b, cb.r, cb.g, cb.b, cc.r, cc.g, cc.b, cd.r, cd.g, cd.b);
    indices.push(base, base + 1, base + 2, base + 1, base + 3, base + 2);
  };

  for (const side of [-1, 1] as const) {
    for (let i = 0; i < n; i++) {
      const s0 = samples[i];
      const s1 = samples[(i + 1) % n];
      if (nearCrossing(s0.pos) || nearCrossing(s1.pos)) continue;
      const stripe = Math.floor(i / block) % 2 === 0 ? stripeA : stripeB;
      const a0 = side * inner;
      const b0 = side * outer;

      const ib0 = [s0.pos.x + s0.right.x * a0, s0.pos.y, s0.pos.z + s0.right.z * a0];
      const ib1 = [s1.pos.x + s1.right.x * a0, s1.pos.y, s1.pos.z + s1.right.z * a0];
      const il0 = [s0.pos.x + s0.right.x * a0, s0.pos.y + TRACK.WALL_LOWER, s0.pos.z + s0.right.z * a0];
      const il1 = [s1.pos.x + s1.right.x * a0, s1.pos.y + TRACK.WALL_LOWER, s1.pos.z + s1.right.z * a0];
      const it0 = [ib0[0], s0.pos.y + totalH, ib0[2]];
      const it1 = [ib1[0], s1.pos.y + totalH, ib1[2]];

      const ob0 = [s0.pos.x + s0.right.x * b0, s0.pos.y, s0.pos.z + s0.right.z * b0];
      const ob1 = [s1.pos.x + s1.right.x * b0, s1.pos.y, s1.pos.z + s1.right.z * b0];
      const ol0 = [ob0[0], s0.pos.y + TRACK.WALL_LOWER, ob0[2]];
      const ol1 = [ob1[0], s1.pos.y + TRACK.WALL_LOWER, ob1[2]];
      const ot0 = [ob0[0], s0.pos.y + totalH, ob0[2]];
      const ot1 = [ob1[0], s1.pos.y + totalH, ob1[2]];

      // Faccia interna (verso la pista): colore concreto in basso, striscia in alto
      pushQuad(ib0, ib1, il0, il1, concrete, concrete, concrete, concrete);
      pushQuad(il0, il1, it0, it1, concrete, concrete, stripe, stripe);
      // Faccia esterna
      pushQuad(ob1, ob0, ol1, ol0, dark, dark, dark, dark);
      pushQuad(ol1, ol0, ot1, ot0, dark, dark, stripe, stripe);
      // Cima
      pushQuad(it1, ot1, it0, ot0, stripe, stripe, stripe, stripe);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

export class Track {
  readonly samples: TrackSample[];
  readonly length: number;
  readonly curvature: Float32Array;
  readonly signedCurvature: Float32Array;
  readonly group = new THREE.Group();
  readonly staticSurfaces = new Map<number, StaticSurface>();

  private roadMat!: THREE.MeshStandardMaterial;
  private kerbMat!: THREE.MeshStandardMaterial;
  private lineMat!: THREE.MeshStandardMaterial;
  private barrierMat!: THREE.MeshStandardMaterial;
  private gravelMat!: THREE.MeshStandardMaterial;
  private puddleMesh!: THREE.Mesh;
  private puddleMat!: THREE.ShaderMaterial;
  private wet = false;
  private startRedMat: THREE.MeshBasicMaterial | null = null;
  private startGreenMat: THREE.MeshBasicMaterial | null = null;

  constructor(
    private readonly scene: THREE.Scene,
    private readonly world: RAPIER.World,
  ) {
    const built = buildSamples();
    this.samples = built.samples;
    this.length = built.length;
    this.curvature = built.curvature;
    this.signedCurvature = built.signedCurvature;
    this.group.name = "track";

    this.buildRoad();
    this.buildKerbsAndLines();
    this.buildBarriers();
    this.buildStartGantry();
    this.buildPuddles();
    scene.add(this.group);
  }

  private registerStaticCollider(collider: RAPIER.Collider, surface: StaticSurface): void {
    collider.setCollisionGroups(interactionGroups(COLLISION.WORLD, COLLISION.ALL));
    this.staticSurfaces.set(collider.handle, surface);
  }

  private addBoxCollider(
    halfExtents: THREE.Vector3,
    position: THREE.Vector3,
    quaternion: THREE.Quaternion,
    surface: StaticSurface,
    friction: number,
    restitution: number,
  ): RAPIER.Collider {
    const body = this.world.createRigidBody(
      RAPIER.RigidBodyDesc.fixed()
        .setTranslation(position.x, position.y, position.z)
        .setRotation({ x: quaternion.x, y: quaternion.y, z: quaternion.z, w: quaternion.w }),
    );
    const collider = this.world.createCollider(
      RAPIER.ColliderDesc.cuboid(halfExtents.x, halfExtents.y, halfExtents.z)
        .setFriction(friction)
        .setRestitution(restitution),
      body,
    );
    this.registerStaticCollider(collider, surface);
    return collider;
  }

  private buildRoad(): void {
    const tex = createAsphaltTexture();
    const mat = new THREE.MeshStandardMaterial({
      map: tex,
      color: 0xc9ccd4,
      roughness: 0.92,
      metalness: 0.02,
    });
    this.roadMat = mat;
    const geo = buildRibbonGeometry(
      this.samples,
      -TRACK.HALF_WIDTH,
      TRACK.HALF_WIDTH,
      0,
      2.4,
      6.8,
    );
    const road = new THREE.Mesh(geo, mat);
    road.name = "asphalt";
    road.receiveShadow = true;
    this.group.add(road);

    // Raccordo dell'incrocio: due piastre di asfalto appena sopra il piano stradale
    // coprono la sovrapposizione dei due nastri senza z-fighting.
    for (let k = 0; k < TRACK.CROSSING_US.length; k++) {
      const u = TRACK.CROSSING_US[k];
      const length = 23;
      const patchGeo = new THREE.PlaneGeometry(TRACK.HALF_WIDTH * 2, length);
      const uv = patchGeo.getAttribute("uv") as THREE.BufferAttribute;
      for (let j = 0; j < uv.count; j++) {
        uv.setXY(j, uv.getX(j) * 2.4, uv.getY(j) * (length / 6.8));
      }
      uv.needsUpdate = true;
      patchGeo.rotateX(-Math.PI / 2);
      const patch = new THREE.Mesh(patchGeo, mat);
      const frame = this.frameAtU(u);
      patch.position.set(frame.pos.x, 0.012 + k * 0.004, frame.pos.z);
      patch.quaternion.copy(frame.quaternion);
      patch.receiveShadow = true;
      this.group.add(patch);
    }

    const gravelTex = createGravelTexture();
    const gravelMat = new THREE.MeshStandardMaterial({
      map: gravelTex,
      color: 0xcbbda6,
      roughness: 1,
    });
    this.gravelMat = gravelMat;
    for (const side of [-1, 1] as const) {
      const inner = side * (TRACK.HALF_WIDTH + TRACK.KERB_WIDTH + 0.03);
      const outer = side * (TRACK.WALL_OFFSET - 0.01);
      const ribbon = buildRibbonGeometry(
        this.samples,
        Math.min(inner, outer),
        Math.max(inner, outer),
        0.008,
        1.2,
        2.4,
        (a, b) => !nearCrossing(a.pos, 1.5) && !nearCrossing(b.pos, 1.5),
      );
      const mesh = new THREE.Mesh(ribbon, gravelMat);
      mesh.receiveShadow = true;
      this.group.add(mesh);
    }

    const collider = buildColliderRibbon(this.samples, TRACK.WALL_OFFSET - 0.02);
    const body = this.world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
    const colliderDesc = RAPIER.ColliderDesc.trimesh(collider.positions, collider.indices)
      .setFriction(1.12)
      .setRestitution(0.015);
    const col = this.world.createCollider(colliderDesc, body);
    this.registerStaticCollider(col, "road");
  }

  private buildKerbsAndLines(): void {
    const kerbMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.7,
      metalness: 0.02,
      side: THREE.DoubleSide,
    });
    this.kerbMat = kerbMat;
    for (const side of [-1, 1] as const) {
      const inner = TRACK.HALF_WIDTH + 0.015;
      const outer = TRACK.HALF_WIDTH + TRACK.KERB_WIDTH;
      const geo = buildKerbGeometry(this.samples, side, inner, outer);
      const mesh = new THREE.Mesh(geo, kerbMat);
      mesh.receiveShadow = true;
      this.group.add(mesh);
    }

    const lineMat = new THREE.MeshStandardMaterial({
      color: 0xe9e5dc,
      roughness: 0.62,
      metalness: 0,
    });
    this.lineMat = lineMat;
    for (const side of [-1, 1] as const) {
      const center = side * (TRACK.HALF_WIDTH - 0.33);
      const ribbon = buildRibbonGeometry(
        this.samples,
        center - 0.065,
        center + 0.065,
        0.022,
        1,
        2,
        (a, b) => !nearCrossing(a.pos) && !nearCrossing(b.pos),
      );
      const mesh = new THREE.Mesh(ribbon, lineMat);
      mesh.receiveShadow = true;
      this.group.add(mesh);
    }
    const dashed = new THREE.Mesh(buildDashedLineGeometry(this.samples, 0.065, 0.022), lineMat);
    dashed.receiveShadow = true;
    this.group.add(dashed);
  }

  private buildBarriers(): void {
    const barrierMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.68,
      metalness: 0.06,
      side: THREE.DoubleSide,
    });
    this.barrierMat = barrierMat;
    const barrier = new THREE.Mesh(buildBarrierGeometry(this.samples), barrierMat);
    barrier.name = "barriers";
    barrier.receiveShadow = true;
    barrier.castShadow = false;
    this.group.add(barrier);

    // Collider a scatola, un segmento ogni due campioni.
    const step = 2;
    const n = this.samples.length;
    const centerLat = TRACK.WALL_OFFSET + TRACK.WALL_THICKNESS / 2;
    const halfX = TRACK.WALL_THICKNESS / 2 + 0.015;
    const halfY = 0.62;
    const q = new THREE.Quaternion();
    for (let i = 0; i < n; i += step) {
      const s0 = this.samples[i];
      const s1 = this.samples[(i + step) % n];
      if (nearCrossing(s0.pos) || nearCrossing(s1.pos)) continue;
      const mid = s0.pos.clone().add(s1.pos).multiplyScalar(0.5);
      const dx = s1.pos.x - s0.pos.x;
      const dz = s1.pos.z - s0.pos.z;
      const yaw = Math.atan2(dx, dz);
      q.setFromAxisAngle(UP, yaw);
      const halfLen = Math.hypot(dx, dz) * 0.5 + 0.07;
      for (const side of [-1, 1] as const) {
        const p = mid.clone().addScaledVector(s0.right, side * centerLat);
        p.y = mid.y + 0.56;
        this.addBoxCollider(new THREE.Vector3(halfX, halfY, halfLen), p, q, "wall", 0.32, 0.08);
      }
    }
  }

  private buildStartGantry(): void {
    const start = this.frameAtU(TRACK.START_U);
    const g = new THREE.Group();
    g.name = "start-gantry";
    // Posizione a terra sotto il punto di partenza (qui la pista è pianeggiante)
    g.position.set(start.pos.x, start.pos.y, start.pos.z);
    g.quaternion.setFromAxisAngle(UP, start.yaw);

    const metal = new THREE.MeshStandardMaterial({ color: 0x161a22, roughness: 0.45, metalness: 0.75 });
    const orange = new THREE.MeshStandardMaterial({ color: 0xff5b1f, roughness: 0.45, metalness: 0.25 });
    const postX = TRACK.WALL_OFFSET + 0.72;
    for (const sx of [-1, 1]) {
      const post = new THREE.Mesh(new THREE.BoxGeometry(0.38, 6.6, 0.46), metal);
      post.position.set(sx * postX, 3.2, 0);
      post.castShadow = true;
      g.add(post);
      const foot = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.34, 0.95), orange);
      foot.position.set(sx * postX, 0.12, 0);
      foot.castShadow = true;
      g.add(foot);
      const cap = new THREE.Mesh(new THREE.BoxGeometry(0.52, 0.18, 0.6), orange);
      cap.position.set(sx * postX, 6.52, 0);
      g.add(cap);
    }
    const beam = new THREE.Mesh(new THREE.BoxGeometry(postX * 2 + 0.4, 1.72, 0.46), metal);
    beam.position.set(0, 5.85, 0);
    beam.castShadow = true;
    g.add(beam);

    const bannerTex = createBannerTexture();
    const bannerMat = new THREE.MeshStandardMaterial({
      map: bannerTex,
      roughness: 0.55,
      metalness: 0.05,
      emissive: 0xffffff,
      emissiveMap: bannerTex,
      emissiveIntensity: 0.22,
    });
    const bannerGeo = new THREE.PlaneGeometry(15.4, 1.42);
    const front = new THREE.Mesh(bannerGeo, bannerMat);
    front.position.set(0, 5.85, 0.245);
    g.add(front);
    const back = new THREE.Mesh(bannerGeo, bannerMat);
    back.position.set(0, 5.85, -0.245);
    back.rotation.y = Math.PI;
    g.add(back);

    // Semaforo di partenza sopra il gantry: lenti rosso/ambra/verde su entrambi i lati.
    const signalHousingMat = new THREE.MeshStandardMaterial({ color: 0x10131b, roughness: 0.5, metalness: 0.6 });
    const signalHousing = new THREE.Mesh(new THREE.BoxGeometry(6.2, 1.16, 0.48), signalHousingMat);
    signalHousing.position.set(0, 7.42, 0);
    signalHousing.castShadow = true;
    g.add(signalHousing);
    const signalBracket = new THREE.Mesh(new THREE.BoxGeometry(3.8, 0.24, 0.36), signalHousingMat);
    signalBracket.position.set(0, 6.8, 0);
    g.add(signalBracket);

    // Lenti emissive non tonemappate: colori pieni e visibili in ogni meteo/qualità.
    this.startRedMat = new THREE.MeshBasicMaterial({ color: 0x3a1414, toneMapped: false });
    const amberMat = new THREE.MeshBasicMaterial({ color: 0x3a2c12, toneMapped: false });
    this.startGreenMat = new THREE.MeshBasicMaterial({ color: 0x11301e, toneMapped: false });
    const lensGeo = new THREE.CircleGeometry(0.42, 24);
    const lensMats = [this.startRedMat, amberMat, this.startGreenMat];
    const lensX = [-1.9, 0, 1.9];
    for (const sideZ of [-1, 1]) {
      for (let i = 0; i < lensMats.length; i++) {
        const lens = new THREE.Mesh(lensGeo, lensMats[i]);
        lens.position.set(lensX[i], 7.42, sideZ * 0.246);
        if (sideZ < 0) lens.rotation.y = Math.PI;
        g.add(lens);
      }
    }

    this.group.add(g);

    // Linea di partenza a scacchi
    const checker = createCheckerTexture();
    const lineMat = new THREE.MeshStandardMaterial({
      map: checker,
      roughness: 0.7,
      polygonOffset: true,
      polygonOffsetFactor: -2,
    });
    const line = new THREE.Mesh(new THREE.PlaneGeometry(TRACK.HALF_WIDTH * 2, 2.3), lineMat);
    line.rotation.x = -Math.PI / 2;
    line.position.set(start.pos.x, start.pos.y + 0.026, start.pos.z);
    line.rotation.z = 0;
    const holder = new THREE.Group();
    holder.position.copy(start.pos);
    holder.position.y += 0.028;
    holder.quaternion.setFromAxisAngle(UP, start.yaw);
    line.position.set(0, 0, 0);
    line.rotation.set(-Math.PI / 2, 0, 0);
    holder.add(line);
    line.receiveShadow = true;
    this.group.add(holder);
  }

  frameAtU(u: number): TrackFrame {
    const n = this.samples.length;
    const f = wrap01(u) * n;
    const i0 = Math.floor(f) % n;
    const i1 = (i0 + 1) % n;
    const t = f - Math.floor(f);
    const a = this.samples[i0];
    const b = this.samples[i1];
    const pos = a.pos.clone().lerp(b.pos, t);
    const forward = a.forward.clone().lerp(b.forward, t).normalize();
    const right = new THREE.Vector3().crossVectors(UP, forward).normalize();
    const up = new THREE.Vector3().crossVectors(forward, right).normalize();
    const quaternion = new THREE.Quaternion().slerpQuaternions(a.quaternion, b.quaternion, t);
    return { pos, forward, right, up, quaternion, yaw: Math.atan2(forward.x, forward.z) };
  }

  /**
   * Trova il campione più vicino. Con hintIndex la ricerca resta locale,
   * così il passaggio sul cavalcavia non fa saltare il progresso all'altro ramo.
   */
  nearest(pos: THREE.Vector3, hintIndex?: number, window = 24): NearestSample {
    const n = this.samples.length;
    let bestIndex = 0;
    let bestScore = Infinity;
    let bestHoriz = Infinity;
    const test = (i: number) => {
      const s = this.samples[i];
      const dx = s.pos.x - pos.x;
      const dz = s.pos.z - pos.z;
      const dy = (s.pos.y - pos.y) * 0.85;
      const horiz = Math.hypot(dx, dz);
      const score = dx * dx + dz * dz + dy * dy;
      if (score < bestScore) {
        bestScore = score;
        bestIndex = i;
        bestHoriz = horiz;
      }
    };
    if (hintIndex === undefined) {
      for (let i = 0; i < n; i++) test(i);
    } else {
      for (let o = -window; o <= window; o++) test((hintIndex + o + n * 4) % n);
    }
    const sample = this.samples[bestIndex];
    return {
      index: bestIndex,
      u: sample.u,
      sample,
      distance: Math.sqrt(bestScore),
      horizontalDistance: bestHoriz,
    };
  }

  /** Progresso longitudinale interpolato [0,1) a partire da un indice noto. */
  refineU(pos: THREE.Vector3, nearest: NearestSample): number {
    const n = this.samples.length;
    let bestU = nearest.u;
    let bestScore = Infinity;
    for (let o = -1; o <= 1; o++) {
      const i0 = (nearest.index + o + n) % n;
      const i1 = (i0 + 1) % n;
      const a = this.samples[i0].pos;
      const b = this.samples[i1].pos;
      const abx = b.x - a.x;
      const aby = b.y - a.y;
      const abz = b.z - a.z;
      const len2 = abx * abx + aby * aby + abz * abz;
      let t = ((pos.x - a.x) * abx + (pos.y - a.y) * aby + (pos.z - a.z) * abz) / len2;
      t = clamp01(t);
      const px = a.x + abx * t;
      const py = a.y + aby * t;
      const pz = a.z + abz * t;
      const score = (pos.x - px) ** 2 + (pos.y - py) ** 2 + (pos.z - pz) ** 2;
      if (score < bestScore) {
        bestScore = score;
        bestU = wrap01((i0 + t) / n);
      }
    }
    return bestU;
  }

  /**
   * Quota approssimata del piano stradale vicino a una posizione, usata dalla telecamera.
   * referenceGroundY permette di ignorare il ramo del cavalcavia quando si è sotto:
   * vengono considerati solo i campioni coerenti con la quota di riferimento.
   */
  groundHeightNear(pos: THREE.Vector3, referenceGroundY?: number): number {
    let best = Infinity;
    let ground = 0;
    for (const s of this.samples) {
      if (referenceGroundY !== undefined && Math.abs(s.pos.y - referenceGroundY) > 1.35) continue;
      const d = Math.hypot(s.pos.x - pos.x, s.pos.z - pos.z);
      if (d < best) {
        best = d;
        ground = s.pos.y;
      }
    }
    if (best > TRACK.WALL_OFFSET + 3.5) return 0;
    return Math.max(0, ground);
  }

  /** Pozze e increspature: un'unica mesh trasparente, visibile solo con la pioggia. */
  private buildPuddles(): void {
    const rng = mulberry32(7411);
    const geos: THREE.BufferGeometry[] = [];
    const count = 44;
    for (let i = 0; i < count; i++) {
      const u = (i + rng() * 0.8) / count;
      const frame = this.frameAtU(u);
      const lateral = (rng() * 2 - 1) * (TRACK.HALF_WIDTH - 1.7);
      const width = 1.5 + rng() * 2.1;
      const length = 2.4 + rng() * 3.8;
      const geo = new THREE.PlaneGeometry(1, 1);
      geo.rotateX(-Math.PI / 2);
      geo.scale(width, 1, length);
      geo.rotateY(frame.yaw + (rng() - 0.5) * 0.35);
      const pos = frame.pos.clone().addScaledVector(frame.right, lateral);
      geo.translate(pos.x, 0.036 + (i % 5) * 0.0008, pos.z);
      geos.push(geo);
    }
    const merged = mergeGeometries(geos, false);
    for (const geo of geos) geo.dispose();
    if (!merged) throw new Error("Impossibile unire le pozze del tracciato");
    merged.computeBoundingSphere();

    this.puddleMat = new THREE.ShaderMaterial({
      uniforms: { uTime: { value: 0 } },
      vertexShader: PUDDLE_VERTEX,
      fragmentShader: PUDDLE_FRAGMENT,
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    this.puddleMesh = new THREE.Mesh(merged, this.puddleMat);
    this.puddleMesh.name = "puddles";
    this.puddleMesh.renderOrder = 1;
    this.puddleMesh.visible = false;
    this.group.add(this.puddleMesh);
  }

  /** Bagnato: asfalto più scuro e lucido, cordoli/guardrail riflettenti e pozze attive. */
  setWet(wet: boolean): void {
    if (this.wet === wet) return;
    this.wet = wet;
    const r = this.roadMat;
    r.color.setHex(wet ? 0x6b7583 : 0xc9ccd4);
    r.roughness = wet ? 0.28 : 0.92;
    r.metalness = wet ? 0.12 : 0.02;
    r.envMapIntensity = wet ? 1.25 : 1;

    this.lineMat.color.setHex(wet ? 0xb8bec6 : 0xe9e5dc);
    this.lineMat.roughness = wet ? 0.35 : 0.62;
    this.lineMat.envMapIntensity = wet ? 1.1 : 1;

    this.kerbMat.roughness = wet ? 0.36 : 0.7;
    this.kerbMat.envMapIntensity = wet ? 1.2 : 1;
    this.barrierMat.roughness = wet ? 0.44 : 0.68;
    this.barrierMat.envMapIntensity = wet ? 1.15 : 1;
    this.gravelMat.color.setHex(wet ? 0x8f8474 : 0xcbbda6);
    this.puddleMesh.visible = wet;
  }

  /** Avanza solo l'animazione delle increspature (tempo reale). */
  update(time: number): void {
    this.puddleMat.uniforms.uTime.value = time;
  }

  /** Accende il semaforo di partenza: rosso durante il countdown, verde al via. */
  setStartLights(state: StartLightState): void {
    const red = state === "red";
    const green = state === "green";
    if (this.startRedMat) {
      if (red) this.startRedMat.color.setRGB(2.6, 0.26, 0.14);
      else this.startRedMat.color.setHex(0x3a1414);
    }
    if (this.startGreenMat) {
      if (green) this.startGreenMat.color.setRGB(0.25, 2.4, 0.62);
      else this.startGreenMat.color.setHex(0x11301e);
    }
  }

  dispose(): void {
    this.scene.remove(this.group);
  }
}
