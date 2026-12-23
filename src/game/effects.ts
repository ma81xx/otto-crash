import * as THREE from "three";
import { clamp01, hash01, mulberry32 } from "./math";
import { weatherRainDrops, weatherSprayLimit } from "./weather";

const RAIN_VERTEX = /* glsl */ `
  attribute float aSeed;
  attribute float aEnd;
  uniform float uTime;
  uniform float uOpacity;
  varying float vAlpha;
  void main() {
    float speed = 17.0 + aSeed * 11.0;
    float fall = mod(position.y - uTime * speed, 20.0);
    float len = 0.5 + aSeed * 0.6;
    vec3 p = vec3(position.x - fall * 0.12, fall - 4.0, position.z);
    if (aEnd > 0.5) {
      p.y += len;
      p.x += len * 0.12;
    }
    vec4 mv = modelViewMatrix * vec4(p, 1.0);
    float dist = -mv.z;
    float fade = smoothstep(0.25, 1.6, dist) * (1.0 - smoothstep(18.0, 28.0, dist));
    vAlpha = uOpacity * fade * (aEnd > 0.5 ? 0.15 : 1.0);
    gl_Position = projectionMatrix * mv;
  }
`;

const RAIN_FRAGMENT = /* glsl */ `
  precision highp float;
  varying float vAlpha;
  uniform vec3 uColor;
  void main() {
    gl_FragColor = vec4(uColor, vAlpha);
  }
`;

const POINT_VERTEX = /* glsl */ `
  attribute float aSize;
  attribute float aAlpha;
  attribute vec3 aColor;
  uniform float uScale;
  varying float vAlpha;
  varying vec3 vColor;
  void main() {
    vAlpha = aAlpha;
    vColor = aColor;
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    gl_PointSize = clamp(aSize * uScale / max(0.6, -mv.z), 1.0, 240.0);
    gl_Position = projectionMatrix * mv;
  }
`;

const SPARK_FRAGMENT = /* glsl */ `
  precision highp float;
  varying float vAlpha;
  varying vec3 vColor;
  void main() {
    vec2 c = gl_PointCoord - 0.5;
    float d = length(c);
    if (d > 0.5) discard;
    float core = smoothstep(0.5, 0.0, d);
    vec3 col = vColor * (1.2 + 3.2 * core * core);
    gl_FragColor = vec4(col, core * vAlpha);
  }
`;

const SMOKE_FRAGMENT = /* glsl */ `
  precision highp float;
  varying float vAlpha;
  varying vec3 vColor;
  void main() {
    vec2 c = gl_PointCoord - 0.5;
    float d = length(c);
    if (d > 0.5) discard;
    float soft = smoothstep(0.5, 0.08, d);
    gl_FragColor = vec4(vColor, soft * soft * vAlpha);
  }
`;

interface Spark {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  life: number;
  maxLife: number;
  size: number;
  r: number;
  g: number;
  b: number;
  drag: number;
  gravity: number;
  stretch: number;
  seed: number;
}

interface Smoke {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  life: number;
  maxLife: number;
  size0: number;
  size1: number;
  alpha: number;
  r: number;
  g: number;
  b: number;
  drag: number;
}

interface Spray {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  life: number;
  maxLife: number;
  size0: number;
  size1: number;
  alpha: number;
  r: number;
  g: number;
  b: number;
  drag: number;
  gravity: number;
}

interface Flash {
  light: THREE.PointLight;
  life: number;
  maxLife: number;
  intensity: number;
}

const MAX_SPARKS = 560;
const MAX_SMOKE = 180;
const MAX_SPRAY = 240;
const MAX_RAIN = 900;
const MAX_SKID_QUADS = 1100;

export class Effects {
  readonly group = new THREE.Group();
  private sparks: Spark[] = [];
  private smokes: Smoke[] = [];
  private spray: Spray[] = [];
  private flashes: Flash[] = [];
  private rainActive = false;
  private sprayLimit = weatherSprayLimit(false);

