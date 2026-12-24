import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { clamp, clamp01, lerp, smoothstep } from "./math";
import { pipeGeo, placeGeo, softBlob, torusGeo } from "./car-geometry";
import type { GlassShardData } from "./fracture";
import { generateShards } from "./fracture";
import { createHeadlightProjectionTexture } from "./textures";
import { CAR_MODELS, type CarModelId } from "./car-models";
import {
  buildVariantCar,
  type BeamOptions,
  type MaterialStyle,
  type VariantKit,
} from "./car-variants";

export const CAR_COLORS = {
  paint: 0xd91f2c,
  carbon: 0x15171d,
  glass: 0x0a1420,
};

export type PanelZone = "front" | "left" | "right" | "rear" | "top";

export interface DeformablePanel {
  kind: "panel";
  id: string;
  label: string;
  zone: PanelZone;
  mesh: THREE.Mesh<THREE.BufferGeometry, THREE.Material>;
  geometry: THREE.BufferGeometry;
  restPositions: Float32Array;
  originalColors: Float32Array;
  accum: Float32Array;
  damage: Float32Array;
  health: number;
  detachable: boolean;
  detached: boolean;
  mass: number;
  dentRadius: number;
  maxDisplacement: number;
  toughness: number;
  detachThreshold: number;
  bbox: THREE.Box3;
  centroid: THREE.Vector3;
}

export interface SimplePart {
  kind: "part";
  id: string;
  label: string;
  zone: PanelZone;
  mesh: THREE.Mesh;
  restPositions: Float32Array;
  health: number;
  detached: boolean;
  mass: number;
  detachThreshold: number;
  bbox: THREE.Box3;
  centroid: THREE.Vector3;
}

export interface GlassPane {
  kind: "glass";
  id: string;
  label: string;
  zone: PanelZone;
  mesh: THREE.Mesh;
  geometry: THREE.BufferGeometry;
  restPositions: Float32Array;
  columns: number;
  rows: number;
  shards: GlassShardData[];
  health: number;
  shattered: boolean;
  shatterThreshold: number;
  bbox: THREE.Box3;
  centroid: THREE.Vector3;
}

export interface WheelVisual {
  root: THREE.Group;
  spin: THREE.Group;
  /** Scostamento laterale puramente visivo rispetto al punto di contatto del ray-cast. */
  outset: number;
}

export interface CarVisual {
  group: THREE.Group;
  panels: DeformablePanel[];
  parts: SimplePart[];
  glassPanes: GlassPane[];
  wheels: WheelVisual[];
  headlightBeams: THREE.Mesh;
  headlightBeamMaterial: THREE.MeshBasicMaterial;
  paint: THREE.MeshPhysicalMaterial;
  paintPlain: THREE.MeshPhysicalMaterial;
  lightRed: THREE.MeshStandardMaterial;
  lightWhite: THREE.MeshStandardMaterial;
  /** Scocca scura dietro le lenti: evita che il fanale emetta luce anche da dietro. */
  lightHousing: THREE.MeshStandardMaterial;
  glassMaterial: THREE.MeshPhysicalMaterial;
  shardMaterial: THREE.MeshPhysicalMaterial;
}

const WHITE = new THREE.Color(1, 1, 1);
const DARK_ACCENT = new THREE.Color(0.028, 0.031, 0.038);

function paintColor(out: THREE.Color, dark = 0): THREE.Color {
  return out.copy(WHITE).lerp(DARK_ACCENT, clamp01(dark));
}

// ─────────────────────────── Superfici parametriche ───────────────────────────

interface GridOptions {
  nu: number;
  nv: number;
  point: (u: number, v: number, out: THREE.Vector3) => void;
  outwardHint: THREE.Vector3;
  color?: (u: number, v: number, out: THREE.Color) => void;
}

/**
 * Crea una griglia (nu+1)x(nv+1) con uv, colori per vertice e attributo aDamage.
 * L'ordine dei vertici è: indice = i * (nv + 1) + j, con i lungo u e j lungo v.
 */
