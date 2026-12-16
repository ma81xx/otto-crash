import * as THREE from "three";
import { createGrassTexture } from "./textures";
import { mulberry32, TAU } from "./math";
import { TRACK, Track } from "./track";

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
    vec3 litHorizon = mix(vec3(0.98, 0.42, 0.28), vec3(1.0, 0.72, 0.42), pow(sd, 2.0));
    col = mix(col, litHorizon, pow(sd, 5.0) * 0.42 * (1.0 - smoothstep(0.0, 0.45, h)));

    // Nubi sottili, stirate verso l'orizzonte
    float cloudLayer = smoothstep(0.015, 0.14, h) * (1.0 - smoothstep(0.34, 0.72, h));
    if (cloudLayer > 0.001) {
      vec2 cuv = d.xz / (d.y + 0.24) * vec2(0.44, 0.62) + vec2(uTime * 0.0035, 0.0);
      float f = fbm(cuv + fbm(cuv * 1.7) * 0.6);
      float streak = fbm(cuv * vec2(0.5, 2.4) + 3.1);
      float cloud = smoothstep(0.52, 0.78, f * 0.72 + streak * 0.36);
      vec3 cloudCol = mix(vec3(0.4, 0.22, 0.32), vec3(1.0, 0.63, 0.4), 0.35 + 0.65 * pow(sd, 2.5));
      col = mix(col, cloudCol, cloud * cloudLayer * 0.72);
    }

    col += uSun * (sunDisc * 11.0 + pow(sd, 180.0) * 1.6 + pow(sd, 26.0) * 0.38 + pow(sd, 6.0) * 0.12);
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
  const skyUniforms = {
    uSunDir: { value: SUN_DIRECTION.clone() },
    uTop: { value: new THREE.Color(0x152752) },
    uMid: { value: new THREE.Color(0xa04a70) },
    uHorizon: { value: new THREE.Color(0xffb467) },
    uSun: { value: new THREE.Color(0xffd394) },
    uTime: { value: 0 },
  };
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
  scene.background = new THREE.Color(0xe99b6e);
  scene.fog = new THREE.Fog(0xea9c72, 140, 650);

  // Mappa d'ambiente generata dal cielo: riflessi credibili su vernice, vetri e cromature.
  try {
    const pmrem = new THREE.PMREMGenerator(renderer);
    const envScene = new THREE.Scene();
    const envSkyMat = skyMat.clone();
    envSkyMat.uniforms.uSunDir.value = SUN_DIRECTION.clone();
    const envSky = new THREE.Mesh(new THREE.SphereGeometry(50, 32, 16), envSkyMat);
    envScene.add(envSky);
    const envRT = pmrem.fromScene(envScene, 0.04, 0.1, 100);
    scene.environment = envRT.texture;
    scene.environmentIntensity = 0.72;
    envSky.geometry.dispose();
    envSkyMat.dispose();
    pmrem.dispose();
  } catch (err) {
    console.warn("Mappa d'ambiente non disponibile", err);
  }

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
  const hillCount = 26;
  const hillGeo = new THREE.SphereGeometry(1, 12, 7, 0, TAU, 0, Math.PI / 2);
  for (let i = 0; i < hillCount; i++) {
    const angle = (i / hillCount) * TAU + (rng() - 0.5) * 0.18;
    const radius = 310 + rng() * 150;
    const height = 52 + rng() * 78;
    const base = 78 + rng() * 80;
    const mesh = new THREE.Mesh(hillGeo, hillMats[Math.floor(rng() * hillMats.length)]);
    mesh.position.set(Math.cos(angle) * radius, -9, Math.sin(angle) * radius);
    mesh.rotation.y = rng() * TAU;
    mesh.scale.set(base * (1.15 + rng() * 0.3), height, base * (0.72 + rng() * 0.25));
    group.add(mesh);
  }

  // ── Alberi ───────────────────────────────────────────────────────────────
  const treeCount = 96;
  const treePoints: Array<{ x: number; z: number; scale: number; tint: number }> = [];
  const start = track.frameAtU(TRACK.START_U);
  const standCenter = start.pos.clone().addScaledVector(start.right, 18.5);
  let guard = 0;
  while (treePoints.length < treeCount && guard < 5000) {
    guard++;
    const x = (rng() - 0.5) * 330;
    const z = (rng() - 0.5) * 240;
    if (Math.hypot(x, z) > 190) continue;
    let minDist = Infinity;
    for (let i = 0; i < track.samples.length; i += 2) {
      const p = track.samples[i].pos;
      const d = circleDistance(x, z, p.x, p.z);
      if (d < minDist) minDist = d;
    }
    if (minDist < TRACK.WALL_OFFSET + 5.2) continue;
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
  const standFront = TRACK.WALL_OFFSET + TRACK.WALL_THICKNESS + 3.1;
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
  towerUs.forEach((u, idx) => {
    const f = track.frameAtU(u);
    const side = idx % 2 === 0 ? -1 : 1;
    // evita di piazzare torri sotto il cavalcavia
    const base = f.pos.clone().addScaledVector(f.right, side * (TRACK.WALL_OFFSET + 5.0));
    const tower = new THREE.Group();
    tower.position.set(base.x, 0, base.z);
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
    sunLight.position.copy(focus).addScaledVector(SUN_DIRECTION, 120);
    sunLight.target.position.copy(focus);
    sunLight.target.updateMatrixWorld();
  };

  return { group, sky, sunLight, fillLight, update, applyQuality };
}
