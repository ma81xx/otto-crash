import * as THREE from "three";
import RAPIER from "@dimforge/rapier3d-compat";
import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { RenderPass } from "three/addons/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/addons/postprocessing/UnrealBloomPass.js";
import { ShaderPass } from "three/addons/postprocessing/ShaderPass.js";
import { OutputPass } from "three/addons/postprocessing/OutputPass.js";

import { Track, TRACK, type StaticSurface, type TrackFrame } from "./track";
import { buildEnvironment, type Environment } from "./environment";
import {
  Car,
  type CarInput,
  type ColliderZone,
  type DamageReport,
} from "./car";
import { DebrisSystem } from "./debris";
import { Effects } from "./effects";
import { GameAudio } from "./audio";
import { CameraDirector, type CameraContext, type ShotInfo } from "./camera";
import { InputController } from "./input";
import { prefersTouchControls, TouchControls } from "./touch";
import { FullscreenController } from "./fullscreen";
import { GameUI, type CinemaCaption, type HudData, type QualityLevel } from "./ui";
import { clamp, clamp01, formatTime } from "./math";
import { canInstall, onInstallAvailabilityChange, promptInstall } from "../pwa";

const PHYSICS_STEP = 1 / 120;
const FIXED_STEP_MAX = 8;
const BEST_LAP_KEY = "otto.bestLap.v1";
const QUALITY_KEY = "otto.quality.v2";
const MUTE_KEY = "otto.muted.v1";
const SLOWMO_TRIGGER_SEVERITY = 2.2;
const COLLISION_GAIN = 0.5;