function buildGridGeometry(opts: GridOptions): THREE.BufferGeometry {
  const { nu, nv, point, outwardHint, color } = opts;
  const cols = nu + 1;
  const rows = nv + 1;
  const count = cols * rows;
  const positions = new Float32Array(count * 3);
  const uvs = new Float32Array(count * 2);
  const colors = new Float32Array(count * 3);
  const damage = new Float32Array(count);
  const indices: number[] = [];
  const p = new THREE.Vector3();
  const c = new THREE.Color();

  for (let i = 0; i < cols; i++) {
    const u = i / nu;
    for (let j = 0; j < rows; j++) {
      const v = j / nv;
      const idx = i * rows + j;
      point(u, v, p);
      positions[idx * 3] = p.x;
      positions[idx * 3 + 1] = p.y;
      positions[idx * 3 + 2] = p.z;
      uvs[idx * 2] = u;
      uvs[idx * 2 + 1] = v;
      if (color) color(u, v, c);
      else c.copy(WHITE);
      colors[idx * 3] = c.r;
      colors[idx * 3 + 1] = c.g;
      colors[idx * 3 + 2] = c.b;
    }
  }

  for (let i = 0; i < nu; i++) {
    for (let j = 0; j < nv; j++) {
      const a = i * rows + j;
      const b = (i + 1) * rows + j;
      const d = i * rows + (j + 1);
      const e = (i + 1) * rows + (j + 1);
      indices.push(a, b, e, a, e, d);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  geo.setAttribute("uv", new THREE.BufferAttribute(uvs, 2));
  geo.setAttribute("color", new THREE.BufferAttribute(colors, 3));
  geo.setAttribute("aDamage", new THREE.BufferAttribute(damage, 1));
  geo.setIndex(indices);
  geo.computeVertexNormals();

  // Orientamento: se la normale media è opposta al verso atteso, inverti le facce.
  const normals = geo.getAttribute("normal") as THREE.BufferAttribute;
  let dot = 0;
  for (let i = 0; i < count; i++) {
    dot += normals.getX(i) * outwardHint.x + normals.getY(i) * outwardHint.y + normals.getZ(i) * outwardHint.z;
  }
  if (dot < 0) {
    for (let k = 0; k < indices.length; k += 3) {
      const tmp = indices[k + 1];
      indices[k + 1] = indices[k + 2];
      indices[k + 2] = tmp;
    }
    geo.setIndex(indices);
    geo.computeVertexNormals();
  }
  return geo;
}

function createGlassGeometry(nu: number, nv: number, point: (u: number, v: number, out: THREE.Vector3) => void, hint: THREE.Vector3): THREE.BufferGeometry {
  const geo = buildGridGeometry({ nu, nv, point, outwardHint: hint });
  geo.deleteAttribute("color");
  geo.deleteAttribute("aDamage");
  return geo;
}

// ─────────────────────────── Profili della carrozzeria ───────────────────────────

const HOOD_Z0 = 0.66;
const HOOD_Z1 = 1.92;

function hoodHalf(z: number): number {
  const t = clamp01((z - HOOD_Z0) / (HOOD_Z1 - HOOD_Z0));
  return lerp(0.665, 0.565, smoothstep(0, 1, t)) + 0.055 * Math.sin(Math.PI * t);
}

function hoodCenterY(t: number): number {
  return lerp(0.158, 0.054, smoothstep(0, 1, t)) + 0.018 * Math.sin(Math.PI * t);
}

function hoodEdgeY(z: number): number {
  const t = clamp01((z - HOOD_Z0) / (HOOD_Z1 - HOOD_Z0));
  return hoodCenterY(t) - 0.06 * (1 - 0.3 * t) - 0.01;
}

function doorTopY(z: number): number {
  const v = clamp01((z + 0.64) / 1.3);
  return 0.25 - 0.085 * v;
}

function roofEdgeY(z: number): number {
  const vr = clamp01((z + 0.6) / 0.75);
  return 0.33 + 0.02 * Math.sin(Math.PI * vr);
}

function roofHalfWidth(z: number): number {
  const vr = clamp01((z + 0.6) / 0.75);
  return 0.535 + 0.095 * Math.sin(Math.PI * vr);
}

// ─────────────────────────── Materiali ───────────────────────────

function createMaterials(bodyPaint: number = CAR_COLORS.paint, style: MaterialStyle = {}) {
  const paint = new THREE.MeshPhysicalMaterial({
    color: bodyPaint,
    vertexColors: true,
    metalness: 0.48,
    roughness: 0.3,
    clearcoat: 1,
    clearcoatRoughness: 0.055,
    envMapIntensity: 1.1,
  });
  paint.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace(
        "#include <common>",
        `#include <common>
         attribute float aDamage;
         varying float vDamage;
         varying vec2 vDmgUv;`,
      )
      .replace(
        "#include <begin_vertex>",
        `#include <begin_vertex>
         vDamage = aDamage;
         vDmgUv = uv;`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <common>",
        `#include <common>
         varying float vDamage;
         varying vec2 vDmgUv;`,
      )
      .replace(
        "#include <color_fragment>",
        `#include <color_fragment>
         float dmg = smoothstep(0.08, 0.72, vDamage);
         // Graffi sottili e allungati, generati in coordinate uv senza texture.
         float band = floor(vDmgUv.y * 170.0);
         float colId = floor(vDmgUv.x * 24.0 + band * 0.37);
         float scratchNoise = fract(sin(colId * 12.9898 + band * 78.233) * 43758.5453);
         float streak = smoothstep(0.56, 0.84, scratchNoise);
         float gate = smoothstep(0.35, 0.7, fract(sin(colId * 3.17 + 1.7) * 9182.31));
         float scratch = streak * gate;
         vec3 primer = mix(vec3(0.05, 0.048, 0.047), vec3(0.27, 0.255, 0.23), scratch * 0.75);
         diffuseColor.rgb = mix(diffuseColor.rgb, primer, dmg * (0.68 + 0.32 * scratch));`,
      );
  };
  paint.customProgramCacheKey = () => "otto-paint-damage-v3";

  const paintPlain = new THREE.MeshPhysicalMaterial({
    color: bodyPaint,
    metalness: 0.48,
    roughness: 0.3,
    clearcoat: 1,
    clearcoatRoughness: 0.055,
    envMapIntensity: 1.1,
  });

  const carbon = new THREE.MeshStandardMaterial({
    color: CAR_COLORS.carbon,
    metalness: 0.35,
    roughness: 0.52,
  });
  const metal = new THREE.MeshStandardMaterial({
    color: 0x6a6e78,
    metalness: 0.88,
    roughness: 0.34,
  });
  const darkMetal = new THREE.MeshStandardMaterial({
    color: 0x252932,
    metalness: 0.7,
    roughness: 0.45,
  });
  const interior = new THREE.MeshStandardMaterial({
    color: 0x101218,
    roughness: 0.8,
    metalness: 0.08,
  });
  const tubMat = new THREE.MeshStandardMaterial({
    color: 0x2a2e37,
    roughness: 0.66,
    metalness: 0.36,
  });
  const seatMat = new THREE.MeshStandardMaterial({
    color: 0x4c1216,
    roughness: 0.85,
    metalness: 0.02,
  });
  const engineAccent = new THREE.MeshStandardMaterial({
    color: style.accentColor ?? 0xd8431a,
    roughness: 0.42,
    metalness: 0.35,
  });
  const rubber = new THREE.MeshStandardMaterial({
    color: 0x0c0d11,
    roughness: 0.94,
    metalness: 0.02,
  });
  const rimMat = new THREE.MeshStandardMaterial({
    color: style.rimColor ?? 0xd5deee,
    roughness: 0.22,
    metalness: 0.92,
    envMapIntensity: 1.25,
  });
  const rimBed = new THREE.MeshStandardMaterial({
    color: 0x0c0d11,
    roughness: 0.82,
    metalness: 0.2,
  });
  const glassMaterial = new THREE.MeshPhysicalMaterial({
    color: 0x2c5878,
    metalness: 0.55,
    roughness: 0.05,
    clearcoat: 1,
    clearcoatRoughness: 0.025,
    transparent: true,
    opacity: 0.66,
    side: THREE.DoubleSide,
    depthWrite: false,
    envMapIntensity: 2.3,
  });
  const shardMaterial = new THREE.MeshPhysicalMaterial({
    color: 0xa9d8ef,
    metalness: 0.15,
    roughness: 0.06,
    clearcoat: 1,
    transparent: true,
    opacity: 0.72,
    side: THREE.DoubleSide,
    depthWrite: false,
    envMapIntensity: 2.2,
  });
  const lightWhite = new THREE.MeshStandardMaterial({
    color: 0xfff5df,
    emissive: 0xffe8bd,
    // Di giorno i fari restano spenti; notte e pioggia li accendono da Car.setHeadlights().
    emissiveIntensity: 0.12,
    roughness: 0.25,
    metalness: 0.1,
  });
  const lightRed = new THREE.MeshStandardMaterial({
    color: 0xd90c16,
    emissive: 0xff0a0a,
    emissiveIntensity: 1.15,
    roughness: 0.3,
    metalness: 0.1,
  });
  const headlightBeamMaterial = getHeadlightBeamMaterial();
  const lightHousing = getLightHousingMaterial();
  const archMat = new THREE.MeshStandardMaterial({
    color: 0x08090c,
    roughness: 0.95,
    side: THREE.DoubleSide,
  });

  return {
    paint,
    paintPlain,
    carbon,
    metal,
    darkMetal,
    interior,
    tubMat,
    seatMat,
    engineAccent,
    rubber,
    rimMat,
    rimBed,
    glassMaterial,
    shardMaterial,
    lightWhite,
    lightRed,
    lightHousing,
    headlightBeamMaterial,
    archMat,
  };
}

function makePanel(
  id: string,
  label: string,
  zone: PanelZone,
  geo: THREE.BufferGeometry,
  material: THREE.Material,
  params: {
    detachable?: boolean;
    mass: number;
    dentRadius: number;
    maxDisplacement: number;
    toughness: number;
    detachThreshold: number;
  },
): DeformablePanel {
  const posArr = geo.getAttribute("position").array as Float32Array;
  const rest = new Float32Array(posArr);
  const colors = geo.getAttribute("color").array as Float32Array;
  const originalColors = new Float32Array(colors);
  const damage = geo.getAttribute("aDamage").array as Float32Array;
  const mesh = new THREE.Mesh(geo, material);
  mesh.name = `panel-${id}`;
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  geo.computeBoundingBox();
  const bbox = geo.boundingBox!.clone();
  const centroid = bbox.getCenter(new THREE.Vector3());
  return {
    kind: "panel",
    id,
    label,
    zone,
    mesh,
    geometry: geo,
    restPositions: rest,
    originalColors,
    accum: new Float32Array(rest.length / 3),
    damage,
    health: 1,
    detachable: params.detachable ?? true,
    detached: false,
    mass: params.mass,
    dentRadius: params.dentRadius,
    maxDisplacement: params.maxDisplacement,
    toughness: params.toughness,
    detachThreshold: params.detachThreshold,
    bbox,
    centroid,
  };
}

function makeGlassPane(
  id: string,
  label: string,
  zone: PanelZone,
  geo: THREE.BufferGeometry,
  columns: number,
  rows: number,
  material: THREE.Material,
  shatterThreshold: number,
): GlassPane {
  const posArr = geo.getAttribute("position").array as Float32Array;
  const rest = new Float32Array(posArr);
  const shards = generateShards(rest, columns, rows);
  const mesh = new THREE.Mesh(geo, material);
  mesh.name = `glass-${id}`;
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  mesh.renderOrder = 2;
  geo.computeBoundingBox();
  const bbox = geo.boundingBox!.clone();
  return {
    kind: "glass",
    id,
    label,
    zone,
    mesh,
    geometry: geo,
    restPositions: rest,
    columns,
    rows,
    shards,
    health: 1,
    shattered: false,
    shatterThreshold,
    bbox,
    centroid: bbox.getCenter(new THREE.Vector3()),
  };
}

let sharedLightHousingMat: THREE.MeshStandardMaterial | null = null;

/** Scocca scura condivisa dietro le lenti dei fanali (non va eliminata per auto). */
function getLightHousingMaterial(): THREE.MeshStandardMaterial {
  if (!sharedLightHousingMat) {
    sharedLightHousingMat = new THREE.MeshStandardMaterial({
      color: 0x101218,
      roughness: 0.52,
      metalness: 0.35,
      envMapIntensity: 0.4,
    });
  }
  return sharedLightHousingMat;
}

/**
 * Divide le facce di un fanale in due gruppi: solo quelle rivolte verso l'esterno
 * (+Z per i fari anteriori, -Z per i posteriori) restano lente emissiva, le altre
 * diventano la scocca scura di copertura. Così il fanale non si accende da dietro.
 */
function splitLightFaces(geo: THREE.BufferGeometry, outwardZ: 1 | -1): THREE.BufferGeometry {
  const source = geo.index ? geo.toNonIndexed() : geo.clone();
  const pos = source.getAttribute("position");
  const norm = source.getAttribute("normal");
  const uv = source.getAttribute("uv");
  const triCount = Math.floor(pos.count / 3);
  const lens: number[] = [];
  const housing: number[] = [];
  for (let t = 0; t < triCount; t++) {
    const i0 = t * 3;
    const ax = pos.getX(i0), ay = pos.getY(i0), az = pos.getZ(i0);
    const ux = pos.getX(i0 + 1) - ax, uy = pos.getY(i0 + 1) - ay, uz = pos.getZ(i0 + 1) - az;
    const vx = pos.getX(i0 + 2) - ax, vy = pos.getY(i0 + 2) - ay, vz = pos.getZ(i0 + 2) - az;
    const nz = ux * vy - uy * vx;
    const len = Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, nz);
    const faceZ = len > 1e-8 ? nz / len : 0;
    (faceZ * outwardZ >= 0.2 ? lens : housing).push(t);
  }

  const posArr = new Float32Array(triCount * 9);
  const normArr = norm ? new Float32Array(triCount * 9) : null;
  const uvArr = uv ? new Float32Array(triCount * 6) : null;
  const order = lens.concat(housing);
  for (let o = 0; o < order.length; o++) {
    const t = order[o];
    for (let k = 0; k < 3; k++) {
      const src = t * 3 + k;
      const dst = o * 3 + k;
      posArr[dst * 3] = pos.getX(src);
      posArr[dst * 3 + 1] = pos.getY(src);
      posArr[dst * 3 + 2] = pos.getZ(src);
      if (norm && normArr) {
        normArr[dst * 3] = norm.getX(src);
        normArr[dst * 3 + 1] = norm.getY(src);
        normArr[dst * 3 + 2] = norm.getZ(src);
      }
      if (uv && uvArr) {
        uvArr[dst * 2] = uv.getX(src);
        uvArr[dst * 2 + 1] = uv.getY(src);
      }
    }
  }

  const out = new THREE.BufferGeometry();
  out.setAttribute("position", new THREE.BufferAttribute(posArr, 3));
  if (normArr) out.setAttribute("normal", new THREE.BufferAttribute(normArr, 3));
  else out.computeVertexNormals();
  if (uvArr) out.setAttribute("uv", new THREE.BufferAttribute(uvArr, 2));
  if (lens.length > 0) out.addGroup(0, lens.length * 3, 0);
  if (housing.length > 0) out.addGroup(lens.length * 3, housing.length * 3, 1);
  source.dispose();
  return out;
}

