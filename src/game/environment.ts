import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { createGrassTexture, createLightPoolTexture, createSparkleTexture } from "./textures";
import { mulberry32, TAU, wrapDelta } from "./math";
import { Track } from "./track";
import {
  WEATHER_LOOKS,
  type WeatherLook,
  type WeatherMode,
  type WeatherSkyLook,
} from "./weather";

export const SUN_DIRECTION = new THREE.Vector3(-0.58, 0.2, -0.79).normalize();

const SKY_VERTEX = /* glsl */ `
  varying vec3 vDir;
  void main() {
    vDir = normalize(position);
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mv;
  }
`;

const SKY_FRAGMENT = /* glsl */ `
  precision highp float;
  varying vec3 vDir;
  uniform vec3 uSunDir;
  uniform vec3 uTop;
  uniform vec3 uMid;
  uniform vec3 uHorizon;
  uniform vec3 uSun;
  uniform vec3 uGlowA;
  uniform vec3 uGlowB;
  uniform vec3 uCloudA;
  uniform vec3 uCloudB;
  uniform float uCloudLo;
  uniform float uCloudHi;
  uniform float uCloudOpacity;
  uniform float uStars;
  uniform float uSunGlow;
  uniform float uSunDisc;
  uniform float uTime;

  float hash(vec2 p) {
    return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
  }
  float noise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x),
               mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y);
  }
  float fbm(vec2 p) {
    float v = 0.0;
    float a = 0.5;
    for (int i = 0; i < 5; i++) {
      v += a * noise(p);
      p = p * 2.03 + vec2(11.3, 7.7);
      a *= 0.5;
    }
    return v;
  }

  void main() {
    vec3 d = normalize(vDir);
    float h = d.y;
    float t = clamp(h * 1.35 + 0.03, 0.0, 1.0);
    vec3 col = mix(uHorizon, uMid, smoothstep(0.0, 0.2, t));
    col = mix(col, uTop, smoothstep(0.16, 0.82, t));

    float sd = max(dot(d, uSunDir), 0.0);
    float sunDisc = smoothstep(0.99935, 0.99965, sd);
    vec3 litHorizon = mix(uGlowA, uGlowB, pow(sd, 2.0));
    col = mix(col, litHorizon, pow(sd, 5.0) * 0.42 * uSunGlow * (1.0 - smoothstep(0.0, 0.45, h)));

    // Nubi sottili, stirate verso l'orizzonte
    float cloudLayer = smoothstep(0.015, 0.14, h) * (1.0 - smoothstep(0.34, 0.72, h));
    float cloudCover = 0.0;
    if (cloudLayer > 0.001) {
      vec2 cuv = d.xz / (d.y + 0.24) * vec2(0.44, 0.62) + vec2(uTime * 0.0035, 0.0);
      float f = fbm(cuv + fbm(cuv * 1.7) * 0.6);
      float streak = fbm(cuv * vec2(0.5, 2.4) + 3.1);
      cloudCover = smoothstep(uCloudLo, uCloudHi, f * 0.72 + streak * 0.36);
      vec3 cloudCol = mix(uCloudA, uCloudB, 0.35 + 0.65 * pow(sd, 2.5));
      col = mix(col, cloudCol, cloudCover * cloudLayer * uCloudOpacity);
    }

    // Stelle notturne procedurali: nessuna geometria o texture aggiuntiva.
    if (uStars > 0.001) {
      vec2 suv = d.xz / (d.y + 0.22) * 150.0;
      vec2 cell = floor(suv);
      vec2 sf = fract(suv) - 0.5;
      float seed = hash(cell);
      float point = smoothstep(0.16, 0.0, length(sf));
      float star = step(0.986, seed) * point;
      float twinkle = 0.65 + 0.35 * sin(uTime * (1.2 + seed * 3.0) + seed * 40.0);
      float clearSky = 1.0 - cloudCover * cloudLayer * uCloudOpacity;
      col += vec3(0.72, 0.82, 1.0) * star * twinkle * smoothstep(0.02, 0.2, h) * uStars * clearSky;
    }

    col += uSun * (
      sunDisc * 11.0 * uSunDisc +
      (pow(sd, 180.0) * 1.6 + pow(sd, 26.0) * 0.38 + pow(sd, 6.0) * 0.12) * uSunGlow
    );
    if (h < 0.0) {
      col = mix(col, uHorizon * 0.55, smoothstep(0.0, -0.06, h));
    }
    gl_FragColor = vec4(col, 1.0);
  }
`;