const CinematicShader = {
  uniforms: {
    tDiffuse: { value: null as THREE.Texture | null },
    uSlow: { value: 0 },
    uTime: { value: 0 },
    uVignette: { value: 0.34 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    precision highp float;
    uniform sampler2D tDiffuse;
    uniform float uSlow;
    uniform float uTime;
    uniform float uVignette;
    varying vec2 vUv;

    vec3 sampleScene(vec2 uv) {
      return texture2D(tDiffuse, clamp(uv, vec2(0.001), vec2(0.999))).rgb;
    }

    void main() {
      vec2 uv = vUv;
      vec2 centered = uv - 0.5;
      float r = length(centered * vec2(1.0, 0.82));
      float slow = clamp(uSlow, 0.0, 1.0);

      // Aberrazione cromatica solo durante il rallentatore, più intensa ai bordi.
      vec3 col;
      float ca = 0.0048 * slow * smoothstep(0.08, 0.72, r);
      if (ca > 0.00002) {
        col.r = sampleScene(uv + centered * ca).r;
        col.g = sampleScene(uv).g;
        col.b = sampleScene(uv - centered * ca).b;
      } else {
        col = sampleScene(uv);
      }

      // Vignettatura e leggera compressione del contrasto
      float vig = smoothstep(0.95, 0.25, r);
      col *= mix(1.0, mix(0.66, 1.0, vig), 0.8 + 0.15 * slow);

      float luma = dot(col, vec3(0.2126, 0.7152, 0.0722));
      col = mix(vec3(luma), col, 0.94 - 0.07 * slow);
      col = pow(max(col, vec3(0.0)), vec3(0.985));

      // Grana pellicola molto leggera
      float grain = fract(sin(dot(uv * vec2(1237.0, 811.0) + uTime * 0.37, vec2(12.9898, 78.233))) * 43758.5453) - 0.5;
      col += grain * (0.012 + 0.012 * slow);

      gl_FragColor = vec4(col, 1.0);
    }
  `,
};

interface TrackProgress {
  u: number;
  sampleIndex: number;
  lapRunning: boolean;
  lapTime: number;
  bestLap: number | null;
  completedLaps: number;
  nextCp: number;
  sector: number;
}

interface ContactBurst {
  key: string;
  zone: ColliderZone;
  surface: StaticSurface;
  startTime: number;
  lastTime: number;
  totalDv: number;
  weight: number;
  px: number;
  py: number;
  pz: number;
  lx: number;
  ly: number;
  lz: number;
  events: number;
  speedKmh: number;
}

interface PendingForceEvent {
  own: number;
  other: number;
  force: number;
}

export interface DebugState {
  state: string;
  quality: QualityLevel;
  speedKmh: number;
  forwardSpeed: number;
  rpm: number;
  gear: string;
  position: [number, number, number];
  u: number;
  lapRunning: boolean;
  lapTime: number;
  bestLap: number | null;
  completedLaps: number;
  nextCp: number;
  score: number;
  crashes: number;
  integrity: number;
  engineHealth: number;
  cinemaActive: boolean;
  cinemaElapsed: number;
  timeScale: number;
  shot: ShotInfo | null;
  cameraMode: string;
  debris: { glass: number; parts: number };
  parts: { attachedPanels: number; attachedParts: number; intactGlass: number };
  panelHealth: Record<string, number>;
  fps: number;
  simTime: number;
  wheelsOnGround: number;
  lastImpact: { panel: string; severity: number; dentDepth: number; detached: string[] } | null;
}

export class Game {
  private renderer!: THREE.WebGLRenderer;
  private scene!: THREE.Scene;
  private camera!: THREE.PerspectiveCamera;
  private composer: EffectComposer | null = null;
  private gradePass: ShaderPass | null = null;
  private bloomPass: UnrealBloomPass | null = null;
  private world!: RAPIER.World;
  private eventQueue!: RAPIER.EventQueue;
  private track!: Track;
  private env!: Environment;
  private car!: Car;
  private debris!: DebrisSystem;
  private effects!: Effects;
  private audio = new GameAudio();
  private director!: CameraDirector;
  private input = new InputController();
  private touch!: TouchControls;
  private touchMode = false;
  private fullscreen = new FullscreenController((state) => this.ui.setFullscreenState(state));
  private stopInstallListener: (() => void) | null = null;
  private ui!: GameUI;
  private spawnFrame!: TrackFrame;

  private state: "menu" | "playing" | "paused" = "menu";
  private quality: QualityLevel = "low";
  private audioMuted = false;

  private accumulator = 0;
  private simTime = 0;
  private elapsedReal = 0;
  private lastTime = 0;
  private raf = 0;
  private fps = 60;
  private fpsAccum = 0;
  private fpsFrames = 0;

  private progress: TrackProgress = {
    u: TRACK.SPAWN_U,
    sampleIndex: Math.floor(TRACK.SPAWN_U * TRACK.SAMPLES),
    lapRunning: false,
    lapTime: 0,
    bestLap: null,
    completedLaps: 0,
    nextCp: 0,
    sector: 1,
  };
  private score = 0;
  private crashes = 0;
  private contactBursts = new Map<string, ContactBurst>();
  private pendingEvents: PendingForceEvent[] = [];
  private pendingCameraSnap = false;
  private cinemaUiActive = false;
  private lastReport: DamageReport | null = null;
  private speedBeforeStep = 0;
  private debugInput: CarInput | null = null;

  private tmpV1 = new THREE.Vector3();
  private tmpV2 = new THREE.Vector3();
  private tmpV3 = new THREE.Vector3();
  private tmpV4 = new THREE.Vector3();
  private tmpQ = new THREE.Quaternion();

  // ───────────────────────────── Init ─────────────────────────────

  async init(canvas: HTMLCanvasElement): Promise<void> {
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      alpha: false,
      stencil: false,
      powerPreference: "high-performance",
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.0;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;

    this.scene = new THREE.Scene();
    this.world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
    this.world.timestep = PHYSICS_STEP;
    this.eventQueue = new RAPIER.EventQueue(true);

    this.track = new Track(this.scene, this.world);
    this.env = buildEnvironment(this.scene, this.track, this.renderer);
    this.effects = new Effects(this.scene);
    this.debris = new DebrisSystem(this.world, this.scene);
    this.spawnFrame = this.track.frameAtU(TRACK.SPAWN_U);
    this.car = new Car(this.scene, this.world, this.debris, this.effects, this.audio, this.spawnFrame);
    this.director = new CameraDirector(window.innerWidth / Math.max(1, window.innerHeight), this.track);
    this.camera = this.director.camera;

    this.loadSettings();
    this.ui = new GameUI({
      onStart: () => this.startGame(),
      onResume: () => this.resumeGame(),
      onRestart: () => this.restartFromPause(),
      onQuality: (q) => this.applyQuality(q),
      onAudioToggle: () => this.toggleAudio(),
      onFullscreen: () => {
        void this.fullscreen.toggle();
      },
      onInstall: () => {
        void promptInstall();
      },
    });
    this.ui.setQuality(this.quality);
    this.ui.setAudioMuted(this.audioMuted);
    this.audio.setMuted(this.audioMuted);
    this.ui.setLoadingSub("CALIBRAZIONE DELLA REGIA…");

    this.fullscreen.attach();
    this.fullscreen.sync();
    this.stopInstallListener = onInstallAvailabilityChange((available) => this.ui.setInstallAvailable(available));
    this.ui.setInstallAvailable(canInstall());

    this.touch = new TouchControls({
      onDrive: (state) => this.input.setTouchState(state),
      onCamera: () => this.cycleCamera(),
      onRecover: () => this.recoverCar(false),
      onPause: () => this.pauseGame(),
    });
    this.applyTouchMode(prefersTouchControls());

    this.input.attach();
    window.addEventListener("keydown", this.onKeyDown);
    window.addEventListener("resize", this.onResize);
    document.addEventListener("visibilitychange", this.onVisibility);
    canvas.addEventListener("pointerdown", () => canvas.focus({ preventScroll: true }));

    this.progress.sampleIndex = Math.floor(TRACK.SPAWN_U * TRACK.SAMPLES) % TRACK.SAMPLES;
    this.applyQuality(this.quality, true);
    this.syncMenuCamera(0.016);
    this.installDebugApi();

    this.lastTime = performance.now();
    this.raf = requestAnimationFrame(this.frame);
  }

  private loadSettings(): void {
    try {
      const q = localStorage.getItem(QUALITY_KEY);
      if (q === "high" || q === "low") this.quality = q;
      const mute = localStorage.getItem(MUTE_KEY);
      if (mute === "1") this.audioMuted = true;
      const best = Number(localStorage.getItem(BEST_LAP_KEY));
      if (Number.isFinite(best) && best > 4 && best < 600) this.progress.bestLap = best;
    } catch {
      // localStorage può essere disabilitato: nessun problema.
    }
  }

  private saveSetting(key: string, value: string): void {
    try {
      localStorage.setItem(key, value);
    } catch {
      // ignora
    }
  }

  private applyQuality(quality: QualityLevel, initial = false): void {
    this.quality = quality;
    this.ui.setQuality(quality);
    if (!initial) this.saveSetting(QUALITY_KEY, quality);
    this.renderer.setPixelRatio(this.desiredPixelRatio(quality));
    this.env.applyQuality(quality === "high", this.renderer);
    this.buildComposer();
    this.resize();
  }

  private buildComposer(): void {
    if (this.composer) {
      this.composer.dispose();
      this.composer = null;
      this.gradePass = null;
      this.bloomPass = null;
    }
    if (this.quality !== "high") return;
    const w = window.innerWidth;
    const h = window.innerHeight;
    const composer = new EffectComposer(this.renderer);
    composer.setPixelRatio(this.renderer.getPixelRatio());
    composer.setSize(w, h);
    const renderPass = new RenderPass(this.scene, this.camera);
    composer.addPass(renderPass);
    const bloom = new UnrealBloomPass(new THREE.Vector2(w, h), 0.22, 0.36, 1.18);
    composer.addPass(bloom);
    const grade = new ShaderPass(CinematicShader);
    composer.addPass(grade);
    composer.addPass(new OutputPass());
    this.composer = composer;
    this.bloomPass = bloom;
    this.gradePass = grade;
  }

  private desiredPixelRatio(quality: QualityLevel): number {
    const dpr = window.devicePixelRatio || 1;
    const pixels = Math.max(1, window.innerWidth * window.innerHeight);
    const maxPixels = quality === "high" ? 3_600_000 : 2_100_000;
    const budget = Math.max(0.6, Math.sqrt(maxPixels / pixels));
    return quality === "high" ? Math.min(dpr, 1.75, budget) : Math.min(dpr, 1, budget);
  }

  private resize(): void {
    const w = Math.max(1, window.innerWidth);
    const h = Math.max(1, window.innerHeight);
    const ratio = this.desiredPixelRatio(this.quality);
    if (Math.abs(this.renderer.getPixelRatio() - ratio) > 0.001) this.renderer.setPixelRatio(ratio);
    this.renderer.setSize(w, h, false);
    this.director?.setAspect(w / h);
    if (this.composer) {
      this.composer.setPixelRatio(this.renderer.getPixelRatio());
      this.composer.setSize(w, h);
      this.bloomPass?.setSize(w, h);
    }
  }

  private applyTouchMode(enabled: boolean): void {
    this.touchMode = enabled;
    this.ui.setTouchMode(enabled);
    this.touch.setEnabled(enabled);
    if (!enabled) {
      this.input.clearTouchState();
    } else if (this.state === "playing" && window.innerWidth < window.innerHeight) {
      this.pauseGame();
    }
  }

  private onResize = (): void => {
    this.resize();
    // In verticale il gioco è coperto dall'invito a ruotare: meglio non lasciarlo correre.
    if (this.touchMode && window.innerWidth < window.innerHeight && this.state === "playing") {
      this.pauseGame();
    }
  };

  private onVisibility = (): void => {
    if (document.hidden && this.state === "playing") this.pauseGame();
  };

  // ───────────────────────────── Input & stato ─────────────────────────────

  private onKeyDown = (e: KeyboardEvent): void => {
    if (e.repeat) return;
    if (e.code === "KeyF") {
      e.preventDefault();
      void this.fullscreen.toggle();
      return;
    }
    if (e.code === "Enter") {
      if (this.state === "menu") {
        e.preventDefault();
        this.startGame();
      } else if (this.state === "paused") {
        e.preventDefault();
        this.resumeGame();
      }
      return;
    }
    if (e.code === "Escape" || e.code === "KeyP") {
      if (this.state === "playing") {
        e.preventDefault();
        this.pauseGame();
      } else if (this.state === "paused") {
        e.preventDefault();
        this.resumeGame();
      }
      return;
    }
    if (this.state !== "playing") return;
    if (e.code === "KeyC") {
      this.cycleCamera();
    } else if (e.code === "KeyR") {
      this.recoverCar(false);
    } else if (e.code === "KeyM") {
      this.toggleAudio();
    }
  };

  private cycleCamera(): void {
    if (this.state !== "playing") return;
    const name = this.director.cycleCameraMode();
    this.ui.showToast(`TELECAMERA · ${name}`, 1300);
  }

  private releaseDriveInput(): void {
    this.touch.releaseAll();
    this.input.releaseAll();
  }

  private cameraContext(mode: "menu" | "drive"): CameraContext {
    const pos = this.car.position(new THREE.Vector3());
    return {
      mode,
      carPos: pos,
      carForward: this.car.forwardVector(new THREE.Vector3()),
      carRight: this.car.rightVector(new THREE.Vector3()),
      carVelocity: this.car.velocity(new THREE.Vector3()),
      speedKmh: this.car.telemetry.speedKmh,
    };
  }

  private syncMenuCamera(dt: number): void {
    this.director.update(dt, this.cameraContext("menu"));
  }

  private startGame(): void {
    if (this.state !== "menu") return;
    this.audio.init();
    this.audio.setMuted(this.audioMuted);
    this.audio.resume();
    this.audio.uiClick();
    this.state = "playing";
    this.ui.hideMenu();
    this.resetSession();
    this.ui.showToast(
      this.touchMode ? "GAS A DESTRA · STERZO A SINISTRA" : "PREMI W PER ACCELERARE · C CAMBIA TELECAMERA",
      2600,
    );
  }

  private resetSession(): void {
    this.car.repair();
    this.debris.clearAll();
    this.effects.clearParticles();
    this.effects.resetSkids();
    this.car.placeAt(this.spawnFrame, 0);
    this.contactBursts.clear();
    this.pendingEvents.length = 0;
    this.progress.u = TRACK.SPAWN_U;
    this.progress.sampleIndex = Math.floor(TRACK.SPAWN_U * TRACK.SAMPLES) % TRACK.SAMPLES;
    this.progress.lapRunning = false;
    this.progress.lapTime = 0;
    this.progress.completedLaps = 0;
    this.progress.nextCp = 0;
    this.progress.sector = 1;
    this.score = 0;
    this.crashes = 0;
    this.lastReport = null;
    this.accumulator = 0;
    this.simTime = 0;
    this.cinemaUiActive = false;
    this.ui.setCinema(false);
    this.input.resetAxes();
    this.releaseDriveInput();
    this.director.resetForSession();
    this.director.snapToChase(this.cameraContext("drive"));
    this.ui.updateHud(this.buildHudData(), true);
  }

  private pauseGame(): void {
    if (this.state !== "playing") return;
    this.state = "paused";
    this.releaseDriveInput();
    this.audio.suspend();
    this.ui.showPause({
      best: this.progress.bestLap,
      crashes: this.crashes,
      score: this.score,
    });
  }

  private resumeGame(): void {
    if (this.state !== "paused") return;
    this.state = "playing";
    this.input.resetAxes();
    this.audio.resume();
    this.ui.hidePause();
    this.lastTime = performance.now();
  }

  private restartFromPause(): void {
    if (this.state !== "paused") return;
    this.state = "playing";
    this.audio.resume();
    this.ui.hidePause();
    this.resetSession();
    this.ui.showToast("SESSIONE RIPRISTINATA · SI RIPARTE DALLA GRIGLIA", 2200);
  }

  private toggleAudio(): void {
    this.audioMuted = !this.audioMuted;
    if (!this.audio.ready) this.audio.init();
    this.audio.setMuted(this.audioMuted);
    this.ui.setAudioMuted(this.audioMuted);
    this.saveSetting(MUTE_KEY, this.audioMuted ? "1" : "0");
    if (!this.audioMuted) this.audio.uiClick();
  }

  private recoverCar(auto: boolean): void {
    if (this.state !== "playing") return;
    const frame = this.track.frameAtU(this.progress.u);
    this.director.cancelCinema();
    this.cinemaUiActive = false;
    this.ui.setCinema(false);
    this.car.recover(frame);
    this.progress.sampleIndex = Math.floor(this.progress.u * TRACK.SAMPLES) % TRACK.SAMPLES;
    this.contactBursts.clear();
    this.accumulator = 0;
    this.input.resetAxes();
    this.releaseDriveInput();
    this.pendingCameraSnap = true;
    this.ui.showToast(auto ? "AUTO RIBALTATA · RECUPERO IN PISTA" : "AUTO RECUPERATA IN PISTA", 1600);
  }

  // ───────────────────────────── Game loop ─────────────────────────────

  private frame = (now: number): void => {
    this.raf = requestAnimationFrame(this.frame);
    const rawDt = (now - this.lastTime) / 1000;
    this.lastTime = now;
    const realDt = Math.min(0.05, Math.max(0.0005, rawDt));
    this.elapsedReal += realDt;
    this.fpsAccum += Math.min(0.25, Math.max(0.0005, rawDt));
    this.fpsFrames++;
    if (this.fpsAccum >= 0.5) {
      this.fps = this.fpsFrames / this.fpsAccum;
      this.fpsAccum = 0;
      this.fpsFrames = 0;
    }

    if (this.state === "playing") {
      const simScale = this.director.timeScale;
      this.accumulator += realDt * simScale;
      let steps = 0;
      while (this.accumulator >= PHYSICS_STEP && steps < FIXED_STEP_MAX) {
        const drive = this.debugInput ? { ...this.debugInput } : this.input.sample(PHYSICS_STEP);
        this.fixedUpdate(PHYSICS_STEP, drive);
        this.accumulator -= PHYSICS_STEP;
        steps++;
      }
      if (steps >= FIXED_STEP_MAX) this.accumulator = Math.min(this.accumulator, PHYSICS_STEP);

      const simDt = realDt * simScale;
      const viewportH = Math.max(1, window.innerHeight);
      this.effects.update(simDt, viewportH, THREE.MathUtils.degToRad(this.camera.fov));
      this.debris.update(simDt);
    }

    if (this.state !== "paused") {
      const ctx = this.cameraContext(this.state === "menu" ? "menu" : "drive");
      if (this.pendingCameraSnap) {
        this.director.snapToChase(ctx);
        this.pendingCameraSnap = false;
      } else {
        this.director.update(realDt, ctx);
      }
      if (this.cinemaUiActive && !this.director.cinemaActive) {
        this.ui.setCinema(false);
        this.cinemaUiActive = false;
      }
    }

    if (this.state === "playing") {
      this.updateAudio(realDt);
      this.ui.updateHud(this.buildHudData());
    }

    if (this.gradePass) {
      this.gradePass.uniforms.uSlow.value = this.director.slowMo;
      this.gradePass.uniforms.uTime.value = this.elapsedReal;
    }

    const focus = this.car.position(this.tmpV3);
    this.env.update(this.elapsedReal, this.camera, focus);
    this.render();
  };

  private fixedUpdate(dt: number, input: CarInput): void {
    this.simTime += dt;
    this.speedBeforeStep = this.car.telemetry.speedKmh;
    this.car.preStep(dt, input);
    this.world.step(this.eventQueue);
    this.car.postStep(dt, input);
    this.processContactEvents(dt);
    this.finalizeContactBursts();
    this.updateProgress(dt);
    this.updateRecoveryCheck();
  }

  private render(): void {
    if (this.composer && this.quality === "high") {
      this.composer.render();
    } else {
      this.renderer.render(this.scene, this.camera);
    }
  }

  private updateAudio(dt: number): void {
    const t = this.car.telemetry;
    const rpm = t.rpm + (t.throttle > 0.15 && t.airborne ? 700 * t.throttle : 0);
    this.audio.update(dt, {
      active: true,
      rpm,
      throttle: t.throttle,
      brake: t.brake,
      speedNorm: clamp01(t.speed / 72),
      slip: t.slip,
      slowMo: this.director.slowMo,
      engineHealth: t.engineHealth,
    });
  }

  // ───────────────────────────── Progresso e giri ─────────────────────────────

  private updateProgress(dt: number): void {
    const pos = this.car.position(this.tmpV1);
    const prevU = this.progress.u;
    const nearest = this.track.nearest(pos, this.progress.sampleIndex, 26);
    const u = this.track.refineU(pos, nearest);
    this.progress.sampleIndex = nearest.index;
    this.progress.u = u;

    // Passaggio dal traguardo (avanti): ultimo quarto -> primo quarto
    const crossedStart = prevU > 0.8 && u < 0.2;
    if (crossedStart) {
      if (!this.progress.lapRunning) {
        this.progress.lapRunning = true;
        this.progress.lapTime = 0;
        this.progress.nextCp = 0;
      } else if (this.progress.nextCp >= 4) {
        const lap = this.progress.lapTime;
        this.progress.completedLaps++;
        this.progress.lapTime = 0;
        this.progress.nextCp = 0;
        if (this.progress.bestLap === null || lap < this.progress.bestLap) {
          this.progress.bestLap = lap;
          this.saveSetting(BEST_LAP_KEY, String(lap));
          this.ui.showToast(`NUOVO MIGLIOR GIRO · ${formatTime(lap)}`, 2600);
        } else {
          this.ui.showToast(`GIRO COMPLETATO · ${formatTime(lap)}`, 1700);
        }
      } else {
        // Giro non valido (checkpoint saltati): si riparte con il cronometro azzerato.
        this.progress.lapTime = 0;
        this.progress.nextCp = 0;
      }
    }

    // Checkpoint in ordine: 1/8, 3/8, 5/8, 7/8
    while (this.progress.lapRunning && this.progress.nextCp < TRACK.CP_US.length) {
      const cp = TRACK.CP_US[this.progress.nextCp];
      const forward = u - prevU;
      if (prevU < cp && u >= cp && forward < 0.2) {
        this.progress.nextCp++;
      } else {
        break;
      }
    }

    this.progress.sector = this.progress.lapRunning ? Math.min(4, Math.floor(u * 4) + 1) : 1;
    if (this.progress.lapRunning) this.progress.lapTime += dt;
  }

  private updateRecoveryCheck(): void {
    const pos = this.car.position(this.tmpV1);
    if (this.car.isFlipped() || pos.y < -2.5) {
      this.recoverCar(true);
    }
  }

  // ───────────────────────────── Collisioni e danni ─────────────────────────────

  private processContactEvents(dt: number): void {
    this.pendingEvents.length = 0;
    const carZones = this.car.colliderZones;
    this.eventQueue.drainContactForceEvents((ev) => {
      const h1 = ev.collider1();
      const h2 = ev.collider2();
      const z1 = carZones.get(h1);
      const z2 = carZones.get(h2);
      if (z1 && !z2) {
        this.pendingEvents.push({ own: h1, other: h2, force: ev.totalForceMagnitude() });
      } else if (z2 && !z1) {
        this.pendingEvents.push({ own: h2, other: h1, force: ev.totalForceMagnitude() });
      }
    });

    // Trasforma i punti di contatto nello spazio locale dell'auto ADESSO,
    // cioè mentre l'urto è in corso: il telaio nel frattempo si muove.
    const carPos = this.car.group.position;
    const carInvQuat = this.tmpQ.copy(this.car.group.quaternion).invert();
    for (const e of this.pendingEvents) {
      const zone = carZones.get(e.own);
      if (!zone) continue;
      const surface = this.track.staticSurfaces.get(e.other);
      if (!surface || surface === "road") continue;
      if (!(e.force > 0)) continue;

      const ownCollider = this.world.getCollider(e.own);
      const otherCollider = this.world.getCollider(e.other);
      if (!ownCollider || !otherCollider) continue;

      const point = this.findContactPoint(ownCollider, otherCollider);
      if (!point) continue;
      // Piccolo filtro: i contatti sul fondo o sul tetto dell'auto non sono urti laterali.
      const impulse = e.force * dt;
      const dv = impulse / this.car.mass;
      if (dv <= 0.0001) continue;

      const key = `${zone}|${surface}`;
      const simTime = this.simTime;
      let burst = this.contactBursts.get(key);
      if (!burst) {
        burst = {
          key,
          zone,
          surface,
          startTime: simTime,
          lastTime: simTime,
          totalDv: 0,
          weight: 0,
          px: 0,
          py: 0,
          pz: 0,
          lx: 0,
          ly: 0,
          lz: 0,
          events: 0,
          speedKmh: this.speedBeforeStep,
        };
        this.contactBursts.set(key, burst);
      }
      burst.speedKmh = Math.max(burst.speedKmh, this.speedBeforeStep);
      burst.lastTime = simTime;
      burst.totalDv += dv;
      burst.weight += dv;
      burst.px += point.x * dv;
      burst.py += point.y * dv;
      burst.pz += point.z * dv;
      const local = this.tmpV4.copy(point).sub(carPos).applyQuaternion(carInvQuat);
      burst.lx += local.x * dv;
      burst.ly += local.y * dv;
      burst.lz += local.z * dv;
      burst.events++;
    }
  }

  private finalizeContactBursts(): void {
    const simTime = this.simTime;
    for (const [key, burst] of this.contactBursts) {
      const idle = simTime - burst.lastTime;
      const duration = simTime - burst.startTime;
      if (idle > 0.052 || duration > 0.46) {
        this.contactBursts.delete(key);
        this.resolveBurst(burst);
      }
    }
  }

  private findContactPoint(own: RAPIER.Collider, other: RAPIER.Collider): THREE.Vector3 | null {
    let sx = 0;
    let sy = 0;
    let sz = 0;
    let n = 0;
    this.world.contactPair(own, other, (manifold) => {
      const count = Math.min(6, manifold.numSolverContacts());
      for (let i = 0; i < count; i++) {
        const p = manifold.solverContactPoint(i);
        if (p) {
          sx += p.x;
          sy += p.y;
          sz += p.z;
          n++;
        }
      }
    });
    if (n > 0) return new THREE.Vector3(sx / n, sy / n, sz / n);
    // Fallback: punto tra i centri dei due collider, spostato verso l'auto.
    const a = own.translation();
    const b = other.translation();
    return new THREE.Vector3(a.x + (b.x - a.x) * 0.6, a.y + (b.y - a.y) * 0.4 + 0.1, a.z + (b.z - a.z) * 0.6);
  }

  private resolveBurst(burst: ContactBurst): void {
    if (burst.weight <= 0) return;
    const severity = burst.totalDv * COLLISION_GAIN;
    if (severity < 0.16) return;
    const localPoint = new THREE.Vector3(burst.lx / burst.weight, burst.ly / burst.weight, burst.lz / burst.weight);
    // Direzione "verso l'interno" dell'auto: deforma la lamiera verso il centro.
    const localInward = new THREE.Vector3(-localPoint.x, -localPoint.y * 0.35, -localPoint.z);
    if (localInward.lengthSq() < 1e-5) localInward.set(0, 1, 0);
    localInward.normalize();

    const speedBefore = burst.speedKmh;
    // Il danno usa il punto congelato al momento dell'urto, nello spazio locale.
    const report = this.car.applyLocalImpact(localPoint, localInward.clone(), severity, burst.zone);
    if (report) this.lastReport = report;
    // Effetti e regia usano la posa attuale dell'auto, coerente con il pannello deformato.
    const centerWorld = this.car.group.localToWorld(localPoint.clone());
    const carPos = this.car.position(this.tmpV2);
    const inward = new THREE.Vector3().copy(carPos).sub(centerWorld);
    inward.y *= 0.35;
    if (inward.lengthSq() < 1e-5) inward.copy(localInward).applyQuaternion(this.car.group.quaternion);
    inward.normalize();

    const carVel = this.car.velocity(this.tmpV4);
    const outDir = inward.clone().negate();

    // Scintille, lampo, fumo
    const sparkCount = Math.round(Math.min(70, 6 + severity * 10));
    this.effects.emitSparks(centerWorld, outDir, sparkCount, 0.7 + severity * 0.16, carVel, 0.85);
    this.effects.flash(centerWorld, 0xff9f4a, 2.2 + severity * 0.8, 0.22 + Math.min(0.16, severity * 0.02));
    if (severity > 0.9) {
      this.effects.emitSmoke(centerWorld, 2 + Math.round(Math.min(5, severity)), {
        velocity: carVel,
        spread: 0.5,
        rise: 0.7,
        size: 0.42,
        alpha: 0.2 + Math.min(0.15, severity * 0.025),
        life: 1.6,
      });
    }
    this.director.addShake(clamp(0.04 + severity * 0.035, 0.04, 0.32));

    // Audio
    if (report && report.glassJustShattered) {
      // Il suono del vetro è già stato avviato da Car.shatterPane.
    }
    if (severity >= 0.55) {
      this.audio.impact(clamp01((severity - 0.3) / 5.2), false);
    } else {
      this.audio.scrape(clamp01(severity / 0.8));
    }

    if (!report) return;

    // Punteggio
    const gained =
      Math.round(severity * 80) +
      report.detached.length * 230 +
      (report.glassJustShattered ? 95 : 0);
    this.score += Math.max(0, gained);

    // Regia slow-motion
    const worthCinema =
      severity >= SLOWMO_TRIGGER_SEVERITY &&
      (report.detached.length > 0 || report.glassJustShattered || report.critical || severity >= 3.1);

    if (worthCinema && this.director.canTrigger()) {
      const forward = this.car.forwardVector(new THREE.Vector3());
      const right = this.car.rightVector(new THREE.Vector3());
      const started = this.director.trigger({
        point: centerWorld,
        carPos: this.car.position(new THREE.Vector3()),
        forward,
        right,
        severity,
        zone: report.zone,
      });
      if (started && this.director.shotInfo) {
        this.crashes++;
        const info = this.director.shotInfo;
        const title = this.crashTitle(report);
        const kicker = severity >= 4.6 || report.detached.length >= 3 ? "INCIDENTE CRITICO" : "INCIDENTE";
        const meta = `${info.code} · ${info.label} · ${Math.round(speedBefore)} KM/H`;
        const caption: CinemaCaption = {
          kicker,
          title,
          meta,
          code: info.code,
        };
        this.ui.setCinema(true, caption);
        this.cinemaUiActive = true;
      }
    } else if (!this.cinemaUiActive) {
      if (report.detached.length > 0) {
        const names = report.detached.map((d) => d.label).join(" · ");
        this.ui.showToast(`DETRITO STACCATO · ${names}`, 1500);
      }
    }
  }

  private crashTitle(report: DamageReport): string {
    switch (report.zone) {
      case "front":
        return "IMPATTO FRONTALE";
      case "rear":
        return "IMPATTO POSTERIORE";
      case "left":
        return "URTO LATERALE SINISTRO";
      case "right":
        return "URTO LATERALE DESTRO";
      default:
        return "INCIDENTE";
    }
  }

  // ───────────────────────────── HUD ─────────────────────────────

  private buildHudData(): HudData {
    const t = this.car.telemetry;
    const pips = this.car.getDamagePips();
    return {
      lapTime: this.progress.lapTime,
      lapRunning: this.progress.lapRunning,
      bestLap: this.progress.bestLap,
      lapCount: this.progress.completedLaps + 1,
      speedKmh: t.speedKmh,
      rpm: t.rpm,
      gear: t.gear,
      score: this.score,
      integrity: this.car.getIntegrity(),
      pips,
      sector: this.progress.sector,
    };
  }

  // ───────────────────────────── Debug / test API ─────────────────────────────

  /**
   * Teleposta l'auto sul rettilineo di partenza lanciata in diagonale verso il muretto.
   * Serve per collaudare incidenti, detriti e regia senza dover guidare fino alla curva.
   */
  debugCrash(speedKmh = 105, side: 1 | -1 = 1, angleDeg = 25, startLateral = -2.2, u = 0.968): void {
    if (this.state === "menu") this.startGame();
    if (this.state !== "playing") return;
    const frame = this.track.frameAtU(u);
    const yaw = frame.yaw + side * THREE.MathUtils.degToRad(angleDeg);
    const dir = new THREE.Vector3(Math.sin(yaw), 0, Math.cos(yaw));
    const pos = frame.pos.clone().addScaledVector(frame.right, side * startLateral);
    pos.y += 0.62;
    const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw);
    this.car.body.setTranslation({ x: pos.x, y: pos.y, z: pos.z }, true);
    this.car.body.setRotation({ x: q.x, y: q.y, z: q.z, w: q.w }, true);
    const speed = speedKmh / 3.6;
    this.car.body.setLinvel({ x: dir.x * speed, y: 0, z: dir.z * speed }, true);
    this.car.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
    this.car.body.resetForces(true);
    this.contactBursts.clear();
    this.accumulator = 0;
    const near = this.track.nearest(pos, undefined);
    this.progress.sampleIndex = near.index;
    this.progress.u = near.u;
    this.debugInput = { throttle: 0, brake: 0, steer: 0, handbrake: false };
    this.pendingCameraSnap = true;
    this.director.cancelCinema();
    this.cinemaUiActive = false;
    this.ui.setCinema(false);
  }

  debugInputOverride(input: CarInput | null): void {
    this.debugInput = input;
  }

  debugState(): DebugState {
    const pos = this.car.position(new THREE.Vector3());
    const panelHealth: Record<string, number> = {};
    let attachedPanels = 0;
    for (const p of this.car.visual.panels) {
      panelHealth[p.id] = Number(p.health.toFixed(2));
      if (!p.detached) attachedPanels++;
    }
    const attachedParts = this.car.visual.parts.filter((p) => !p.detached).length;
    const intactGlass = this.car.visual.glassPanes.filter((g) => !g.shattered).length;
    const t = this.car.telemetry;
    return {
      state: this.state,
      quality: this.quality,
      speedKmh: Number(t.speedKmh.toFixed(1)),
      forwardSpeed: Number(t.forwardSpeed.toFixed(2)),
      rpm: Math.round(t.rpm),
      gear: t.gear,
      position: [Number(pos.x.toFixed(2)), Number(pos.y.toFixed(2)), Number(pos.z.toFixed(2))],
      u: Number(this.progress.u.toFixed(4)),
      lapRunning: this.progress.lapRunning,
      lapTime: Number(this.progress.lapTime.toFixed(3)),
      bestLap: this.progress.bestLap,
      completedLaps: this.progress.completedLaps,
      nextCp: this.progress.nextCp,
      score: this.score,
      crashes: this.crashes,
      integrity: Number(this.car.getIntegrity().toFixed(3)),
      engineHealth: Number(t.engineHealth.toFixed(2)),
      cinemaActive: this.director.cinemaActive,
      cinemaElapsed: Number(this.director.cinemaElapsed.toFixed(2)),
      timeScale: Number(this.director.timeScale.toFixed(3)),
      shot: this.director.shotInfo,
      cameraMode: this.director.cameraModeName,
      debris: this.debris.counts(),
      parts: { attachedPanels, attachedParts, intactGlass },
      panelHealth,
      fps: Number(this.fps.toFixed(1)),
      simTime: Number(this.simTime.toFixed(2)),
      wheelsOnGround: t.wheelsOnGround,
      lastImpact: this.lastReport
        ? {
            panel: this.lastReport.panelId,
            severity: Number(this.lastReport.severity.toFixed(2)),
            dentDepth: Number(this.lastReport.dentDepth.toFixed(3)),
            detached: this.lastReport.detached.map((d) => d.id),
          }
        : null,
    };
  }

  private installDebugApi(): void {
    const api = {
      start: () => this.startGame(),
      crash: (speedKmh = 105, side: 1 | -1 = 1, angleDeg = 25, startLateral = -2.2, u = 0.968) =>
        this.debugCrash(speedKmh, side, angleDeg, startLateral, u),
      input: (input: CarInput | null) => this.debugInputOverride(input),
      state: () => this.debugState(),
      pause: () => this.pauseGame(),
      resume: () => this.resumeGame(),
      restart: () => {
        if (this.state === "paused") this.restartFromPause();
      },
      recover: () => this.recoverCar(false),
      setQuality: (q: QualityLevel) => this.applyQuality(q),
      setTouchControls: (enabled: boolean) => this.applyTouchMode(enabled),
      game: this,
    };
    (window as unknown as { __otto?: typeof api }).__otto = api;
  }

  dispose(): void {
    cancelAnimationFrame(this.raf);
    window.removeEventListener("keydown", this.onKeyDown);
    window.removeEventListener("resize", this.onResize);
    document.removeEventListener("visibilitychange", this.onVisibility);
    this.stopInstallListener?.();
    this.stopInstallListener = null;
    this.fullscreen.detach();
    this.touch.dispose();
    this.input.detach();
    this.composer?.dispose();
    this.renderer.dispose();
  }
}