function makeSimplePart(
  id: string,
  label: string,
  zone: PanelZone,
  geo: THREE.BufferGeometry,
  material: THREE.Material,
  mass: number,
  detachThreshold: number,
): SimplePart {
  let meshMaterial: THREE.Material | THREE.Material[] = material;
  if ((id.startsWith("headlight-") || id.startsWith("taillight-")) && (zone === "front" || zone === "rear")) {
    const split = splitLightFaces(geo, zone === "front" ? 1 : -1);
    geo.dispose();
    geo = split;
    meshMaterial = [material, getLightHousingMaterial()];
  }
  geo.computeBoundingBox();
  const bbox = geo.boundingBox!.clone();
  const centroid = bbox.getCenter(new THREE.Vector3());
  geo.translate(-centroid.x, -centroid.y, -centroid.z);
  // Le posizioni di riposo sono relative al baricentro del pezzo.
  const rest = new Float32Array(geo.getAttribute("position").array as Float32Array);
  const mesh = new THREE.Mesh(geo, meshMaterial);
  mesh.name = `part-${id}`;
  mesh.position.copy(centroid);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return {
    kind: "part",
    id,
    label,
    zone,
    mesh,
    restPositions: rest,
    health: 1,
    detached: false,
    mass,
    detachThreshold,
    bbox,
    centroid,
  };
}

/** Unisce più primitive (già trasformate) in un'unica geometria. */
function merge(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const merged = mergeGeometries(parts, false);
  if (!merged) throw new Error("Impossibile unire le geometrie del veicolo");
  merged.computeBoundingBox();
  merged.computeBoundingSphere();
  return merged;
}

function boxGeo(w: number, h: number, d: number, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0): THREE.BufferGeometry {
  const g = new THREE.BoxGeometry(w, h, d);
  if (rx || ry || rz) g.applyMatrix4(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(rx, ry, rz)));
  g.translate(x, y, z);
  return g;
}

function cylinderGeo(
  radiusTop: number,
  radiusBottom: number,
  height: number,
  segments: number,
  x = 0,
  y = 0,
  z = 0,
  rx = 0,
  ry = 0,
  rz = 0,
): THREE.BufferGeometry {
  const g = new THREE.CylinderGeometry(radiusTop, radiusBottom, height, segments);
  if (rx || ry || rz) g.applyMatrix4(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(rx, ry, rz)));
  g.translate(x, y, z);
  return g;
}

/** Trave scatolare orientata tra due punti nello spazio locale dell'auto. */
function beamGeometry(a: THREE.Vector3, b: THREE.Vector3, w: number, h: number): THREE.BufferGeometry {
  const dir = b.clone().sub(a);
  const len = dir.length();
  const mid = a.clone().add(b).multiplyScalar(0.5);
  const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), dir.normalize());
  const m = new THREE.Matrix4().compose(mid, q, new THREE.Vector3(1, 1, 1));
  const g = new THREE.BoxGeometry(w, h, len + 0.02);
  g.applyMatrix4(m);
  return g;
}

let sharedHeadlightMat: THREE.MeshBasicMaterial | null = null;

/** Materiale unico per tutti i fari: proiezione a ventaglio condivisa, niente luci reali. */
function getHeadlightBeamMaterial(): THREE.MeshBasicMaterial {
  if (!sharedHeadlightMat) {
    sharedHeadlightMat = new THREE.MeshBasicMaterial({
      map: createHeadlightProjectionTexture(),
      transparent: true,
      opacity: 0.55,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      toneMapped: false,
      fog: false,
      polygonOffset: true,
      polygonOffsetFactor: -3,
      polygonOffsetUnits: -3,
    });
  }
  return sharedHeadlightMat;
}

/**
 * Proiezione a terra dei fari anteriori: due ventagli uniti in un'unica mesh.
 * Ogni ventaglio parte dal paraurti, si allarga e sfuma in lontananza; i due
 * fasci si sovrappongono al centro formando una chiazza continua davanti all'auto.
 * La mesh è ancorata al piano stradale in coordinate mondo da Car (segue posizione
 * e yaw, non beccheggio/rollio): frenate e rollii non la fanno sparire sotto strada.
 * Il trapezio è suddiviso in strisce lungo z: con soli due triangoli l'interpolazione
 * affine delle uv sposterebbe il fascio verso destra.
 */