export interface Environment {
  group: THREE.Group;
  sky: THREE.Mesh;
  sunLight: THREE.DirectionalLight;
  fillLight: THREE.DirectionalLight;
  update(time: number, camera: THREE.Camera, focus: THREE.Vector3): void;
  applyQuality(high: boolean, renderer: THREE.WebGLRenderer): void;
  setWeather(mode: WeatherMode): void;
  dispose(): void;
}

function createSkyUniforms() {
  return {
    uSunDir: { value: new THREE.Vector3() },
    uTop: { value: new THREE.Color() },
    uMid: { value: new THREE.Color() },
    uHorizon: { value: new THREE.Color() },
    uSun: { value: new THREE.Color() },
    uGlowA: { value: new THREE.Vector3() },
    uGlowB: { value: new THREE.Vector3() },
    uCloudA: { value: new THREE.Vector3() },
    uCloudB: { value: new THREE.Vector3() },
    uCloudLo: { value: 0.52 },
    uCloudHi: { value: 0.78 },
    uCloudOpacity: { value: 0.72 },
    uStars: { value: 0 },
    uSunGlow: { value: 1 },
    uSunDisc: { value: 1 },
    uTime: { value: 0 },
  };
}

type SkyUniforms = ReturnType<typeof createSkyUniforms>;

function applySkyLook(uniforms: SkyUniforms, sky: WeatherSkyLook): void {
  uniforms.uSunDir.value.set(sky.sunDir[0], sky.sunDir[1], sky.sunDir[2]).normalize();
  uniforms.uTop.value.setHex(sky.top);
  uniforms.uMid.value.setHex(sky.mid);
  uniforms.uHorizon.value.setHex(sky.horizon);
  uniforms.uSun.value.setHex(sky.sun);
  uniforms.uGlowA.value.set(sky.glowA[0], sky.glowA[1], sky.glowA[2]);
  uniforms.uGlowB.value.set(sky.glowB[0], sky.glowB[1], sky.glowB[2]);
  uniforms.uCloudA.value.set(sky.cloudA[0], sky.cloudA[1], sky.cloudA[2]);
  uniforms.uCloudB.value.set(sky.cloudB[0], sky.cloudB[1], sky.cloudB[2]);
  uniforms.uCloudLo.value = sky.cloudLo;
  uniforms.uCloudHi.value = sky.cloudHi;
  uniforms.uCloudOpacity.value = sky.cloudOpacity;
  uniforms.uStars.value = sky.stars;
  uniforms.uSunGlow.value = sky.sunGlow;
  uniforms.uSunDisc.value = sky.sunDisc;
}

function circleDistance(ax: number, az: number, bx: number, bz: number): number {
  return Math.hypot(ax - bx, az - bz);
}