  private sparkGeo = new THREE.BufferGeometry();
  private sparkPos = new Float32Array(MAX_SPARKS * 3);
  private sparkCol = new Float32Array(MAX_SPARKS * 3);
  private sparkSize = new Float32Array(MAX_SPARKS);
  private sparkAlpha = new Float32Array(MAX_SPARKS);
  private sparkPoints!: THREE.Points;

  private smokeGeo = new THREE.BufferGeometry();
  private smokePos = new Float32Array(MAX_SMOKE * 3);
  private smokeCol = new Float32Array(MAX_SMOKE * 3);
  private smokeSize = new Float32Array(MAX_SMOKE);
  private smokeAlpha = new Float32Array(MAX_SMOKE);
  private smokePoints!: THREE.Points;

  private sparkMat: THREE.ShaderMaterial;
  private smokeMat: THREE.ShaderMaterial;

  private sprayGeo = new THREE.BufferGeometry();
  private sprayPos = new Float32Array(MAX_SPRAY * 3);
  private sprayCol = new Float32Array(MAX_SPRAY * 3);
  private spraySize = new Float32Array(MAX_SPRAY);
  private sprayAlpha = new Float32Array(MAX_SPRAY);
  private sprayPoints!: THREE.Points;
  private sprayMat: THREE.ShaderMaterial;

  private rainGeo = new THREE.BufferGeometry();
  private rainPoints!: THREE.LineSegments;
  private rainMat: THREE.ShaderMaterial;

  // Skid marks
  private skidGeo = new THREE.BufferGeometry();
  private skidPos = new Float32Array(MAX_SKID_QUADS * 6 * 3);
  private skidCursor = 0;
  private skidWritten = 0;
  private skidMesh!: THREE.Mesh;
  private skidLast: Array<{
    valid: boolean;
    px: number;
    py: number;
    pz: number;
    rx: number;
    rz: number;
    side: number;
  }> = [];

  private sparkRng = mulberry32(5519);
  private smokeRng = mulberry32(9931);
  private sprayRng = mulberry32(4421);
  private rainRng = mulberry32(3191);