function buildHeadlightBeamGeometry(opts: BeamOptions = {}): THREE.BufferGeometry {
  const positions: number[] = [];
  const uvs: number[] = [];
  const addVertex = (x: number, y: number, z: number, u: number, v: number) => {
    positions.push(x, y, z);
    uvs.push(u, v);
  };

  const zNear = opts.zNear ?? 1.95;
  const zFar = opts.zFar ?? 16.0;
  // Fascio notturno più ampio: stesso numero di draw call e nessuna luce extra.
  const BEAM_WIDTH_SCALE = 1.3;
  const halfNear = (opts.halfNear ?? 0.8) * BEAM_WIDTH_SCALE;
  const halfFar = (opts.halfFar ?? 2.75) * BEAM_WIDTH_SCALE;
  const center = opts.cx ?? 0.72;
  const rows = 16;
  for (const side of [-1, 1] as const) {
    const cx = side * center;
    for (let r = 0; r < rows; r++) {
      const t0 = r / rows;
      const t1 = (r + 1) / rows;
      const z0 = lerp(zNear, zFar, t0);
      const z1 = lerp(zNear, zFar, t1);
      const h0 = lerp(halfNear, halfFar, t0);
      const h1 = lerp(halfNear, halfFar, t1);
      addVertex(cx - h0, 0, z0, 0, t0);
      addVertex(cx - h1, 0, z1, 0, t1);
      addVertex(cx + h0, 0, z0, 1, t0);
      addVertex(cx + h0, 0, z0, 1, t0);
      addVertex(cx - h1, 0, z1, 0, t1);
      addVertex(cx + h1, 0, z1, 1, t1);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  geo.computeBoundingSphere();
  return geo;
}

// ─────────────────────────── Dettagli della coupé originale ───────────────────────────

type OriginalMaterials = ReturnType<typeof createMaterials>;
type AddOriginalStatic = (geo: THREE.BufferGeometry, mat: THREE.Material, castShadow?: boolean) => void;

/** Altezza del parabrezza originale (stessa formula della griglia vetro). */
function originalWindshieldY(z: number, x: number): number {
  const v = clamp01((0.64 - z) / 0.48);
  const hw = Math.max(0.06, lerp(0.675, 0.535, v) - 0.012 * Math.sin(Math.PI * v));
  const uc = clamp01(Math.abs(x) / hw) * Math.sign(x || 1);
  return lerp(0.146, 0.397, v) + 0.01 * Math.sin(Math.PI * v) * (1 - uc * uc);
}

/** Quota interna del cielo dell'abitacolo della coupé (tetto o lunotto). */
function originalCabinCeilingY(z: number, x: number): number {
  if (z > 0.15) return originalWindshieldY(z, x) - 0.018;
  if (z >= -0.6) {
    const v = clamp01((z + 0.6) / 0.75);
    const centerY = lerp(0.386, 0.398, v) + 0.118 * Math.pow(Math.max(0, Math.sin(Math.PI * v)), 0.8);
    const edgeY = 0.33 + 0.02 * Math.sin(Math.PI * v);
    const hw = roofHalfWidth(z) + 0.035 * Math.sin(Math.PI * v);
    const uc = clamp01(Math.abs(x) / Math.max(0.08, hw));
    return edgeY + (centerY - edgeY) * (1 - Math.pow(uc, 2.15)) - 0.018;
  }
  const t = clamp01((-0.6 - z) / 0.4);
  const roofAtRear = 0.33 + (0.386 - 0.33) * (1 - Math.pow(clamp01(Math.abs(x) / 0.535), 2.15));
  const hwBase = 0.58;
  const ucBase = clamp01(Math.abs(x) / hwBase);
  const glassBase = 0.27;
  return lerp(roofAtRear, glassBase, t) - 0.006 * Math.sin(Math.PI * t) * (1 - ucBase * ucBase) - 0.018;
}

/** Pianale, trasmissione, sospensioni, serbatoio e scarichi della coupé originale. */
function addOriginalUnderbody(addStatic: AddOriginalStatic, mats: OriginalMaterials): void {
  const v3 = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
  const pipeY = -0.34;
  addStatic(boxGeo(1.38, 0.035, 3.55, 0, -0.327, 0), mats.darkMetal, false);
  for (const side of [-1, 1]) {
    addStatic(boxGeo(0.055, 0.045, 3.62, side * 0.38, -0.338, 0), mats.darkMetal, false);
    addStatic(pipeGeo(v3(side * 0.08, pipeY + 0.04, -1.3), v3(side * 0.72, pipeY + 0.04, -1.3), 0.026), mats.darkMetal, false);
    addStatic(pipeGeo(v3(side * 0.38, pipeY + 0.01, 1.52), v3(side * 0.72, pipeY + 0.01, 1.34), 0.024), mats.darkMetal, false);
    addStatic(pipeGeo(v3(side * 0.38, pipeY + 0.01, -1.52), v3(side * 0.72, pipeY + 0.01, -1.3), 0.024), mats.darkMetal, false);
    addStatic(boxGeo(0.24, 0.085, 0.32, side * 0.29, pipeY + 0.005, -1.74), mats.darkMetal, false);
    addStatic(pipeGeo(v3(side * 0.29, pipeY + 0.005, -1.9), v3(side * 0.42, -0.26, -2.13), 0.026), mats.metal, false);
  }
  addStatic(boxGeo(0.8, 0.1, 0.42, 0, -0.335, -0.55), mats.tubMat);
  addStatic(pipeGeo(v3(0, -0.338, 0.24), v3(0, -0.3, -1.3), 0.032), mats.metal, false);
  addStatic(softBlob(0.11, 0.1, 0.13, 0, -0.3, -1.3, 0, 0, 0, 6, 4), mats.darkMetal, false);
}

/** Motore posteriore, vano motore e raffreddamento anteriore della coupé originale. */
function addOriginalMechanical(addStatic: AddOriginalStatic, mats: OriginalMaterials): void {
  const v3 = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
  // Il punto più basso del coperchio motore limita l'ingombro di teste e plenum.
  const top = 0.259;
  const zE = -1.37;
  const W = 0.64;
  const L = 0.58;

  addStatic(boxGeo(W * 0.7, 0.18, L * 0.94, 0, top - 0.27, zE), mats.darkMetal, false);
  addStatic(boxGeo(W * 0.54, 0.07, L * 0.76, 0, top - 0.365, zE), mats.darkMetal, false);
  for (const side of [-1, 1]) {
    addStatic(boxGeo(W * 0.31, 0.055, L * 0.9, side * W * 0.25, top - 0.057, zE), mats.engineAccent, false);
    // Un condotto e due scarichi per lato: il resto del vano resta leggero.
    addStatic(cylinderGeo(0.026, 0.026, 0.11, 6, side * W * 0.11, top - 0.1, zE, 0, 0, side * -1.15), mats.metal, false);
    addStatic(pipeGeo(v3(side * W * 0.36, top - 0.11, zE - 0.1), v3(side * W * 0.46, top - 0.24, zE - 0.15), 0.022), mats.metal, false);
    addStatic(pipeGeo(v3(side * W * 0.36, top - 0.11, zE + 0.1), v3(side * W * 0.46, top - 0.24, zE + 0.05), 0.022), mats.metal, false);
    addStatic(cylinderGeo(0.085, 0.09, 0.14, 6, side * W * 0.6, top - 0.095, zE + 0.04), mats.darkMetal, false);
    addStatic(boxGeo(0.05, 0.06, 0.62, side * W * 0.58, top - 0.33, zE), mats.darkMetal, false);
  }
  addStatic(boxGeo(0.17, 0.065, L * 0.72, 0, top - 0.047, zE), mats.metal, false);
  addStatic(cylinderGeo(0.028, 0.028, 0.024, 6, -W * 0.31, top - 0.026, zE + L * 0.28), mats.engineAccent, false);

  // Ventola sul fronte del vano motore: anello, mozzo e due pale incrociate.
  const zFan = -1.045;
  const yFan = top - 0.17;
  addStatic(torusGeo(0.085, 0.015, 0, yFan, zFan), mats.darkMetal, false);
  addStatic(cylinderGeo(0.035, 0.035, 0.03, 6, 0, yFan, zFan + 0.025, Math.PI / 2, 0, 0), mats.metal, false);
  addStatic(boxGeo(0.02, 0.15, 0.011, 0, yFan, zFan + 0.012), mats.carbon);
  addStatic(placeGeo(new THREE.BoxGeometry(0.02, 0.15, 0.011), 0, yFan, zFan + 0.012, 0, 0, Math.PI / 2), mats.carbon);

  // Vano anteriore: radiatore ribassato, ventola, torrette e batteria.
  addStatic(boxGeo(0.92, 0.25, 0.06, 0, -0.092, 1.56, 0.18, 0, 0), mats.darkMetal, false);
  addStatic(torusGeo(0.095, 0.016, 0, -0.075, 1.5), mats.darkMetal, false);
  addStatic(cylinderGeo(0.036, 0.036, 0.03, 6, 0, -0.075, 1.53, Math.PI / 2, 0, 0), mats.metal, false);
  addStatic(boxGeo(0.022, 0.165, 0.012, 0, -0.075, 1.515), mats.carbon);
  addStatic(placeGeo(new THREE.BoxGeometry(0.022, 0.165, 0.012), 0, -0.075, 1.515, 0, 0, Math.PI / 2), mats.carbon);
  for (const side of [-1, 1]) {
    addStatic(cylinderGeo(0.09, 0.095, 0.16, 6, side * 0.48, -0.045, 1.31), mats.darkMetal, false);
    addStatic(boxGeo(0.05, 0.06, 1.05, side * 0.44, -0.22, 1.32), mats.darkMetal, false);
  }
  addStatic(boxGeo(0.2, 0.135, 0.26, 0.34, -0.035, 1.04), mats.carbon);
  addStatic(cylinderGeo(0.028, 0.028, 0.026, 6, -0.32, 0.01, 1.18), mats.engineAccent, false);
}

/** Abitacolo della coupé: sedili sportivi, plancia, strumenti, console, volante e portiere. */
function addOriginalInterior(addStatic: AddOriginalStatic, mats: OriginalMaterials): void {
  const zDash = 0.43;
  const dashTop = Math.min(0.19, originalWindshieldY(zDash, 0) - 0.085);
  const halfDash = 0.7;
  const zSeat = -0.32;
  const seatShoulder = doorTopY(zSeat) + 0.013;
  const seatX = 0.34;
  const seatW = 0.42;
  const cushionCenterY = seatShoulder - 0.127;
  const backBottom = seatShoulder - 0.155;
  const floorTop = 0.055;

  // Pavimento e plancia, con bocchette e fascia in metallo.
  addStatic(boxGeo(1.44, 0.035, 1.29, 0, floorTop - 0.0175, -0.195), mats.interior, false);
  addStatic(boxGeo(halfDash * 2, 0.105, 0.2, 0, dashTop - 0.05, zDash), mats.interior, false);
  addStatic(boxGeo(halfDash * 2 - 0.08, 0.05, 0.16, 0, dashTop + 0.01, zDash + 0.02), mats.interior, false);
  addStatic(boxGeo(halfDash * 2 - 0.08, 0.016, 0.012, 0, dashTop - 0.02, zDash - 0.104), mats.metal, false);
  for (const side of [-1, 1]) {
    addStatic(boxGeo(0.075, 0.032, 0.02, side * (halfDash - 0.15), dashTop - 0.006, zDash - 0.1), mats.darkMetal, false);
  }

  // Strumentazione: palpebra, due quadranti e aghi.
  addStatic(boxGeo(0.36, 0.09, 0.16, -seatX, dashTop + 0.035, zDash + 0.004), mats.interior, false);
  for (const dx of [-0.055, 0.055]) {
    const gx = -seatX + dx;
    addStatic(cylinderGeo(0.052, 0.052, 0.014, 6, gx, dashTop + 0.02, zDash - 0.092, Math.PI / 2, 0, 0), mats.metal, false);
    addStatic(boxGeo(0.006, 0.034, 0.006, gx, dashTop + 0.028, zDash - 0.107, 0, 0, dx > 0 ? -0.6 : 0.5), mats.engineAccent, false);
  }

  // Consolle centrale con schermo e prese d'aria.
  addStatic(boxGeo(0.24, 0.15, 0.1, 0, dashTop - 0.04, zDash - 0.1), mats.interior, false);
  addStatic(boxGeo(0.19, 0.088, 0.012, 0, dashTop + 0.008, zDash - 0.151), mats.metal, false);
  addStatic(boxGeo(0.165, 0.067, 0.014, 0, dashTop + 0.008, zDash - 0.157), mats.carbon);
  for (const dx of [-0.07, 0.07]) {
    addStatic(boxGeo(0.055, 0.032, 0.014, dx, dashTop - 0.06, zDash - 0.153), mats.darkMetal, false);
  }

  // Volante a tre razze con piantone.
  const wheelZ = zDash - 0.145;
  const wheelY = Math.max(dashTop - 0.015, seatShoulder - 0.005);
  const wheelR = 0.1;
  const tilt = -0.38;
  addStatic(placeGeo(new THREE.TorusGeometry(wheelR, 0.018, 4, 12), -seatX, wheelY, wheelZ, tilt), mats.interior, false);
  for (const ang of [0, Math.PI, -Math.PI / 2]) {
    const spoke = new THREE.BoxGeometry(0.028, wheelR * 0.9, 0.02);
    placeGeo(spoke, 0, wheelR * 0.5, 0, 0, 0, ang - Math.PI / 2);
    placeGeo(spoke, -seatX, wheelY, wheelZ, tilt);
    addStatic(spoke, mats.darkMetal, false);
  }
  addStatic(placeGeo(new THREE.CylinderGeometry(0.042, 0.042, 0.036, 6), -seatX, wheelY, wheelZ, Math.PI / 2 + tilt), mats.darkMetal, false);
  addStatic(pipeGeo(new THREE.Vector3(-seatX, wheelY, wheelZ + 0.015), new THREE.Vector3(-seatX, dashTop - 0.022, zDash + 0.02), 0.024), mats.darkMetal, false);

  // Tunnel centrale, appoggiabraccia e leva del cambio.
  const consoleFront = zDash - 0.105;
  const consoleRear = zSeat + 0.12;
  const consoleLen = consoleFront - consoleRear;
  const consoleZ = (consoleFront + consoleRear) / 2;
  const consoleBodyTop = seatShoulder - 0.085;
  const consoleH = consoleBodyTop - floorTop;
  addStatic(boxGeo(0.19, consoleH, consoleLen, 0, floorTop + consoleH / 2, consoleZ), mats.interior, false);
  addStatic(boxGeo(0.035, 0.01, consoleLen * 0.82, 0, consoleBodyTop + 0.003, consoleZ), mats.metal, false);
  const armLen = Math.min(0.36, consoleLen * 0.46);
  const armZ = lerp(consoleRear, consoleFront, 0.34);
  addStatic(boxGeo(0.19, 0.05, armLen, 0, seatShoulder - 0.06, armZ), mats.interior, false);
  const zShift = consoleFront - Math.min(0.26, consoleLen * 0.45);
  addStatic(boxGeo(0.1, 0.03, 0.16, 0, consoleBodyTop + 0.012, zShift), mats.darkMetal, false);
  addStatic(cylinderGeo(0.022, 0.022, 0.07, 5, 0, consoleBodyTop + 0.05, zShift, -0.18, 0, 0), mats.metal, false);
  addStatic(boxGeo(0.06, 0.055, 0.06, 0, consoleBodyTop + 0.105, zShift - 0.012), mats.interior, false);

  // Pannelli interni delle portiere: rivestimento, inserto e bracciolo.
  const cardBottom = floorTop + 0.02;
  const cardTop = doorTopY(0) - 0.004;
  const cardH = cardTop - cardBottom;
  for (const side of [-1, 1] as const) {
    addStatic(boxGeo(0.035, cardH, 1.2, side * 0.838, cardBottom + cardH / 2, 0), mats.interior, false);
    addStatic(boxGeo(0.012, cardH * 0.46, 0.66, side * 0.815, cardBottom + cardH * 0.62, 0), mats.seatMat, false);
    const armZ2 = clamp(zSeat + 0.1, -0.44, 0.44);
    addStatic(boxGeo(0.075, 0.04, 0.46, side * 0.8, cardBottom + cardH * 0.55, armZ2), mats.seatMat, false);
  }

  // Sedili sportivi anteriori: telaio, cuscino, schienale e poggiatesta.
  const roofTop = originalCabinCeilingY(zSeat - 0.07, seatX);
  const backH = clamp(roofTop - backBottom - 0.058, 0.22, 0.56);
  const recline = -0.21;
  const zCush = zSeat + 0.19;
  for (const side of [-1, 1] as const) {
    const sx = side * seatX;
    addStatic(boxGeo(seatW * 0.82, 0.04, 0.44, sx, floorTop + 0.052, zCush), mats.darkMetal, false);
    addStatic(softBlob(seatW * 0.4, 0.045, 0.21, sx, cushionCenterY, zCush), mats.seatMat, false);
    const backParts: { geo: THREE.BufferGeometry; mat: THREE.Material }[] = [
      { geo: softBlob(seatW * 0.41, backH * 0.52, 0.065, 0, backH * 0.49, 0.015), mat: mats.seatMat },
      { geo: boxGeo(seatW * 0.36, 0.11, 0.085, 0, backH - 0.005, 0.012), mat: mats.seatMat },
      { geo: boxGeo(seatW * 0.74, backH * 0.82, 0.035, 0, backH * 0.46, -0.052), mat: mats.darkMetal },
    ];
    for (const part of backParts) {
      placeGeo(part.geo, sx, backBottom, zSeat + 0.01, recline);
      addStatic(part.geo, part.mat, false);
    }
  }

  // Mensola posteriore sotto il lunotto.
  addStatic(boxGeo(1.1, 0.035, 0.28, 0, 0.168, -0.64), mats.interior, false);
}

/** Tergicristalli, cornice vetri, maniglie, griglia, tappo e pinna della coupé originale. */
function addOriginalExteriorTrim(addStatic: AddOriginalStatic, mats: OriginalMaterials): void {
  const v3 = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
  for (const side of [-1, 1] as const) {
    addStatic(
      beamGeometry(
        v3(side * 0.36, originalWindshieldY(0.605, side * 0.36) + 0.013, 0.605),
        v3(side * 0.06, originalWindshieldY(0.49, side * 0.06) + 0.013, 0.49),
        0.022,
        0.016,
      ),
      mats.darkMetal,
      false,
    );
  }
  for (const side of [-1, 1] as const) {
    const trim: THREE.BufferGeometry[] = [];
    for (let k = 0; k < 2; k++) {
      const za = lerp(-0.58, 0.47, k / 2);
      const zb = lerp(-0.58, 0.47, (k + 1) / 2);
      trim.push(
        beamGeometry(
          v3(side * 0.866, doorTopY(za) + 0.02, za),
          v3(side * 0.866, doorTopY(zb) + 0.02, zb),
          0.028,
          0.022,
        ),
      );
    }
    addStatic(merge(trim), mats.carbon, true);

    // Maniglia porta.
    addStatic(boxGeo(0.028, 0.034, 0.14, side * 0.937, 0.098, 0.228), mats.carbon);
  }
  // Tappo serbatoio sul fianco destro.
  addStatic(cylinderGeo(0.052, 0.052, 0.012, 8, 0.986, 0.05, -1.08, 0, 0, Math.PI / 2), mats.metal, false);
  // Pinna antenna sul tetto.
  addStatic(softBlob(0.032, 0.042, 0.085, 0, 0.49, -0.48, -0.25, 0, 0, 6, 4), mats.carbon);
  // Griglia anteriore a lamelle e cornici dei fari.
  for (const y of [-0.15, -0.19, -0.23]) {
    addStatic(boxGeo(0.34, 0.018, 0.02, 0, y, 2.262), mats.metal, false);
  }
  for (const side of [-1, 1] as const) {
    addStatic(boxGeo(0.35, 0.03, 0.215, side * 0.725, 0.12, 1.775, -0.3, side * 0.36, side * -0.1), mats.carbon);
  }
}

// ─────────────────────────── Costruzione auto ───────────────────────────

function createOriginalCarVisual(bodyPaint: number = CAR_COLORS.paint): CarVisual {
  const mats = createMaterials(bodyPaint);
  const group = new THREE.Group();
  group.name = "car";

  const panels: DeformablePanel[] = [];
  const parts: SimplePart[] = [];
  const glassPanes: GlassPane[] = [];

  const tmpP = new THREE.Vector3();

  // ── Cofano ──
  const hood = makePanel(
    "hood",
    "Cofano",
    "front",
    buildGridGeometry({
      nu: 24,
      nv: 30,
      point: (u, v, out) => {
        const x = (u * 2 - 1) * hoodHalf(lerp(HOOD_Z0, HOOD_Z1, v));
        const z = lerp(HOOD_Z0, HOOD_Z1, v);
        const cx = x / hoodHalf(z);
        const y =
          hoodCenterY(v) -
          0.05 * cx * cx * (1 - 0.3 * v) -
          0.01 * Math.pow(Math.abs(cx), 4) +
          // due prese d'aria appena accennate
          0.0;
        out.set(x, y, z);
      },
      outwardHint: new THREE.Vector3(0, 1, 0.1),
    }),
    mats.paint,
    { mass: 11, dentRadius: 0.52, maxDisplacement: 0.2, toughness: 0.95, detachThreshold: 3.4 },
  );
  panels.push(hood);

  // ── Paraurti anteriore ──
  const frontBumper = makePanel(
    "frontBumper",
    "Paraurti anteriore",
    "front",
    buildGridGeometry({
      nu: 36,
      nv: 18,
      point: (u, v, out) => {
        const a = (u * 2 - 1) * 1.12;
        const cxa = Math.abs(u * 2 - 1);
        const bulge = Math.sin(Math.PI * v * 0.85);
        const zSeam = 1.92 - 0.018 * ((1 - Math.cos(a)) / (1 - Math.cos(1.12)));
        const z = zSeam + 0.37 * Math.cos(a * 0.94) * bulge - 0.02 * v;
        const x = 0.945 * Math.sin(a) * (0.9 + 0.1 * Math.sin(Math.PI * v));
        const topY = lerp(0.055, 0.118, Math.pow(cxa, 1.5));
        const y = lerp(topY, -0.315, v) + 0.014 * Math.sin(Math.PI * v) * (1 - cxa);
        out.set(x, y, z);
      },
      outwardHint: new THREE.Vector3(0, 0.2, 1),
      color: (u, v, out) => {
        const cx = Math.abs(u * 2 - 1);
        let dark = 0;
        if (cx < 0.255 && v > 0.54) dark = 1;
        if (cx > 0.55 && cx < 0.87 && v > 0.45 && v < 0.86) dark = 1;
        if (v > 0.91) dark = 0.95;
        paintColor(out, dark);
      },
    }),
    mats.paint,
    { mass: 8, dentRadius: 0.55, maxDisplacement: 0.22, toughness: 0.85, detachThreshold: 2.9 },
  );
  panels.push(frontBumper);

  // ── Parafanghi anteriori ──
  for (const side of [-1, 1] as const) {
    const label = side > 0 ? "dx" : "sx";
    const fender = makePanel(
      `fender-${label}`,
      `Parafango anteriore ${label}`,
      side > 0 ? "right" : "left",
      buildGridGeometry({
        nu: 14,
        nv: 28,
        point: (u, v, out) => {
          const z = lerp(HOOD_Z0, HOOD_Z1, v);
          const innerX = hoodHalf(z) + 0.006;
          const outerAbs = 0.93 + 0.04 * Math.sin(Math.PI * v) - 0.04 * v * v;
          const xAbs = lerp(innerX, outerAbs, Math.sin((u * Math.PI) / 2));
          const arch = Math.exp(-Math.pow((z - 1.36) / 0.44, 2));
          const yIn = hoodEdgeY(z) - 0.003;
          const yOut = 0.12 + 0.085 * arch;
          const y = lerp(yIn, yOut, smoothstep(0, 1, u));
          out.set(side * xAbs, y, z);
        },
        outwardHint: new THREE.Vector3(side * 0.45, 1, 0),
      }),
      mats.paint,
      { mass: 6, dentRadius: 0.44, maxDisplacement: 0.15, toughness: 1.0, detachThreshold: 3.5 },
    );
    panels.push(fender);
  }

  // ── Portiere ──
  for (const side of [-1, 1] as const) {
    const label = side > 0 ? "dx" : "sx";
    const door = makePanel(
      `door-${label}`,
      `Portiera ${label}`,
      side > 0 ? "right" : "left",
      buildGridGeometry({
        nu: 22,
        nv: 26,
        point: (u, v, out) => {
          const z = lerp(-0.64, 0.66, v);
          const top = 0.25 - 0.085 * v;
          const bottom = -0.3 + 0.02 * Math.sin(Math.PI * v);
          const y = lerp(bottom, top, u);
          const bulge = Math.sin(Math.PI * Math.pow(u, 0.82));
          const xAbs =
            0.86 +
            0.105 * bulge -
            0.01 * Math.pow((v - 0.5) * 2, 2) +
            0.012 * Math.exp(-Math.pow((u - 0.42) / 0.14, 2));
          out.set(side * xAbs, y, z);
        },
        outwardHint: new THREE.Vector3(side, 0.15, 0),
      }),
      mats.paint,
      { mass: 10, dentRadius: 0.56, maxDisplacement: 0.15, toughness: 1.05, detachThreshold: 3.9 },
    );
    panels.push(door);
  }

  // ── Fiancate posteriori ──
  for (const side of [-1, 1] as const) {
    const label = side > 0 ? "dx" : "sx";
    const quarter = makePanel(
      `quarter-${label}`,
      `Fiancata posteriore ${label}`,
      side > 0 ? "right" : "left",
      buildGridGeometry({
        nu: 22,
        nv: 26,
        point: (u, v, out) => {
          const z = lerp(-1.84, -0.64, v);
          const top = 0.205 + 0.055 * v + 0.012 * Math.sin(Math.PI * v);
          const bottom = -0.3 + 0.02 * Math.sin(Math.PI * v);
          const y = lerp(bottom, top, u);
          const haunch = Math.sin(Math.PI * v) * (0.45 + 0.55 * u);
          const xAbs = 0.86 + 0.095 * Math.sin(Math.PI * Math.pow(u, 0.86)) + 0.038 * haunch;
          out.set(side * xAbs, y, z);
        },
        outwardHint: new THREE.Vector3(side, 0.15, 0),
      }),
      mats.paint,
      { mass: 10, dentRadius: 0.56, maxDisplacement: 0.16, toughness: 1.15, detachThreshold: 4.3 },
    );
    panels.push(quarter);
  }

  // ── Tetto ──
  const roof = makePanel(
    "roof",
    "Tetto",
    "top",
    buildGridGeometry({
      nu: 24,
      nv: 22,
      point: (u, v, out) => {
        const uc = u * 2 - 1;
        const z = lerp(-0.6, 0.15, v);
        const centerY = lerp(0.386, 0.398, v) + 0.118 * Math.pow(Math.sin(Math.PI * v), 0.8);
        const edgeY = 0.33 + 0.02 * Math.sin(Math.PI * v);
        const hw = roofHalfWidth(z) + 0.035 * Math.sin(Math.PI * v);
        const x = uc * hw;
        const y = edgeY + (centerY - edgeY) * (1 - Math.pow(Math.abs(uc), 2.15));
        out.set(x, y, z);
      },
      outwardHint: new THREE.Vector3(0, 1, 0),
    }),
    mats.paint,
    { detachable: false, mass: 16, dentRadius: 0.62, maxDisplacement: 0.09, toughness: 2.6, detachThreshold: 99 },
  );
  panels.push(roof);

  // ── Copertura motore posteriore ──
  const rearDeck = makePanel(
    "rearDeck",
    "Copertura motore",
    "rear",
    buildGridGeometry({
      nu: 24,
      nv: 20,
      point: (u, v, out) => {
        const uc = u * 2 - 1;
        const z = lerp(-1.8, -1.0, v);
        const hw = lerp(0.86, 0.85, v);
        const x = uc * hw;
        const centerY = 0.255 + 0.035 * Math.sin(Math.PI * v) + 0.012 * v;
        const edgeY = 0.205 + 0.055 * clamp01((z + 1.84) / 1.2);
        const y = edgeY + (centerY - edgeY) * (1 - Math.pow(Math.abs(uc), 2.1));
        out.set(x, y, z);
      },
      outwardHint: new THREE.Vector3(0, 1, 0),
      color: (u, v, out) => {
        const uc = Math.abs(u * 2 - 1);
        const band = smoothstep(0.56, 0.34, uc) * smoothstep(0.05, 0.22, v) * (1 - smoothstep(0.76, 0.95, v));
        const louver = 0.55 + 0.45 * smoothstep(-0.2, 0.3, Math.sin(v * 95.0));
        paintColor(out, band * louver * 0.9);
      },
    }),
    mats.paint,
    { mass: 7, dentRadius: 0.48, maxDisplacement: 0.11, toughness: 1.2, detachThreshold: 4.0 },
  );
  panels.push(rearDeck);

  // ── Paraurti posteriore ──
  const rearBumper = makePanel(
    "rearBumper",
    "Paraurti posteriore",
    "rear",
    buildGridGeometry({
      nu: 36,
      nv: 18,
      point: (u, v, out) => {
        const a = (u * 2 - 1) * 1.1;
        const cxa = Math.abs(u * 2 - 1);
        const bulge = Math.sin(Math.PI * v * 0.85);
        const zSeam = -1.83 + 0.02 * ((1 - Math.cos(a)) / (1 - Math.cos(1.1)));
        const z = zSeam - 0.4 * Math.cos(a * 0.9) * bulge + 0.02 * v;
        const x = 0.93 * Math.sin(a) * (0.9 + 0.1 * Math.sin(Math.PI * v));
        const topY = lerp(0.18, 0.198, Math.pow(cxa, 1.3));
        const y = lerp(topY, -0.315, v);
        out.set(x, y, z);
      },
      outwardHint: new THREE.Vector3(0, 0.2, -1),
      color: (u, v, out) => {
        const cx = Math.abs(u * 2 - 1);
        let dark = 0;
        if (v > 0.58 && cx < 0.55) dark = 1 - 0.2 * smoothstep(0.2, 0.5, cx);
        if (v > 0.88) dark = 0.95;
        paintColor(out, dark);
      },
    }),
    mats.paint,
    { mass: 8, dentRadius: 0.55, maxDisplacement: 0.22, toughness: 0.9, detachThreshold: 3.0 },
  );
  panels.push(rearBumper);

  // ── Vetri ──
  const windshieldGeo = createGlassGeometry(
    18,
    12,
    (u, v, out) => {
      const uc = u * 2 - 1;
      const hw = lerp(0.675, 0.535, v) - 0.012 * Math.sin(Math.PI * v);
      const z = lerp(0.64, 0.16, v) - 0.03 * Math.sin(Math.PI * v) * (1 - uc * uc);
      const y = lerp(0.146, 0.397, v) + 0.01 * Math.sin(Math.PI * v) * (1 - uc * uc);
      out.set(uc * hw, y, z);
    },
    new THREE.Vector3(0, 0.55, 1),
  );
  glassPanes.push(makeGlassPane("windshield", "Parabrezza", "front", windshieldGeo, 18, 12, mats.glassMaterial, 1.7));

  const rearGlassGeo = createGlassGeometry(
    14,
    10,
    (u, v, out) => {
      const uc = u * 2 - 1;
      const hw = lerp(0.58, 0.535, v) - 0.012 * Math.sin(Math.PI * v);
      const z = lerp(-1.0, -0.6, v) + 0.028 * Math.sin(Math.PI * v) * (1 - uc * uc);
      const y = lerp(0.27, 0.386, v) - 0.006 * Math.sin(Math.PI * v) * (1 - uc * uc);
      out.set(uc * hw, y, z);
    },
    new THREE.Vector3(0, 0.5, -1),
  );
  glassPanes.push(makeGlassPane("rearGlass", "Lunotto", "rear", rearGlassGeo, 14, 10, mats.glassMaterial, 1.9));

  for (const side of [-1, 1] as const) {
    const label = side > 0 ? "dx" : "sx";
    const sideGeo = createGlassGeometry(
      8,
      14,
      (u, v, out) => {
        const rearBottomZ = -0.58;
        const frontBottomZ = 0.47;
        const rearTopZ = -0.52;
        const frontTopZ = 0.16;
        const zB = lerp(rearBottomZ, frontBottomZ, v);
        const zT = lerp(rearTopZ, frontTopZ, v);
        const z = lerp(zB, zT, u);
        const yB = doorTopY(zB) + 0.014;
        const yT = 0.335 + 0.012 * Math.sin(Math.PI * v);
        const y = lerp(yB, yT, u) + 0.018 * Math.sin(Math.PI * u) * Math.sin(Math.PI * v);
        const zc = clamp01((zT + 0.6) / 0.75);
        const xTop = roofHalfWidth(zT) + 0.035 * Math.sin(Math.PI * zc) - 0.012;
        const xAbs = lerp(0.858, xTop, u) + 0.044 * Math.sin(Math.PI * u) * (0.45 + 0.55 * Math.sin(Math.PI * v));
        out.set(side * xAbs, y, z);
      },
      new THREE.Vector3(side, 0.2, 0),
    );
    glassPanes.push(makeGlassPane(`sideGlass-${label}`, `Vetro laterale ${label}`, side > 0 ? "right" : "left", sideGeo, 8, 14, mats.glassMaterial, 0.85));
  }

  // ── Pezzi staccabili ──
  // Fari anteriori
  for (const side of [-1, 1] as const) {
    const label = side > 0 ? "dx" : "sx";
    const g = boxGeo(0.31, 0.036, 0.19, side * 0.725, 0.132, 1.78, -0.3, side * 0.36, side * -0.1);
    parts.push(
      makeSimplePart(`headlight-${label}`, `Faro anteriore ${label}`, "front", g, mats.lightWhite, 2.2, 2.45),
    );
  }
  // Fanali posteriori
  for (const side of [-1, 1] as const) {
    const label = side > 0 ? "dx" : "sx";
    const g = merge([
      boxGeo(0.46, 0.068, 0.05, side * 0.5, 0.155, -2.205, 0, side * 0.3, 0),
      boxGeo(0.12, 0.068, 0.05, side * 0.8, 0.155, -2.12, 0, side * 0.75, 0),
    ]);
    parts.push(
      makeSimplePart(`taillight-${label}`, `Fanale posteriore ${label}`, "rear", g, mats.lightRed, 1.4, 2.1),
    );
  }
  // Specchietti
  for (const side of [-1, 1] as const) {
    const label = side > 0 ? "dx" : "sx";
    const g = merge([
      boxGeo(0.17, 0.085, 0.12, side * 1.02, 0.225, 0.47, 0, side * -0.2, 0),
      boxGeo(0.13, 0.028, 0.045, side * 0.925, 0.2, 0.5, 0, side * -0.15, side * 0.2),
    ]);
    parts.push(makeSimplePart(`mirror-${label}`, `Specchietto ${label}`, side > 0 ? "right" : "left", g, mats.paintPlain, 1.2, 0.95));
  }
  // Alettone posteriore
  const spoilerGeo = merge([
    boxGeo(1.82, 0.048, 0.32, 0, 0.475, -2.0, -0.14, 0, 0),
    boxGeo(0.038, 0.16, 0.38, -0.92, 0.465, -2.0, -0.08, 0, 0),
    boxGeo(0.038, 0.16, 0.38, 0.92, 0.465, -2.0, -0.08, 0, 0),
    boxGeo(0.05, 0.22, 0.11, -0.54, 0.345, -1.95, 0.18, 0, 0),
    boxGeo(0.05, 0.22, 0.11, 0.54, 0.345, -1.95, 0.18, 0, 0),
  ]);
  parts.push(makeSimplePart("spoiler", "Alettone posteriore", "rear", spoilerGeo, mats.carbon, 5.2, 2.0));

  // ── Scocca interna e meccanica (statica) ──
  // Le parti statiche vengono accumulate per materiale e unite in un'unica mesh:
  // molte meno draw call per auto (importante con sei vetture su Android modesti).
  const staticBatches = new Map<
    string,
    { mat: THREE.Material; castShadow: boolean; geometries: THREE.BufferGeometry[] }
  >();
  const addStatic = (geo: THREE.BufferGeometry, mat: THREE.Material, castShadow = true) => {
    const key = `${mat.uuid}|${castShadow ? 1 : 0}`;
    let batch = staticBatches.get(key);
    if (!batch) {
      batch = { mat, castShadow, geometries: [] };
      staticBatches.set(key, batch);
    }
    batch.geometries.push(geo);
  };

  // Vasca sottoscocca
  addStatic(boxGeo(1.56, 0.36, 4.02, 0, -0.13, 0), mats.tubMat);
  // Minigonne, barre d'urto laterali e roll-bar: restano visibili quando le portiere volano via.
  for (const side of [-1, 1]) {
    addStatic(boxGeo(0.09, 0.07, 2.12, side * 0.885, -0.345, 0.0), mats.carbon);
    addStatic(boxGeo(0.055, 0.07, 1.2, side * 0.795, -0.07, 0.02), mats.darkMetal, false);
    addStatic(beamGeometry(new THREE.Vector3(side * 0.805, -0.255, 0.52), new THREE.Vector3(side * 0.79, 0.09, -0.48), 0.045, 0.045), mats.darkMetal, false);
    addStatic(beamGeometry(new THREE.Vector3(side * 0.79, 0.05, -0.46), new THREE.Vector3(side * 0.56, 0.36, -0.5), 0.045, 0.045), mats.darkMetal, false);
  }
  // Splitter anteriore
  addStatic(boxGeo(1.84, 0.03, 0.2, 0, -0.342, 2.08), mats.carbon);
  // Cornice vano motore e pannello posteriore
  addStatic(boxGeo(1.62, 0.12, 0.08, 0, 0.185, -1.875), mats.carbon);
  // Staffe alettone
  addStatic(boxGeo(0.7, 0.04, 0.16, 0, 0.255, -1.86), mats.carbon, false);
  // Meccanica sotto la scocca, motore, abitacolo e finiture esterne.
  addOriginalUnderbody(addStatic, mats);
  addOriginalMechanical(addStatic, mats);
  addOriginalInterior(addStatic, mats);
  addOriginalExteriorTrim(addStatic, mats);
  // Terminali di scarico
  for (const side of [-1, 1]) {
    addStatic(cylinderGeo(0.05, 0.058, 0.24, 14, side * 0.42, -0.245, -2.16, Math.PI / 2, 0, 0), mats.metal, true);
  }
  // Montanti, cornice del tetto e pinne posteriori: danno continuità alla cellula abitativa.
  for (const side of [-1, 1]) {
    const s = side;
    const pillarParts: THREE.BufferGeometry[] = [];
    // Montante anteriore (A)
    pillarParts.push(beamGeometry(new THREE.Vector3(s * 0.66, 0.14, 0.635), new THREE.Vector3(s * 0.535, 0.34, 0.155), 0.05, 0.044));
    // Pinna posteriore (C)
    pillarParts.push(beamGeometry(new THREE.Vector3(s * 0.53, 0.34, -0.6), new THREE.Vector3(s * 0.73, 0.225, -1.07), 0.075, 0.048));
    addStatic(merge(pillarParts), mats.carbon, true);

    // Cornice laterale del tetto, in tre tratti per seguire la curvatura
    const railParts: THREE.BufferGeometry[] = [];
    const zs = [0.15, -0.225, -0.6];
    const pts = zs.map((z) => {
      const zc = clamp01((z + 0.6) / 0.75);
      return new THREE.Vector3(
        s * (roofHalfWidth(z) + 0.035 * Math.sin(Math.PI * zc) - 0.006),
        roofEdgeY(z) + 0.017,
        z,
      );
    });
    for (let k = 0; k < pts.length - 1; k++) {
      railParts.push(beamGeometry(pts[k], pts[k + 1], 0.042, 0.04));
    }
    addStatic(merge(railParts), mats.carbon, true);
  }

  // Passaruota
  for (const side of [-1, 1]) {
    for (const z of [1.345, -1.3]) {
      const archGeo = new THREE.CircleGeometry(0.375, 30);
      archGeo.rotateY((side * Math.PI) / 2);
      archGeo.translate(side * 0.875, -0.235, z);
      addStatic(archGeo, mats.archMat, false);
    }
  }

  // Una mesh per materiale per tutta la scocca statica.
  for (const batch of staticBatches.values()) {
    const merged = new THREE.Mesh(merge(batch.geometries), batch.mat);
    merged.castShadow = batch.castShadow;
    merged.receiveShadow = true;
    group.add(merged);
  }

  // ── Ruote ──
  const wheels: WheelVisual[] = [];
  for (const side of [-1, 1] as const) {
    for (const front of [true, false]) {
      const root = new THREE.Group();
      root.name = `wheel-${front ? "front" : "rear"}-${side > 0 ? "dx" : "sx"}`;
      const spin = new THREE.Group();
      root.add(spin);

      const tire = new THREE.Mesh(cylinderGeo(0.35, 0.35, 0.3, 32, 0, 0, 0, 0, 0, Math.PI / 2), mats.rubber);
      tire.castShadow = true;
      tire.receiveShadow = true;
      spin.add(tire);

      // Letto scuro del cerchio, anello, razze e mozzo
      const bed = new THREE.Mesh(cylinderGeo(0.228, 0.228, 0.014, 24, side * 0.158, 0, 0, 0, 0, Math.PI / 2), mats.rimBed);
      spin.add(bed);

      // Cerchio, razze e mozzo sono un'unica mesh: ruotano insieme e risparmiano draw call.
      const rimParts: THREE.BufferGeometry[] = [];
      const ring = new THREE.TorusGeometry(0.238, 0.027, 10, 32);
      ring.applyMatrix4(new THREE.Matrix4().makeRotationY(Math.PI / 2));
      ring.translate(side * 0.17, 0, 0);
      rimParts.push(ring);
      for (let k = 0; k < 5; k++) {
        const g = new THREE.BoxGeometry(0.034, 0.24, 0.058);
        g.translate(0, 0.108, 0);
        g.applyMatrix4(new THREE.Matrix4().makeRotationX((k / 5) * Math.PI * 2 + 0.31));
        g.translate(side * 0.172, 0, 0);
        rimParts.push(g);
      }
      rimParts.push(cylinderGeo(0.058, 0.058, 0.04, 16, side * 0.18, 0, 0, 0, 0, Math.PI / 2));
      const rim = new THREE.Mesh(merge(rimParts), mats.rimMat);
      rim.castShadow = true;
      spin.add(rim);

      const centerCap = new THREE.Mesh(cylinderGeo(0.03, 0.03, 0.026, 12, side * 0.205, 0, 0, 0, 0, Math.PI / 2), mats.engineAccent);
      spin.add(centerCap);

      group.add(root);
      wheels.push({ root, spin, outset: 0 });
    }
  }

  // Aggiungi pannelli, vetri e pezzi al gruppo auto
  for (const panel of panels) group.add(panel.mesh);
  for (const pane of glassPanes) group.add(pane.mesh);
  for (const part of parts) group.add(part.mesh);

  // Fasci dei fari: invisibili di giorno, attivati dal meteo notte/pioggia.
  const headlightBeams = new THREE.Mesh(buildHeadlightBeamGeometry(), mats.headlightBeamMaterial);
  headlightBeams.name = "headlight-beams";
  headlightBeams.visible = false;
  headlightBeams.renderOrder = 6;
  headlightBeams.frustumCulled = false;
  group.add(headlightBeams);

  // Portiere e pannelli possono essere aggiunti in ordine; i vetri sono trasparenti.
  void tmpP;

  return {
    group,
    panels,
    parts,
    glassPanes,
    wheels,
    headlightBeams,
    headlightBeamMaterial: mats.headlightBeamMaterial,
    paint: mats.paint,
    paintPlain: mats.paintPlain,
    lightRed: mats.lightRed,
    lightWhite: mats.lightWhite,
    lightHousing: mats.lightHousing,
    glassMaterial: mats.glassMaterial,
    shardMaterial: mats.shardMaterial,
  };
}

// ─────────────────────────── Catalogo modelli ───────────────────────────

const variantKit: VariantKit = {
  createMaterials: (bodyPaint, style) => createMaterials(bodyPaint, style),
  grid: buildGridGeometry,
  glassGrid: createGlassGeometry,
  makePanel,
  makeGlassPane,
  makeSimplePart,
  merge,
  box: boxGeo,
  cylinder: cylinderGeo,
  beam: beamGeometry,
  beamGeometry: buildHeadlightBeamGeometry,
};

/**
 * Crea la carrozzeria procedurale del modello richiesto. Senza colore esplicito
 * usa la verniciatura predefinita del modello; il telaio fisico resta condiviso.
 */
export function createCarVisual(bodyPaint?: number, modelId: CarModelId = "originale"): CarVisual {
  const paint = bodyPaint ?? CAR_MODELS[modelId].paint ?? CAR_COLORS.paint;
  if (modelId === "originale") return createOriginalCarVisual(paint);
  return buildVariantCar(modelId, paint, variantKit);
}