export function buildEnvironment(scene: THREE.Scene, track: Track, renderer: THREE.WebGLRenderer): Environment {
  const group = new THREE.Group();
  group.name = "environment";
  scene.add(group);

  const rng = mulberry32(20261215);

  // ── Cielo ────────────────────────────────────────────────────────────────
  const skyUniforms = createSkyUniforms();
  const skyMat = new THREE.ShaderMaterial({
    uniforms: skyUniforms,
    vertexShader: SKY_VERTEX,
    fragmentShader: SKY_FRAGMENT,
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
  });
  const sky = new THREE.Mesh(new THREE.SphereGeometry(900, 40, 24), skyMat);
  sky.frustumCulled = false;
  sky.renderOrder = -20;
  group.add(sky);
  const background = new THREE.Color(0xe99b6e);
  const fog = new THREE.Fog(0xea9c72, 140, 650);
  scene.background = background;
  scene.fog = fog;

  // Mappe d'ambiente generate dal cielo e messe in cache per meteo: riflessi
  // credibili su vernice, vetri e asfalto bagnato si aggiornano solo al cambio meteo.
  const pmrem = new THREE.PMREMGenerator(renderer);
  const envScene = new THREE.Scene();
  const envMaps = new Map<WeatherMode, THREE.WebGLRenderTarget>();
  const ensureEnvMap = (mode: WeatherMode): THREE.Texture | null => {
    const cached = envMaps.get(mode);
    if (cached) return cached.texture;
    try {
      const envSkyMat = skyMat.clone();
      applySkyLook(envSkyMat.uniforms as SkyUniforms, WEATHER_LOOKS[mode].sky);
      const envGeo = new THREE.SphereGeometry(50, 32, 16);
      const envSky = new THREE.Mesh(envGeo, envSkyMat);
      envScene.add(envSky);
      const envRT = pmrem.fromScene(envScene, 0.04, 0.1, 100);
      envScene.remove(envSky);
      envGeo.dispose();
      envSkyMat.dispose();
      envMaps.set(mode, envRT);
      return envRT.texture;
    } catch (err) {
      console.warn("Mappa d'ambiente non disponibile", err);
      return null;
    }
  };

  // ── Luci ─────────────────────────────────────────────────────────────────
  const hemi = new THREE.HemisphereLight(0xb8cbff, 0x4c382e, 1.05);
  scene.add(hemi);

  const sunLight = new THREE.DirectionalLight(0xffbb7c, 3.1);
  sunLight.castShadow = true;
  sunLight.shadow.mapSize.set(2048, 2048);
  sunLight.shadow.camera.near = 10;
  sunLight.shadow.camera.far = 260;
  sunLight.shadow.camera.left = -46;
  sunLight.shadow.camera.right = 46;
  sunLight.shadow.camera.top = 46;
  sunLight.shadow.camera.bottom = -46;
  sunLight.shadow.bias = -0.00035;
  sunLight.shadow.normalBias = 0.035;
  scene.add(sunLight);
  scene.add(sunLight.target);

  const fillLight = new THREE.DirectionalLight(0x93b4ff, 0.62);
  fillLight.position.set(35, 48, 70);
  scene.add(fillLight);
  const keyDir = SUN_DIRECTION.clone();

  // ── Prato ────────────────────────────────────────────────────────────────
  const grassTex = createGrassTexture();
  grassTex.repeat.set(150, 150);
  const groundMat = new THREE.MeshStandardMaterial({
    map: grassTex,
    color: 0xd5cfb4,
    roughness: 1,
    metalness: 0,
  });
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(1400, 1400, 1, 1), groundMat);
  ground.rotation.x = -Math.PI / 2;
  ground.position.y = -0.07;
  ground.receiveShadow = true;
  group.add(ground);

  // ── Colline lontane ──────────────────────────────────────────────────────
  const hillMats = [0x5c3f5d, 0x6e4863, 0x473e62, 0x7e505f, 0x3e4a5e].map(
    (c) => new THREE.MeshStandardMaterial({ color: c, roughness: 1, flatShading: true }),
  );
  let trackRadius = 0;
  for (const s of track.samples) {
    trackRadius = Math.max(trackRadius, Math.hypot(s.pos.x, s.pos.z));
  }
  const hillInner = track.def.elevated ? trackRadius + 260 : 310;
  const hillCount = 26;
  const hillGeo = new THREE.SphereGeometry(1, 12, 7, 0, TAU, 0, Math.PI / 2);
  for (let i = 0; i < hillCount; i++) {
    const angle = (i / hillCount) * TAU + (rng() - 0.5) * 0.18;
    const radius = hillInner + rng() * 150;
    const height = 52 + rng() * 78;
    const base = 78 + rng() * 80;
    const mesh = new THREE.Mesh(hillGeo, hillMats[Math.floor(rng() * hillMats.length)]);
    mesh.position.set(Math.cos(angle) * radius, -9, Math.sin(angle) * radius);
    mesh.rotation.y = rng() * TAU;
    mesh.scale.set(base * (1.15 + rng() * 0.3), height, base * (0.72 + rng() * 0.25));
    group.add(mesh);
  }

  // ── Alberi ───────────────────────────────────────────────────────────────
  const elevatedTrack = track.def.elevated;
  const treeCount = elevatedTrack ? 150 : 96;
  const treePoints: Array<{ x: number; z: number; scale: number; tint: number }> = [];
  const start = track.frameAtU(track.startU);
  const standCenter = start.pos.clone().addScaledVector(start.right, 18.5);
  let guard = 0;
  while (treePoints.length < treeCount && guard < 8000) {
    guard++;
    const x = elevatedTrack ? -150 + rng() * 580 : (rng() - 0.5) * 330;
    const z = elevatedTrack ? -290 + rng() * 570 : (rng() - 0.5) * 240;
    if (!elevatedTrack && Math.hypot(x, z) > 190) continue;
    let minDist = Infinity;
    for (let i = 0; i < track.samples.length; i += 2) {
      const p = track.samples[i].pos;
      const d = circleDistance(x, z, p.x, p.z);
      if (d < minDist) minDist = d;
    }
    if (minDist < track.wallOffset + (track.def.elevated ? 14.5 : 5.2)) continue;
    // Tieni libera l'area della tribuna e la visuale della partenza
    if (circleDistance(x, z, standCenter.x, standCenter.z) < 25) continue;
    if (circleDistance(x, z, start.pos.x, start.pos.z) < 16) continue;
    if (treePoints.some((t) => circleDistance(x, z, t.x, t.z) < 4.2)) continue;
    treePoints.push({ x, z, scale: 0.82 + rng() * 0.75, tint: rng() });
  }

  const trunkGeo = new THREE.CylinderGeometry(0.16, 0.26, 1, 6);
  trunkGeo.translate(0, 0.5, 0);
  const lowerGeo = new THREE.ConeGeometry(1.55, 2.9, 7);
  lowerGeo.translate(0, 1.45, 0);
  const upperGeo = new THREE.ConeGeometry(1.08, 2.3, 7);
  upperGeo.translate(0, 1.15, 0);
  const trunkMat = new THREE.MeshStandardMaterial({ color: 0x4c3426, roughness: 1 });
  const foliageMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.95,
    flatShading: true,
  });
  const trunks = new THREE.InstancedMesh(trunkGeo, trunkMat, treePoints.length);
  const lowerFoliage = new THREE.InstancedMesh(lowerGeo, foliageMat, treePoints.length);
  const upperFoliage = new THREE.InstancedMesh(upperGeo, foliageMat, treePoints.length);
  trunks.castShadow = true;
  trunks.receiveShadow = true;
  lowerFoliage.castShadow = true;
  lowerFoliage.receiveShadow = true;
  upperFoliage.castShadow = true;

  const dummy = new THREE.Object3D();
  const colA = new THREE.Color(0x2f5a3a);
  const colB = new THREE.Color(0x4d6c3d);
  const colC = new THREE.Color(0x3a5f52);
  treePoints.forEach((t, i) => {
    const s = t.scale;
    dummy.position.set(t.x, -0.06, t.z);
    dummy.rotation.set(0, t.tint * TAU, 0);
    dummy.scale.set(s, s, s);
    dummy.updateMatrix();
    trunks.setMatrixAt(i, dummy.matrix);

    dummy.position.y = 0.75 * s;
    dummy.scale.set(s, s, s);
    dummy.updateMatrix();
    lowerFoliage.setMatrixAt(i, dummy.matrix);
    const c = colA.clone().lerp(t.tint > 0.5 ? colB : colC, Math.abs(t.tint - 0.5) * 2);

    dummy.position.y = 2.15 * s;
    dummy.updateMatrix();
    upperFoliage.setMatrixAt(i, dummy.matrix);

    lowerFoliage.setColorAt(i, c);
    upperFoliage.setColorAt(i, c.clone().multiplyScalar(1.12));
  });
  trunks.instanceMatrix.needsUpdate = true;
  lowerFoliage.instanceMatrix.needsUpdate = true;
  upperFoliage.instanceMatrix.needsUpdate = true;
  if (lowerFoliage.instanceColor) lowerFoliage.instanceColor.needsUpdate = true;
  if (upperFoliage.instanceColor) upperFoliage.instanceColor.needsUpdate = true;
  group.add(trunks, lowerFoliage, upperFoliage);

  // ── Tribuna ──────────────────────────────────────────────────────────────
  const stand = new THREE.Group();
  stand.position.copy(start.pos);
  stand.quaternion.setFromAxisAngle(new THREE.Vector3(0, 1, 0), start.yaw);
  const concreteMat = new THREE.MeshStandardMaterial({ color: 0x8a847d, roughness: 0.9 });
  const stepMat = new THREE.MeshStandardMaterial({ color: 0x6c6a70, roughness: 0.88 });
  const steelMat = new THREE.MeshStandardMaterial({ color: 0x1d222c, roughness: 0.5, metalness: 0.65 });
  const standOrange = new THREE.MeshStandardMaterial({ color: 0xff5b1f, roughness: 0.55, metalness: 0.15 });

  const rows = 8;
  const rowStep = 0.95;
  const rowDepth = 1.08;
  const standFront = track.wallOffset + track.wallThickness + 3.1;
  const standLength = 31;
  for (let r = 0; r < rows; r++) {
    const h = 0.5 + r * 0.43;
    const block = new THREE.Mesh(new THREE.BoxGeometry(rowDepth, h, standLength), r % 2 === 0 ? concreteMat : stepMat);
    block.position.set(standFront + r * rowStep, h / 2, 0);
    block.castShadow = r === rows - 1;
    block.receiveShadow = true;
    stand.add(block);
  }
  // Muretto frontale
  const frontWall = new THREE.Mesh(new THREE.BoxGeometry(0.3, 1.05, standLength + 0.6), concreteMat);
  frontWall.position.set(standFront - rowDepth / 2 - 0.2, 0.52, 0);
  frontWall.castShadow = true;
  frontWall.receiveShadow = true;
  stand.add(frontWall);
  const frontStripe = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.28, standLength + 0.6), standOrange);
  frontStripe.position.set(standFront - rowDepth / 2 - 0.36, 0.82, 0);
  stand.add(frontStripe);

  // Pubblico: busti colorati e teste, per una folla meno "a blocchi"
  const crowdGeo = new THREE.BoxGeometry(0.36, 0.5, 0.27);
  crowdGeo.translate(0, 0.25, 0);
  const headGeo = new THREE.IcosahedronGeometry(0.108, 1);
  const crowdMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9 });
  const skinMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.8 });
  const seats: Array<{ x: number; y: number; z: number; c: THREE.Color; skin: THREE.Color; s: number; rot: number }> = [];
  const palette = [0xff5b1f, 0xf2eadb, 0x44c2b5, 0xffc15a, 0x30415f, 0xc74040, 0xe9d6c2, 0x9b7bd4, 0x2a2d36];
  const skins = [0xe7b58c, 0xc98f65, 0x8d5a3c, 0xf0c9a4, 0xd8a27a, 0x6f4630, 0x3b2a22];
  const crowdRng = mulberry32(7781);
  for (let r = 0; r < rows; r++) {
    const top = 0.5 + r * 0.43;
    for (let z = -standLength / 2 + 0.8; z <= standLength / 2 - 0.8; z += 0.62) {
      if (crowdRng() < 0.16) continue;
      const c = new THREE.Color(palette[Math.floor(crowdRng() * palette.length)]);
      const skin = new THREE.Color(skins[Math.floor(crowdRng() * skins.length)]);
      seats.push({
        x: standFront + r * rowStep + (crowdRng() - 0.5) * 0.2,
        y: top,
        z: z + (crowdRng() - 0.5) * 0.14,
        c,
        skin,
        s: 0.82 + crowdRng() * 0.32,
        rot: (crowdRng() - 0.5) * 0.55,
      });
    }
  }
  const crowd = new THREE.InstancedMesh(crowdGeo, crowdMat, seats.length);
  const heads = new THREE.InstancedMesh(headGeo, skinMat, seats.length);
  seats.forEach((seat, i) => {
    dummy.position.set(seat.x, seat.y, seat.z);
    dummy.rotation.set(0, seat.rot, 0);
    dummy.scale.set(seat.s, seat.s, seat.s);
    dummy.updateMatrix();
    crowd.setMatrixAt(i, dummy.matrix);
    crowd.setColorAt(i, seat.c);

    dummy.position.set(seat.x, seat.y + (0.5 + 0.105) * seat.s, seat.z);
    dummy.rotation.set(0, seat.rot * 1.2, 0);
    dummy.scale.setScalar(seat.s * (0.9 + crowdRng() * 0.18));
    dummy.updateMatrix();
    heads.setMatrixAt(i, dummy.matrix);
    heads.setColorAt(i, seat.skin);
  });
  crowd.instanceMatrix.needsUpdate = true;
  if (crowd.instanceColor) crowd.instanceColor.needsUpdate = true;
  heads.instanceMatrix.needsUpdate = true;
  if (heads.instanceColor) heads.instanceColor.needsUpdate = true;
  stand.add(crowd, heads);

  // Copertura
  const roofX = standFront + 4.0;
  const roof = new THREE.Mesh(new THREE.BoxGeometry(10.4, 0.2, standLength + 2.4), steelMat);
  roof.position.set(roofX, 7.35, 0);
  roof.rotation.z = -0.045;
  roof.castShadow = true;
  stand.add(roof);
  const roofFascia = new THREE.Mesh(new THREE.BoxGeometry(10.5, 0.42, 0.26), standOrange);
  roofFascia.position.set(roofX, 7.25, standLength / 2 + 1.25);
  stand.add(roofFascia);
  const roofFascia2 = roofFascia.clone();
  roofFascia2.position.z = -standLength / 2 - 1.25;
  stand.add(roofFascia2);
  for (const z of [-standLength / 2 + 1.0, 0, standLength / 2 - 1.0]) {
    for (const x of [standFront + 0.2, roofX + 4.6]) {
      const colH = x < roofX ? 7.2 : 7.6;
      const col = new THREE.Mesh(new THREE.BoxGeometry(0.24, colH, 0.24), steelMat);
      col.position.set(x, colH / 2, z);
      col.castShadow = true;
      stand.add(col);
    }
  }
  group.add(stand);

  // ── Torri faro ───────────────────────────────────────────────────────────
  const poleMat = new THREE.MeshStandardMaterial({ color: 0x232833, roughness: 0.5, metalness: 0.6 });
  const lampMat = new THREE.MeshStandardMaterial({
    color: 0xfff3d8,
    emissive: 0xffe1b0,
    emissiveIntensity: 2.4,
    roughness: 0.4,
  });
  const towerUs = [0.065, 0.185, 0.315, 0.44, 0.565, 0.685, 0.81, 0.93];
  const towerBases: THREE.Vector3[] = [];
  // Sul GP le torri stanno sulla spalla del terrapieno, subito fuori dal muro.
  const towerLateral = track.wallOffset + (track.def.elevated ? 1.4 : 5.0);
  towerUs.forEach((u, idx) => {
    const f = track.frameAtU(u);
    const side = idx % 2 === 0 ? -1 : 1;
    const base = f.pos
      .clone()
      .addScaledVector(f.right, side * towerLateral);
    base.y = f.pos.y - 0.15;
    towerBases.push(base);
    const tower = new THREE.Group();
    tower.position.set(base.x, base.y, base.z);
    const h = 12.5;
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.22, h, 8), poleMat);
    pole.position.y = h / 2;
    pole.castShadow = true;
    tower.add(pole);
    const headGroup = new THREE.Group();
    headGroup.position.y = h + 0.1;
    headGroup.rotation.order = "YXZ";
    headGroup.rotation.y = Math.atan2(f.pos.x - base.x, f.pos.z - base.z);
    headGroup.rotation.x = 0.3;
    const housing = new THREE.Mesh(new THREE.BoxGeometry(3.0, 0.62, 0.34), poleMat);
    housing.position.z = 0.28;
    headGroup.add(housing);
    const lamp = new THREE.Mesh(new THREE.BoxGeometry(2.72, 0.44, 0.08), lampMat);
    lamp.position.z = 0.47;
    headGroup.add(lamp);
    tower.add(headGroup);
    group.add(tower);
  });

  // ── Lampioni fuori dal percorso e pozze di luce ──────────────────────────
  // Solo illuminazione finta (emissivi + aloni additivi): nessuna luce dinamica extra.
  const streetLamps = new THREE.Group();
  streetLamps.name = "street-lamps";
  streetLamps.visible = false;
  group.add(streetLamps);

  const mergeParts = (parts: THREE.BufferGeometry[]): THREE.BufferGeometry => {
    const merged = mergeGeometries(parts, false);
    if (!merged) throw new Error("Impossibile unire le geometrie dell'ambiente");
    return merged;
  };
  const streetPoleGeo = mergeParts([
    new THREE.CylinderGeometry(0.075, 0.13, 6.2, 6).translate(0, 3.1, 0),
    new THREE.BoxGeometry(1.72, 0.085, 0.085).translate(-0.8, 6.22, 0),
    new THREE.BoxGeometry(0.56, 0.14, 0.27).translate(-1.66, 6.16, 0),
  ]);
  const streetBulbGeo = new THREE.BoxGeometry(0.44, 0.05, 0.2).translate(-1.66, 6.075, 0);
  const streetBulbMat = new THREE.MeshStandardMaterial({
    color: 0x8a8d96,
    emissive: 0xffd596,
    emissiveIntensity: 0,
    roughness: 0.35,
    metalness: 0.1,
  });

  interface StreetLampSpot {
    base: THREE.Vector3;
    frame: ReturnType<Track["frameAtU"]>;
    side: 1 | -1;
  }
  const streetSpots: StreetLampSpot[] = [];
  const STREET_LAMP_COUNT = 22;
  for (let i = 0; i < STREET_LAMP_COUNT; i++) {
    const u = (i + 0.4) / STREET_LAMP_COUNT;
    const frame = track.frameAtU(u);
    // Niente lampioni nel mezzo dell'incrocio centrale del circuito a otto.
    if (track.def.crossingUs.length > 0) {
      const crossingRadius = track.def.crossingClearRadius + 5.5;
      if (frame.pos.x * frame.pos.x + frame.pos.z * frame.pos.z < crossingRadius * crossingRadius) continue;
    }
    let side: 1 | -1 = i % 2 === 0 ? -1 : 1;
    // Davanti alla tribuna il lato destro è occupato: il lampione passa a sinistra.
    if (Math.abs(wrapDelta(u, track.startU)) * track.length < 20 && side === 1) side = -1;
    const lampLateral =
      track.wallOffset + (track.def.elevated ? track.wallThickness + 0.55 : 2.75);
    const base = frame.pos
      .clone()
      .addScaledVector(frame.right, side * lampLateral);
    base.y = frame.pos.y - 0.14;
    streetSpots.push({ base, frame, side });
  }

  const streetPoles = new THREE.InstancedMesh(streetPoleGeo, poleMat, streetSpots.length);
  const streetBulbs = new THREE.InstancedMesh(streetBulbGeo, streetBulbMat, streetSpots.length);
  streetPoles.frustumCulled = false;
  streetBulbs.frustumCulled = false;
  const upAxis = new THREE.Vector3(0, 1, 0);
  const basisX = new THREE.Vector3();
  const basisZ = new THREE.Vector3();
  const basisMat = new THREE.Matrix4();
  streetSpots.forEach((spot, i) => {
    const f = spot.frame;
    basisX.copy(f.right).multiplyScalar(spot.side);
    basisZ.crossVectors(basisX, upAxis).normalize();
    basisMat.makeBasis(basisX, upAxis, basisZ);
    dummy.position.copy(spot.base);
    dummy.quaternion.setFromRotationMatrix(basisMat);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    streetPoles.setMatrixAt(i, dummy.matrix);
    streetBulbs.setMatrixAt(i, dummy.matrix);
  });
  streetPoles.instanceMatrix.needsUpdate = true;
  streetBulbs.instanceMatrix.needsUpdate = true;
  streetLamps.add(streetPoles, streetBulbs);

  interface LightPoolSpot {
    x: number;
    y: number;
    z: number;
    width: number;
    depth: number;
    quaternion: THREE.Quaternion;
  }
  const poolSpots: LightPoolSpot[] = [];
  const lampGlowSpots: THREE.Vector3[] = [];
  streetSpots.forEach((spot, i) => {
    const f = spot.frame;
    // Il cono di luce del lampione cade sulla corsia dal suo lato, seguendo la pendenza.
    const center = f.pos
      .clone()
      .addScaledVector(f.right, spot.side * (track.halfWidth - 0.9))
      .addScaledVector(f.up, 0.046 + (i % 4) * 0.0012);
    poolSpots.push({
      x: center.x,
      y: center.y,
      z: center.z,
      width: 19.5,
      depth: 27,
      quaternion: f.quaternion,
    });
    const bulb = spot.base.clone().addScaledVector(f.right, spot.side * -1.66);
    bulb.y = spot.base.y + 6.1;
    lampGlowSpots.push(bulb);
  });
  // Anche le torri faro esistenti accendono una pozza ampia di notte.
  towerUs.forEach((u, i) => {
    const f = track.frameAtU(u);
    const center = f.pos
      .clone()
      .addScaledVector(f.up, 0.044 + (i % 3) * 0.0012);
    poolSpots.push({
      x: center.x,
      y: center.y,
      z: center.z,
      width: 34,
      depth: 40,
      quaternion: f.quaternion,
    });
    const side = i % 2 === 0 ? -1 : 1;
    const glow = f.pos.clone().addScaledVector(f.right, side * (towerLateral - 0.6));
    glow.y = (towerBases[i]?.y ?? f.pos.y) + 12.6;
    lampGlowSpots.push(glow);
  });
  const poolGeo = new THREE.PlaneGeometry(1, 1);
  poolGeo.rotateX(-Math.PI / 2);
  const poolMat = new THREE.MeshBasicMaterial({
    map: createLightPoolTexture(),
    color: 0xffdfb2,
    transparent: true,
    opacity: 0.55,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    toneMapped: false,
    polygonOffset: true,
    polygonOffsetFactor: -4,
    polygonOffsetUnits: -4,
  });
  const lightPools = new THREE.InstancedMesh(poolGeo, poolMat, poolSpots.length);
  lightPools.renderOrder = 3;
  lightPools.frustumCulled = false;
  poolSpots.forEach((spot, i) => {
    dummy.position.set(spot.x, spot.y, spot.z);
    dummy.quaternion.copy(spot.quaternion);
    dummy.scale.set(spot.width, 1, spot.depth);
    dummy.updateMatrix();
    lightPools.setMatrixAt(i, dummy.matrix);
  });
  lightPools.instanceMatrix.needsUpdate = true;
  streetLamps.add(lightPools);

  // Aloni luminosi dei lampioni e delle torri: un unico Points additivo, solo di notte.
  const glowGeo = new THREE.BufferGeometry().setFromPoints(lampGlowSpots);
  const glowMat = new THREE.PointsMaterial({
    map: createSparkleTexture(),
    color: 0xffe0aa,
    size: 1.6,
    sizeAttenuation: true,
    transparent: true,
    opacity: 0.85,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    toneMapped: false,
  });
  const lampGlows = new THREE.Points(glowGeo, glowMat);
  lampGlows.renderOrder = 4;
  lampGlows.frustumCulled = false;
  streetLamps.add(lampGlows);

  // ── Meteo ────────────────────────────────────────────────────────────────
  const applyWeather = (mode: WeatherMode): void => {
    const look: WeatherLook = WEATHER_LOOKS[mode];
    applySkyLook(skyUniforms, look.sky);
    background.setHex(look.background);
    fog.color.setHex(look.fog);
    fog.near = look.fogNear;
    fog.far = look.fogFar;
    const envTex = ensureEnvMap(mode);
    if (envTex) scene.environment = envTex;
    scene.environmentIntensity = look.environmentIntensity;

    hemi.color.setHex(look.hemiSky);
    hemi.groundColor.setHex(look.hemiGround);
    hemi.intensity = look.hemiIntensity;
    sunLight.color.setHex(look.keyColor);
    sunLight.intensity = look.keyIntensity;
    fillLight.color.setHex(look.fillColor);
    fillLight.intensity = look.fillIntensity;
    keyDir.set(look.sky.sunDir[0], look.sky.sunDir[1], look.sky.sunDir[2]).normalize();

    // Lampioni e torri: di giorno restano com'erano, di notte si accendono.
    streetLamps.visible = look.streetLamps;
    streetBulbMat.emissiveIntensity = look.streetLamps ? 4.6 : 0;
    lampMat.emissiveIntensity = look.streetLamps ? 4.4 : mode === "rain" ? 1.5 : 2.4;
  };

  const applyQuality = (high: boolean, renderer: THREE.WebGLRenderer): void => {
    sunLight.castShadow = high;
    const size = high ? 2048 : 1024;
    if (sunLight.shadow.mapSize.x !== size) {
      sunLight.shadow.mapSize.set(size, size);
      if (sunLight.shadow.map) {
        sunLight.shadow.map.dispose();
        // Three rigenera la shadow map al prossimo frame
        (sunLight.shadow as unknown as { map: THREE.WebGLRenderTarget | null }).map = null;
      }
    }
    renderer.shadowMap.needsUpdate = true;
  };

  const update = (time: number, camera: THREE.Camera, focus: THREE.Vector3): void => {
    sky.position.copy(camera.position);
    skyUniforms.uTime.value = time;
    sunLight.position.copy(focus).addScaledVector(keyDir, 120);
    sunLight.target.position.copy(focus);
    sunLight.target.updateMatrixWorld();
  };

  const dispose = (): void => {
    scene.remove(group);
    scene.remove(hemi, sunLight, sunLight.target, fillLight);
    scene.environment = null;
    for (const rt of envMaps.values()) rt.dispose();
    envMaps.clear();
    pmrem.dispose();
    const geometries = new Set<THREE.BufferGeometry>();
    const materials = new Set<THREE.Material>();
    group.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (!mesh.isMesh) return;
      if (mesh.geometry) geometries.add(mesh.geometry);
      const list = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      for (const mat of list) if (mat) materials.add(mat);
    });
    for (const geo of geometries) geo.dispose();
    for (const mat of materials) {
      const anyMat = mat as THREE.MeshStandardMaterial;
      for (const key of ["map", "emissiveMap", "normalMap", "roughnessMap"] as const) {
        const tex = anyMat[key] as THREE.Texture | null | undefined;
        if (tex) tex.dispose();
      }
      mat.dispose();
    }
  };

  // Imposta subito il tramonto originale (stessi colori di prima) e prepara la mappa d'ambiente.
  applyWeather("sun");

  return { group, sky, sunLight, fillLight, update, applyQuality, setWeather: applyWeather, dispose };
}