  constructor(scene: THREE.Scene) {
    this.group.name = "effects";
    scene.add(this.group);

    this.sparkMat = new THREE.ShaderMaterial({
      uniforms: { uScale: { value: 1000 } },
      vertexShader: POINT_VERTEX,
      fragmentShader: SPARK_FRAGMENT,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.smokeMat = new THREE.ShaderMaterial({
      uniforms: { uScale: { value: 1000 } },
      vertexShader: POINT_VERTEX,
      fragmentShader: SMOKE_FRAGMENT,
      transparent: true,
      depthWrite: false,
      blending: THREE.NormalBlending,
    });

    this.sparkGeo.setAttribute("position", new THREE.BufferAttribute(this.sparkPos, 3).setUsage(THREE.DynamicDrawUsage));
    this.sparkGeo.setAttribute("aColor", new THREE.BufferAttribute(this.sparkCol, 3).setUsage(THREE.DynamicDrawUsage));
    this.sparkGeo.setAttribute("aSize", new THREE.BufferAttribute(this.sparkSize, 1).setUsage(THREE.DynamicDrawUsage));
    this.sparkGeo.setAttribute("aAlpha", new THREE.BufferAttribute(this.sparkAlpha, 1).setUsage(THREE.DynamicDrawUsage));
    this.sparkPoints = new THREE.Points(this.sparkGeo, this.sparkMat);
    this.sparkPoints.frustumCulled = false;
    this.sparkPoints.renderOrder = 8;
    this.group.add(this.sparkPoints);

    this.smokeGeo.setAttribute("position", new THREE.BufferAttribute(this.smokePos, 3).setUsage(THREE.DynamicDrawUsage));
    this.smokeGeo.setAttribute("aColor", new THREE.BufferAttribute(this.smokeCol, 3).setUsage(THREE.DynamicDrawUsage));
    this.smokeGeo.setAttribute("aSize", new THREE.BufferAttribute(this.smokeSize, 1).setUsage(THREE.DynamicDrawUsage));
    this.smokeGeo.setAttribute("aAlpha", new THREE.BufferAttribute(this.smokeAlpha, 1).setUsage(THREE.DynamicDrawUsage));
    this.smokePoints = new THREE.Points(this.smokeGeo, this.smokeMat);
    this.smokePoints.frustumCulled = false;
    this.smokePoints.renderOrder = 7;
    this.group.add(this.smokePoints);

    // Spruzzi d'acqua sollevati dalle ruote (solo con pioggia)
    this.sprayMat = new THREE.ShaderMaterial({
      uniforms: { uScale: { value: 1000 } },
      vertexShader: POINT_VERTEX,
      fragmentShader: SMOKE_FRAGMENT,
      transparent: true,
      depthWrite: false,
      blending: THREE.NormalBlending,
    });
    this.sprayGeo.setAttribute("position", new THREE.BufferAttribute(this.sprayPos, 3).setUsage(THREE.DynamicDrawUsage));
    this.sprayGeo.setAttribute("aColor", new THREE.BufferAttribute(this.sprayCol, 3).setUsage(THREE.DynamicDrawUsage));
    this.sprayGeo.setAttribute("aSize", new THREE.BufferAttribute(this.spraySize, 1).setUsage(THREE.DynamicDrawUsage));
    this.sprayGeo.setAttribute("aAlpha", new THREE.BufferAttribute(this.sprayAlpha, 1).setUsage(THREE.DynamicDrawUsage));
    this.sprayPoints = new THREE.Points(this.sprayGeo, this.sprayMat);
    this.sprayPoints.frustumCulled = false;
    this.sprayPoints.renderOrder = 6;
    this.group.add(this.sprayPoints);
    this.clearSprayBuffers();

    // Pioggia: segmenti animati interamente nel vertex shader, un solo draw call.
    const rainPos = new Float32Array(MAX_RAIN * 2 * 3);
    const rainSeed = new Float32Array(MAX_RAIN * 2);
    const rainEnd = new Float32Array(MAX_RAIN * 2);
    for (let i = 0; i < MAX_RAIN; i++) {
      const x = (this.rainRng() * 2 - 1) * 19;
      const y = this.rainRng() * 20;
      const z = (this.rainRng() * 2 - 1) * 19;
      const seed = this.rainRng();
      for (let k = 0; k < 2; k++) {
        const v = i * 2 + k;
        rainPos[v * 3] = x;
        rainPos[v * 3 + 1] = y;
        rainPos[v * 3 + 2] = z;
        rainSeed[v] = seed;
        rainEnd[v] = k;
      }
    }
    this.rainGeo.setAttribute("position", new THREE.BufferAttribute(rainPos, 3));
    this.rainGeo.setAttribute("aSeed", new THREE.BufferAttribute(rainSeed, 1));
    this.rainGeo.setAttribute("aEnd", new THREE.BufferAttribute(rainEnd, 1));
    this.rainGeo.setDrawRange(0, weatherRainDrops(false) * 2);
    this.rainMat = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uOpacity: { value: 0.56 },
        uColor: { value: new THREE.Color(0.72, 0.82, 0.95) },
      },
      vertexShader: RAIN_VERTEX,
      fragmentShader: RAIN_FRAGMENT,
      transparent: true,
      depthWrite: false,
      blending: THREE.NormalBlending,
      fog: false,
    });
    this.rainPoints = new THREE.LineSegments(this.rainGeo, this.rainMat);
    this.rainPoints.frustumCulled = false;
    this.rainPoints.visible = false;
    this.rainPoints.renderOrder = 5;
    this.group.add(this.rainPoints);

    // Skid marks
    this.skidGeo.setAttribute("position", new THREE.BufferAttribute(this.skidPos, 3).setUsage(THREE.DynamicDrawUsage));
    this.skidGeo.setDrawRange(0, 0);
    const skidMat = new THREE.MeshBasicMaterial({
      color: 0x0b0c10,
      transparent: true,
      opacity: 0.58,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -3,
      polygonOffsetUnits: -3,
      side: THREE.DoubleSide,
    });
    this.skidMesh = new THREE.Mesh(this.skidGeo, skidMat);
    this.skidMesh.frustumCulled = false;
    this.skidMesh.renderOrder = 1;
    this.group.add(this.skidMesh);

    for (let i = 0; i < 4; i++) {
      this.skidLast.push({ valid: false, px: 0, py: 0, pz: 0, rx: 0, rz: 0, side: 1 });
    }

    // Luci d'impatto (pool)
    for (let i = 0; i < 3; i++) {
      const light = new THREE.PointLight(0xffa050, 0, 10, 2);
      light.position.set(0, -100, 0);
      this.group.add(light);
      this.flashes.push({ light, life: 0, maxLife: 0.3, intensity: 0 });
    }
  }

  // ───────────────────────────── Meteo: pioggia e spruzzi ─────────────────────────────

  /** Attiva/disattiva pioggia e spruzzi; la qualità regola densità e limiti. */
  setRain(active: boolean, high: boolean): void {
    this.rainActive = active;
    this.rainPoints.visible = active;
    this.rainGeo.setDrawRange(0, weatherRainDrops(high) * 2);
    this.rainMat.uniforms.uOpacity.value = high ? 0.7 : 0.62;
    this.sprayLimit = weatherSprayLimit(high);
    if (!active) {
      this.spray.length = 0;
      this.clearSprayBuffers();
    }
  }

  private clearSprayBuffers(): void {
    this.sprayAlpha.fill(0);
    this.spraySize.fill(0);
    for (let i = 0; i < MAX_SPRAY; i++) {
      this.sprayPos[i * 3 + 1] = -1000;
    }
    this.sprayGeo.attributes.aAlpha.needsUpdate = true;
    this.sprayGeo.attributes.aSize.needsUpdate = true;
    this.sprayGeo.attributes.position.needsUpdate = true;
  }

  /** Spruzzo d'acqua da una ruota bagnata. intensity 0..1. */
  emitSpray(point: THREE.Vector3, velocity: THREE.Vector3, intensity = 0.5, count = 1): void {
    const s = clamp01(intensity);
    for (let i = 0; i < count; i++) {
      if (this.spray.length >= this.sprayLimit) this.spray.shift();
      const r = this.sprayRng;
      const life = 0.32 + r() * 0.36;
      const shade = 0.72 + r() * 0.16;
      const scale = 0.75 + s * 0.5;
      this.spray.push({
        x: point.x + (r() - 0.5) * 0.28,
        y: point.y + 0.06 + r() * 0.14,
        z: point.z + (r() - 0.5) * 0.28,
        // Eredita quasi tutta la velocità dell'auto (scia nel risucchio): lo spruzzo
        // resta visibile attorno alle ruote invece di sparire subito dietro la camera.
        vx: velocity.x * 0.88 + (r() - 0.5) * 2.2,
        vy: 1.0 + r() * 1.6 + s * 1.1,
        vz: velocity.z * 0.88 + (r() - 0.5) * 2.2,
        life,
        maxLife: life,
        size0: (0.18 + r() * 0.14) * scale,
        size1: (0.7 + r() * 0.45) * scale,
        alpha: (0.18 + s * 0.2) * (0.75 + r() * 0.45),
        r: shade * 0.88,
        g: shade * 0.95,
        b: shade,
        drag: 0.995,
        gravity: -3.2,
      });
    }
  }

  /** Polvere chiara sollevata dalle ruote sullo sterrato: stesso pool leggero degli spruzzi. */
  emitDust(point: THREE.Vector3, velocity: THREE.Vector3, intensity = 0.5, count = 1): void {
    const s = clamp01(intensity);
    for (let i = 0; i < count; i++) {
      if (this.spray.length >= this.sprayLimit) this.spray.shift();
      const r = this.sprayRng;
      const life = 0.55 + r() * 0.55;
      const shade = 0.82 + r() * 0.22;
      const scale = 0.85 + s * 0.65;
      this.spray.push({
        x: point.x + (r() - 0.5) * 0.34,
        y: point.y + 0.08 + r() * 0.16,
        z: point.z + (r() - 0.5) * 0.34,
        vx: velocity.x * 0.8 + (r() - 0.5) * 2.4,
        vy: 0.55 + r() * 1.15 + s * 0.75,
        vz: velocity.z * 0.8 + (r() - 0.5) * 2.4,
        life,
        maxLife: life,
        size0: (0.22 + r() * 0.16) * scale,
        size1: (0.85 + r() * 0.55) * scale,
        alpha: (0.12 + s * 0.14) * (0.75 + r() * 0.35),
        r: shade * 0.76,
        g: shade * 0.63,
        b: shade * 0.46,
        drag: 0.988,
        gravity: -0.35,
      });
    }
  }

  /** Aggiorna tempo e posizione della pioggia: il volume segue la telecamera. */
  updateRain(time: number, camera: THREE.Camera): void {
    if (!this.rainActive) return;
    this.rainMat.uniforms.uTime.value = time;
    this.rainPoints.position.copy(camera.position);
  }

  // ───────────────────────────── Scintille ─────────────────────────────

  emitSparks(
    point: THREE.Vector3,
    normal: THREE.Vector3,
    count: number,
    power = 1,
    baseVelocity?: THREE.Vector3,
    spread = 0.85,
  ): void {
    for (let i = 0; i < count; i++) {
      if (this.sparks.length >= MAX_SPARKS) this.sparks.shift();
      const r1 = this.sparkRng();
      const r2 = this.sparkRng();
      const r3 = this.sparkRng();
      const theta = r1 * Math.PI * 2;
      const z = r2 * 2 - 1;
      const r = Math.sqrt(Math.max(0, 1 - z * z));
      const dx = Math.cos(theta) * r;
      const dy = Math.sin(theta) * r;
      const dz = z;
      const speed = (2.2 + r3 * 9.5) * power;
      const dirMix = spread * this.sparkRng();
      const nx = normal.x * (1 - dirMix) + (dx + normal.x * 0.5) * dirMix;
      const ny = normal.y * (1 - dirMix) + (dy * 0.75 + Math.abs(normal.y) * 0.4 + 0.35) * dirMix;
      const nz = normal.z * (1 - dirMix) + (dz + normal.z * 0.5) * dirMix;
      const len = Math.hypot(nx, ny, nz) || 1;
      const bvx = baseVelocity ? baseVelocity.x * 0.55 : 0;
      const bvy = baseVelocity ? baseVelocity.y * 0.4 : 0;
      const bvz = baseVelocity ? baseVelocity.z * 0.55 : 0;
      const hot = this.sparkRng();
      this.sparks.push({
        x: point.x + (this.sparkRng() - 0.5) * 0.14,
        y: point.y + (this.sparkRng() - 0.5) * 0.14,
        z: point.z + (this.sparkRng() - 0.5) * 0.14,
        vx: bvx + (nx / len) * speed,
        vy: bvy + (ny / len) * speed * 0.82 + 0.4,
        vz: bvz + (nz / len) * speed,
        life: 0.28 + this.sparkRng() * 0.62,
        maxLife: 0.9,
        size: (0.045 + this.sparkRng() * 0.075) * Math.sqrt(power),
        r: 1.0,
        g: 0.5 + hot * 0.35,
        b: 0.1 + hot * 0.18,
        drag: 0.985,
        gravity: -11.5,
        stretch: 0.4 + this.sparkRng() * 0.5,
        seed: this.sparkRng() * 100,
      });
    }
  }

  // ───────────────────────────── Fumo ─────────────────────────────

  emitSmoke(
    point: THREE.Vector3,
    count: number,
    opts: {
      velocity?: THREE.Vector3;
      spread?: number;
      rise?: number;
      size?: number;
      alpha?: number;
      dark?: boolean;
      life?: number;
    } = {},
  ): void {
    const spread = opts.spread ?? 0.5;
    const rise = opts.rise ?? 1.1;
    const baseSize = opts.size ?? 0.42;
    const baseAlpha = opts.alpha ?? 0.32;
    const dark = opts.dark ?? false;
    for (let i = 0; i < count; i++) {
      if (this.smokes.length >= MAX_SMOKE) this.smokes.shift();
      const r = this.smokeRng;
      const life = (opts.life ?? 1.9) * (0.7 + r() * 0.65);
      const shade = dark ? 0.12 + r() * 0.08 : 0.6 + r() * 0.22;
      const warm = dark ? 0.02 : 0.06 * r();
      const base = opts.velocity;
      this.smokes.push({
        x: point.x + (r() - 0.5) * spread,
        y: point.y + (r() - 0.5) * spread * 0.6,
        z: point.z + (r() - 0.5) * spread,
        vx: (base ? base.x * 0.35 : 0) + (r() - 0.5) * 1.3,
        vy: (base ? base.y * 0.2 : 0) + rise * (0.5 + r() * 0.9),
        vz: (base ? base.z * 0.35 : 0) + (r() - 0.5) * 1.3,
        life,
        maxLife: life,
        size0: baseSize * (0.55 + r() * 0.55),
        size1: baseSize * (2.3 + r() * 1.6),
        alpha: baseAlpha * (0.65 + r() * 0.55),
        r: shade + warm,
        g: shade,
        b: shade - warm * 0.4,
        drag: 0.982,
      });
    }
  }

  // ───────────────────────────── Lampo ─────────────────────────────

  flash(point: THREE.Vector3, color = 0xffa24a, intensity = 3.2, duration = 0.28): void {
    let slot = this.flashes.find((f) => f.life <= 0);
    if (!slot) {
      slot = this.flashes.reduce((a, b) => (a.life < b.life ? a : b));
    }
    slot.light.position.copy(point);
    slot.light.position.y += 0.35;
    slot.light.color.setHex(color);
    slot.life = duration;
    slot.maxLife = duration;
    slot.intensity = intensity;
  }

  // ───────────────────────────── Frenate / derapate ─────────────────────────────

  /**
   * Aggiorna la scia di gomma di una ruota. active indica se la ruota sta slittando.
   * contactPoint è il punto d'appoggio, rightDir la direzione laterale dell'auto.
   */
  updateSkid(
    wheelIndex: number,
    active: boolean,
    contactPoint: THREE.Vector3 | null,
    rightDir: THREE.Vector3,
    halfWidth = 0.145,
  ): void {
    let last = this.skidLast[wheelIndex];
    if (!last) {
      last = { valid: false, px: 0, py: 0, pz: 0, rx: 0, rz: 0, side: 1 };
      this.skidLast[wheelIndex] = last;
    }
    if (!active || !contactPoint) {
      last.valid = false;
      return;
    }
    let rx = rightDir.x * halfWidth;
    let rz = rightDir.z * halfWidth;
    // corregge eventuali inversioni improvvise del vettore laterale
    if (last.valid && rx * last.rx + rz * last.rz < 0) {
      rx = -rx;
      rz = -rz;
    }
    const px = contactPoint.x;
    const py = contactPoint.y + 0.026;
    const pz = contactPoint.z;
    if (!last.valid) {
      last.valid = true;
      last.px = px;
      last.py = py;
      last.pz = pz;
      last.rx = rx;
      last.rz = rz;
      return;
    }
    const dx = px - last.px;
    const dy = py - last.py;
    const dz = pz - last.pz;
    const dist = Math.hypot(dx, dy, dz);
    if (dist < 0.14) return;
    if (dist > 3.2) {
      last.px = px;
      last.py = py;
      last.pz = pz;
      last.rx = rx;
      last.rz = rz;
      return;
    }
    const aL = [last.px - last.rx, last.py, last.pz - last.rz];
    const aR = [last.px + last.rx, last.py, last.pz + last.rz];
    const bL = [px - rx, py, pz - rz];
    const bR = [px + rx, py, pz + rz];
    const base = this.skidCursor * 18;
    const p = this.skidPos;
    // triangolo 1: aL, bL, aR ; triangolo 2: aR, bL, bR
    p.set(aL, base);
    p.set(bL, base + 3);
    p.set(aR, base + 6);
    p.set(aR, base + 9);
    p.set(bL, base + 12);
    p.set(bR, base + 15);
    this.skidCursor = (this.skidCursor + 1) % MAX_SKID_QUADS;
    this.skidWritten = Math.min(this.skidWritten + 1, MAX_SKID_QUADS);
    const attr = this.skidGeo.getAttribute("position") as THREE.BufferAttribute;
    attr.needsUpdate = true;
    this.skidGeo.setDrawRange(0, this.skidWritten * 6);

    last.px = px;
    last.py = py;
    last.pz = pz;
    last.rx = rx;
    last.rz = rz;
  }

  resetSkids(): void {
    this.skidPos.fill(0);
    this.skidCursor = 0;
    this.skidWritten = 0;
    this.skidGeo.setDrawRange(0, 0);
    (this.skidGeo.getAttribute("position") as THREE.BufferAttribute).needsUpdate = true;
    for (const l of this.skidLast) l.valid = false;
  }

  clearParticles(): void {
    this.sparks.length = 0;
    this.smokes.length = 0;
    this.spray.length = 0;
    this.clearSprayBuffers();
    for (const f of this.flashes) {
      f.life = 0;
      f.light.intensity = 0;
    }
  }

  // ───────────────────────────── Update ─────────────────────────────

  update(dtSim: number, viewportHeight: number, fovRad: number): void {
    const scale = viewportHeight / (2 * Math.tan(fovRad / 2));
    this.sparkMat.uniforms.uScale.value = scale;
    this.smokeMat.uniforms.uScale.value = scale * 1.15;
    this.sprayMat.uniforms.uScale.value = scale * 1.1;

    // Scintille
    const sp = this.sparks;
    for (let i = sp.length - 1; i >= 0; i--) {
      const s = sp[i];
      s.life -= dtSim;
      if (s.life <= 0) {
        sp.splice(i, 1);
        continue;
      }
      s.vy += s.gravity * dtSim;
      const d = Math.pow(s.drag, dtSim * 60);
      s.vx *= d;
      s.vy *= d;
      s.vz *= d;
      s.x += s.vx * dtSim;
      s.y += s.vy * dtSim;
      s.z += s.vz * dtSim;
    }
    for (let i = 0; i < MAX_SPARKS; i++) {
      const p = i * 3;
      if (i < sp.length) {
        const s = sp[i];
        const age = 1 - s.life / s.maxLife;
        const flicker = 0.72 + 0.28 * Math.sin(s.seed * 11.3 + s.life * 46.0);
        this.sparkPos[p] = s.x;
        this.sparkPos[p + 1] = s.y;
        this.sparkPos[p + 2] = s.z;
        const fade = clamp01(s.life / 0.22);
        this.sparkCol[p] = s.r * (1.15 + s.stretch * 0.8);
        this.sparkCol[p + 1] = s.g * (1.1 * flicker);
        this.sparkCol[p + 2] = s.b;
        this.sparkSize[i] = s.size * (1 - age * 0.45);
        this.sparkAlpha[i] = fade * flicker;
      } else {
        this.sparkAlpha[i] = 0;
        this.sparkSize[i] = 0;
        this.sparkPos[p + 1] = -1000;
      }
    }
    const sparkAttrs = this.sparkGeo.attributes;
    (sparkAttrs.position as THREE.BufferAttribute).needsUpdate = true;
    (sparkAttrs.aColor as THREE.BufferAttribute).needsUpdate = true;
    (sparkAttrs.aSize as THREE.BufferAttribute).needsUpdate = true;
    (sparkAttrs.aAlpha as THREE.BufferAttribute).needsUpdate = true;

    // Fumo
    const sm = this.smokes;
    for (let i = sm.length - 1; i >= 0; i--) {
      const s = sm[i];
      s.life -= dtSim;
      if (s.life <= 0) {
        sm.splice(i, 1);
        continue;
      }
      const d = Math.pow(s.drag, dtSim * 60);
      s.vx = s.vx * d + 0.1 * dtSim;
      s.vy = s.vy * d + 0.18 * dtSim;
      s.vz *= d;
      s.x += s.vx * dtSim;
      s.y += s.vy * dtSim;
      s.z += s.vz * dtSim;
    }
    for (let i = 0; i < MAX_SMOKE; i++) {
      const p = i * 3;
      if (i < sm.length) {
        const s = sm[i];
        const t = 1 - s.life / s.maxLife;
        const fadeIn = clamp01(t / 0.12);
        const fadeOut = 1 - clamp01((t - 0.45) / 0.55);
        this.smokePos[p] = s.x;
        this.smokePos[p + 1] = s.y;
        this.smokePos[p + 2] = s.z;
        this.smokeCol[p] = s.r;
        this.smokeCol[p + 1] = s.g;
        this.smokeCol[p + 2] = s.b;
        this.smokeSize[i] = s.size0 + (s.size1 - s.size0) * Math.pow(t, 0.65);
        this.smokeAlpha[i] = s.alpha * fadeIn * fadeOut;
      } else {
        this.smokeAlpha[i] = 0;
        this.smokeSize[i] = 0;
        this.smokePos[p + 1] = -1000;
      }
    }
    const smokeAttrs = this.smokeGeo.attributes;
    (smokeAttrs.position as THREE.BufferAttribute).needsUpdate = true;
    (smokeAttrs.aColor as THREE.BufferAttribute).needsUpdate = true;
    (smokeAttrs.aSize as THREE.BufferAttribute).needsUpdate = true;
    (smokeAttrs.aAlpha as THREE.BufferAttribute).needsUpdate = true;

    // Spruzzi d'acqua
    const sw = this.spray;
    for (let i = sw.length - 1; i >= 0; i--) {
      const s = sw[i];
      s.life -= dtSim;
      if (s.life <= 0) {
        sw.splice(i, 1);
        continue;
      }
      s.vy += s.gravity * dtSim;
      const d = Math.pow(s.drag, dtSim * 60);
      s.vx *= d;
      s.vy *= d;
      s.vz *= d;
      s.x += s.vx * dtSim;
      s.y += s.vy * dtSim;
      s.z += s.vz * dtSim;
    }
    for (let i = 0; i < MAX_SPRAY; i++) {
      const p = i * 3;
      if (i < sw.length) {
        const s = sw[i];
        const t = 1 - s.life / s.maxLife;
        const fadeIn = clamp01(t / 0.1);
        const fadeOut = 1 - clamp01((t - 0.32) / 0.68);
        this.sprayPos[p] = s.x;
        this.sprayPos[p + 1] = s.y;
        this.sprayPos[p + 2] = s.z;
        this.sprayCol[p] = s.r;
        this.sprayCol[p + 1] = s.g;
        this.sprayCol[p + 2] = s.b;
        this.spraySize[i] = s.size0 + (s.size1 - s.size0) * Math.pow(t, 0.62);
        this.sprayAlpha[i] = s.alpha * fadeIn * fadeOut;
      } else {
        this.sprayAlpha[i] = 0;
        this.spraySize[i] = 0;
        this.sprayPos[p + 1] = -1000;
      }
    }
    const sprayAttrs = this.sprayGeo.attributes;
    (sprayAttrs.position as THREE.BufferAttribute).needsUpdate = true;
    (sprayAttrs.aColor as THREE.BufferAttribute).needsUpdate = true;
    (sprayAttrs.aSize as THREE.BufferAttribute).needsUpdate = true;
    (sprayAttrs.aAlpha as THREE.BufferAttribute).needsUpdate = true;

    // Lampioni d'impatto
    for (const f of this.flashes) {
      if (f.life > 0) {
        f.life -= dtSim;
        const k = Math.max(0, f.life / f.maxLife);
        f.light.intensity = f.intensity * k * k;
      } else {
        f.light.intensity = 0;
      }
    }
  }
}

/** Piccola utility per generare un vettore casuale riproducibile. */
export function randomUnitVector(rng: () => number, out = new THREE.Vector3()): THREE.Vector3 {
  const z = rng() * 2 - 1;
  const a = rng() * Math.PI * 2;
  const r = Math.sqrt(Math.max(0, 1 - z * z));
  return out.set(Math.cos(a) * r, z, Math.sin(a) * r);
}

void hash01;
