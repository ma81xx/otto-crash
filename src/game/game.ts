import * as THREE from "three";
import RAPIER from "@dimforge/rapier3d-compat";
import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { RenderPass } from "three/addons/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/addons/postprocessing/UnrealBloomPass.js";
import { ShaderPass } from "three/addons/postprocessing/ShaderPass.js";
import { OutputPass } from "three/addons/postprocessing/OutputPass.js";
import { FXAAPass } from "three/addons/postprocessing/FXAAPass.js";

import { Track, type StaticSurface, type TrackFrame } from "./track";
import {
  TRACK_DEFS,
  isTrackId,
  parseTrackId,
  type TrackId,
} from "./track-defs";
import { buildEnvironment, type Environment } from "./environment";
import {
  Car,
  EMPTY_INPUT,
  type CarInput,
  type ColliderZone,
  type DamageReport,
} from "./car";
import { CAR_MODELS, isCarModelId, parseCarModel, type CarModelId } from "./car-models";
import { AIDriver, gridSlot, START_GRID } from "./ai";
import {
  AI_LEVEL_LABELS,
  isAILevel,
  parseAILevel,
  type AILevel,
  type RacecraftSnapshot,
} from "./ai-racecraft";
import { DebrisSystem } from "./debris";
import { ContactShadows } from "./contact-shadows";
import { Effects } from "./effects";
import { GameAudio } from "./audio";
import { CameraDirector, type CameraContext, type ShotInfo } from "./camera";
import { InputController } from "./input";
import { prefersTouchControls, TouchControls } from "./touch";
import { FullscreenController } from "./fullscreen";
import {
  GameUI,
  type CinemaCaption,
  type HudData,
  type MinimapData,
  type QualityLevel,
} from "./ui";
import { shouldTriggerSlowMo } from "./slowmo";
import {
  computeRacePositions,
  createRaceTracker,
  raceCompleted,
  raceProgress,
  registerStartLineCrossing,
  type RaceTracker,
} from "./race";
import {
  initialLowPowerScale,
  nextAdaptiveResolution,
  renderInterpolationAlpha,
  shouldDisableAntialias,
} from "./performance";
import { clamp, clamp01, formatTime } from "./math";
import { isWeatherMode, parseWeather, WEATHER_LABELS, WEATHER_LOOKS, type WeatherMode } from "./weather";
import {
  COUNTDOWN_RELEASE_SECONDS,
  COUNTDOWN_TOTAL_SECONDS,
  countdownSnapshot,
  type CountdownPhase,
} from "./countdown";
import { dampScrapeAngular, evaluateWallScrape } from "./wall-scrape";
import { canInstall, onInstallAvailabilityChange, promptInstall } from "../pwa";

const PHYSICS_STEP = 1 / 120;
const FIXED_STEP_MAX = 8;
// Fino a 8 passi per frame: la simulazione resta a velocità reale anche a ~15 fps.
const MAX_REAL_DT = FIXED_STEP_MAX * PHYSICS_STEP;
const HUD_UPDATE_INTERVAL = 1 / 20;
const BEST_LAP_KEY = "otto.bestLap.v1";
const QUALITY_KEY = "otto.quality.v2";
const MUTE_KEY = "otto.muted.v1";
const SLOWMO_KEY = "otto.slowmo.v1";
const WEATHER_KEY = "otto.weather.v1";
const CAR_MODEL_KEY = "otto.car.v1";
const TRACK_KEY = "otto.track.v1";
const AI_LEVEL_KEY = "otto.ai.v1";
const COLLISION_GAIN = 0.5;

function bestLapKey(trackId: TrackId): string {
  return trackId === "otto" ? BEST_LAP_KEY : `otto.bestLap.${trackId}.v1`;
}

interface RivalProfile {
  name: string;
  color: number;
  model: CarModelId;
  laneOffset: number;
  laneSwing: number;
  lanePhase: number;
  pace: number;
  launchDelay: number;
  lineSkill: number;
  brakeDecel: number;
  maxLatAccel: number;
  steerResponse: number;
}

// Piloti volutamente diversi: BLU equilibrato, GIALLA stacca tardi, VERDE prudente,
// VIOLA gran tagliatore di curve, BIANCA pulita e decisa sul freno. Ognuno ha anche
// una carrozzeria diversa, così la griglia mostra modelli differenti in pista.
const RIVAL_PROFILES: RivalProfile[] = [
  {
    name: "BLU",
    color: 0x2f7bff,
    model: "m3",
    laneOffset: -2.9,
    laneSwing: 0.75,
    lanePhase: 0,
    pace: 1.04,
    launchDelay: 0.1,
    lineSkill: 0.65,
    brakeDecel: 8.8,
    maxLatAccel: 8.5,
    steerResponse: 1.0,
  },
  {
    name: "GIALLA",
    color: 0xffb31f,
    model: "lambo",
    laneOffset: 2.6,
    laneSwing: 0.9,
    lanePhase: 1.37,
    pace: 1.02,
    launchDelay: 0.14,
    lineSkill: 0.45,
    brakeDecel: 11.5,
    maxLatAccel: 8.2,
    steerResponse: 0.98,
  },
  {
    name: "VERDE",
    color: 0x20c997,
    model: "panda",
    laneOffset: -1.2,
    laneSwing: 1.05,
    lanePhase: 2.74,
    pace: 0.93,
    launchDelay: 0.18,
    lineSkill: 0.2,
    brakeDecel: 6.2,
    maxLatAccel: 7.0,
    steerResponse: 0.9,
  },
  {
    name: "VIOLA",
    color: 0xa259ff,
    model: "ferrari",
    laneOffset: 1.4,
    laneSwing: 0.75,
    lanePhase: 4.11,
    pace: 1.06,
    launchDelay: 0.22,
    lineSkill: 1.0,
    brakeDecel: 9.0,
    maxLatAccel: 9.5,
    steerResponse: 1.08,
  },
  {
    name: "BIANCA",
    color: 0xf2f2f2,
    model: "porsche",
    laneOffset: -3.1,
    laneSwing: 0.9,
    lanePhase: 5.48,
    pace: 1.0,
    launchDelay: 0.26,
    lineSkill: 0.8,
    brakeDecel: 9.8,
    maxLatAccel: 8.7,
    steerResponse: 1.04,
  },
];

function readDeviceHints(): { cores: number; memoryGb: number } {
  const nav = navigator as Navigator & { deviceMemory?: number };
  const cores = Math.max(1, nav.hardwareConcurrency || 4);
  const memoryGb = nav.deviceMemory && nav.deviceMemory > 0 ? nav.deviceMemory : 8;
  return { cores, memoryGb };
}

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

      // Grana pellicola minima: non deve sporcare i bordi già filtrati dall'FXAA.
      float grain = fract(sin(dot(uv * vec2(1237.0, 811.0) + uTime * 0.37, vec2(12.9898, 78.233))) * 43758.5453) - 0.5;
      col += grain * (0.006 + 0.008 * slow);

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
  car: Car;
  carIndex: number;
  zone: ColliderZone;
  surface: StaticSurface | "car";
  otherCarIndex: number;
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

interface CarColliderEntry {
  carIndex: number;
  zone: ColliderZone;
}

interface Rival {
  car: Car;
  ai: AIDriver;
  name: string;
  color: string;
  slot: number;
  launchDelay: number;
}

export interface RivalDebugState {
  u: number;
  speedKmh: number;
  x: number;
  z: number;
  recoveries: number;
  integrity: number;
  raceLaps: number;
  position: number;
  racecraft: RacecraftSnapshot;
}

export interface DebugState {
  state: string;
  quality: QualityLevel;
  weather: WeatherMode;
  aiLevel: AILevel;
  carModel: CarModelId;
  carName: string;
  trackId: TrackId;
  trackName: string;
  trackLength: number;
  pixelRatio: number;
  slowMoEnabled: boolean;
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
  raceLaps: number;
  racePosition: number;
  raceClock: number;
  countdownPhase: CountdownPhase;
  countdownElapsed: number;
  gridLocked: boolean;
  rivals: RivalDebugState[];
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
  private contactShadows: ContactShadows | null = null;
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
  private gridFrames: TrackFrame[] = [];
  private rivals: Rival[] = [];
  private cars: Car[] = [];
  private carColliderZones = new Map<number, CarColliderEntry>();

  private state: "menu" | "playing" | "paused" | "finished" = "menu";
  private quality: QualityLevel = "low";
  private weather: WeatherMode = "sun";
  private aiLevel: AILevel = "base";
  private carModel: CarModelId = "originale";
  private trackId: TrackId = "otto";
  private audioMuted = false;
  private slowMoEnabled = true;
  private lowResScale = 1;
  private adaptSlowTime = 0;
  private adaptFastTime = 0;
  private hudAccum = HUD_UPDATE_INTERVAL;

  private accumulator = 0;
  private simTime = 0;
  private countdownElapsed = COUNTDOWN_TOTAL_SECONDS;
  private countdownPhase: CountdownPhase = "done";
  private elapsedReal = 0;
  private lastTime = 0;
  private raf = 0;
  private fps = 60;
  private fpsAccum = 0;
  private fpsFrames = 0;

  private progress: TrackProgress = {
    u: TRACK_DEFS.otto.spawnU,
    sampleIndex: 0,
    lapRunning: false,
    lapTime: 0,
    bestLap: null,
    completedLaps: 0,
    nextCp: 0,
    sector: 1,
  };
  private score = 0;
  private crashes = 0;
  private playerRace: RaceTracker = createRaceTracker();
  private racePositions: number[] = [1, 2, 3, 4, 5, 6];
  private raceClock = 0;
  private raceWinner: number | null = null;
  private contactBursts = new Map<string, ContactBurst>();
  private pendingEvents: PendingForceEvent[] = [];
  private preStepLin: Array<{ x: number; y: number; z: number }> = [];
  private preStepAng: Array<{ x: number; y: number; z: number }> = [];
  private wallScrapeFlag: boolean[] = [];
  private wallScrapeNormalX: number[] = [];
  private wallScrapeNormalZ: number[] = [];
  private pendingCameraSnap = false;
  private cinemaUiActive = false;
  private lastReport: DamageReport | null = null;
  private speedBeforeStep = 0;
  private debugInput: CarInput | null = null;

  private tmpV1 = new THREE.Vector3();
  private tmpV2 = new THREE.Vector3();
  private tmpV3 = new THREE.Vector3();
  private tmpV4 = new THREE.Vector3();
  private minimapPos = new THREE.Vector3();
  private minimapForward = new THREE.Vector3();
  private tmpQ = new THREE.Quaternion();

  // ───────────────────────────── Init ─────────────────────────────

  async init(canvas: HTMLCanvasElement): Promise<void> {
    const hints = readDeviceHints();
    const touchHint = prefersTouchControls();
    this.lowResScale = initialLowPowerScale(hints.cores, hints.memoryGb, touchHint);
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      // Su hardware modesto o touch niente MSAA: meno carico GPU già nel contesto WebGL.
      antialias: !shouldDisableAntialias(hints.cores, hints.memoryGb, touchHint),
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
    this.effects = new Effects(this.scene);
    this.loadSettings();
    this.buildWorld(this.trackId);

    this.ui = new GameUI({
      onStart: () => this.startGame(),
      onResume: () => this.resumeGame(),
      onRestart: () => this.restartFromPause(),
      onQuality: (q) => this.applyQuality(q),
      onWeather: (w) => this.applyWeather(w),
      onAILevel: (level) => this.setAILevel(level),
      onTrack: (track) => this.setTrack(track),
      onCarModel: (model) => this.setCarModel(model),
      onAudioToggle: () => this.toggleAudio(),
      onSlowMoToggle: () => this.toggleSlowMo(),
      onFullscreen: () => {
        void this.fullscreen.toggle();
      },
      onInstall: () => {
        void promptInstall();
      },
      onRaceRestart: () => this.restartFromRace(),
    });
    this.ui.setMinimapTrack(this.track.def);
    this.ui.setRivalCount(this.rivals.length);
    this.ui.setQuality(this.quality);
    this.ui.setWeather(this.weather);
    this.ui.setAILevel(this.aiLevel);
    this.ui.setTrack(this.trackId, this.trackNote());
    this.ui.setCarModel(this.carModel);
    this.ui.setAudioMuted(this.audioMuted);
    this.ui.setSlowMoEnabled(this.slowMoEnabled);
    this.audio.setMuted(this.audioMuted);
    this.applyWeather(this.weather, true);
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
      onLookDrag: (dx, dy) => {
        if (this.state === "playing") this.director.addLookDelta(dx, dy);
      },
      onLookEnd: () => this.director.endLookDrag(),
    });
    this.applyTouchMode(prefersTouchControls());

    this.input.attach();
    window.addEventListener("keydown", this.onKeyDown);
    window.addEventListener("resize", this.onResize);
    document.addEventListener("visibilitychange", this.onVisibility);
    canvas.addEventListener("pointerdown", () => canvas.focus({ preventScroll: true }));

    this.applyQuality(this.quality, true);
    this.syncMenuCamera(0.016);
    this.installDebugApi();

    this.lastTime = performance.now();
    this.raf = requestAnimationFrame(this.frame);
  }

  private frameForGridSlot(slot: number): TrackFrame {
    const info = gridSlot(slot, this.track.def.grid);
    const frame = this.track.frameAtU(info.u);
    frame.pos.addScaledVector(frame.right, info.lateral);
    return frame;
  }

  private createRivals(): void {
    const count = Math.min(RIVAL_PROFILES.length, START_GRID.SLOTS - 1);
    this.rivals = [];
    this.carColliderZones.clear();
    for (let i = 0; i < count; i++) {
      const profile = RIVAL_PROFILES[i];
      const slot = i;
      const info = gridSlot(slot, this.track.def.grid);
      const launchDelay = profile.launchDelay;
      const car = new Car(this.scene, this.world, this.debris, this.effects, this.audio, this.gridFrames[slot], {
        id: `rival-${i + 1}`,
        paintColor: profile.color,
        skidOffset: (i + 1) * 4,
        model: profile.model,
      });
      const ai = new AIDriver(car, this.track, {
        startU: info.u,
        laneOffset: profile.laneOffset,
        laneSwing: profile.laneSwing,
        lanePhase: profile.lanePhase,
        pace: profile.pace,
        reactionTime: launchDelay,
        lineSkill: profile.lineSkill,
        brakeDecel: profile.brakeDecel,
        maxLatAccel: profile.maxLatAccel,
        steerResponse: profile.steerResponse,
      }, this.aiLevel);
      this.rivals.push({
        car,
        ai,
        name: profile.name,
        color: `#${profile.color.toString(16).padStart(6, "0")}`,
        slot,
        launchDelay,
      });
    }
    this.cars = [this.car, ...this.rivals.map((r) => r.car)];
    this.preStepLin = this.cars.map(() => ({ x: 0, y: 0, z: 0 }));
    this.preStepAng = this.cars.map(() => ({ x: 0, y: 0, z: 0 }));
    this.wallScrapeFlag = this.cars.map(() => false);
    this.wallScrapeNormalX = this.cars.map(() => 0);
    this.wallScrapeNormalZ = this.cars.map(() => 0);
    for (let ci = 0; ci < this.cars.length; ci++) {
      for (const [handle, zone] of this.cars[ci].colliderZones) {
        this.carColliderZones.set(handle, { carIndex: ci, zone });
      }
    }
  }

  /** Crea mondo fisico, pista, ambiente, auto e regia per il tracciato scelto. */
  private buildWorld(trackId: TrackId): void {
    this.trackId = trackId;
    const def = TRACK_DEFS[trackId];
    this.world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
    this.world.timestep = PHYSICS_STEP;
    this.eventQueue = new RAPIER.EventQueue(true);
    this.track = new Track(this.scene, this.world, def);
    this.env = buildEnvironment(this.scene, this.track, this.renderer);
    this.effects.resetSkids();
    this.effects.clearParticles();
    this.debris = new DebrisSystem(this.world, this.scene);
    this.gridFrames = Array.from({ length: START_GRID.SLOTS }, (_, slot) => this.frameForGridSlot(slot));
    this.spawnFrame = this.gridFrames[START_GRID.PLAYER_SLOT];
    this.car = new Car(this.scene, this.world, this.debris, this.effects, this.audio, this.spawnFrame, {
      id: "player",
      skidOffset: 0,
      model: this.carModel,
      paintColor: CAR_MODELS[this.carModel].paint,
    });
    this.createRivals();
    this.contactShadows = new ContactShadows(this.scene, this.cars.length);
    this.director = new CameraDirector(window.innerWidth / Math.max(1, window.innerHeight), this.track);
    this.camera = this.director.camera;
    this.progress.u = this.track.spawnU;
    this.progress.sampleIndex = Math.floor(this.track.spawnU * def.samples) % def.samples;
    this.progress.lapRunning = false;
    this.progress.lapTime = 0;
    this.progress.completedLaps = 0;
    this.progress.nextCp = 0;
    this.progress.sector = 1;
    this.progress.bestLap = this.readBestLap(trackId);
    this.playerRace = createRaceTracker(def.raceLaps);
    this.racePositions = [1, 2, 3, 4, 5, 6];
    this.raceClock = 0;
    this.raceWinner = null;
    this.contactBursts.clear();
    this.pendingEvents.length = 0;
    this.lastReport = null;
    this.accumulator = 0;
    this.simTime = 0;
    this.cinemaUiActive = false;
    this.pendingCameraSnap = false;
  }

  /** Libera il mondo precedente prima di cambiare pista dal menu. */
  private tearDownWorld(): void {
    this.debris?.clearAll();
    this.contactShadows?.dispose();
    this.contactShadows = null;
    for (const car of this.cars) car.dispose();
    this.cars = [];
    this.rivals = [];
    this.carColliderZones.clear();
    this.track?.dispose();
    this.env?.dispose();
    this.effects.clearParticles();
    this.effects.resetSkids();
    try {
      this.eventQueue?.free();
      this.world?.free();
    } catch {
      // Il mondo Rapier può essere già stato rilasciato in ambienti di test.
    }
  }

  private readBestLap(trackId: TrackId): number | null {
    try {
      const best = Number(localStorage.getItem(bestLapKey(trackId)));
      if (Number.isFinite(best) && best > 4 && best < 900) return best;
    } catch {
      // localStorage può essere disabilitato.
    }
    return null;
  }

  private trackNote(): string {
    const def = this.track.def;
    const km = (this.track.length / 1000).toFixed(2).replace(".", ",");
    return `${def.name} · ${km} km · ${def.raceLaps} giri · ${def.tagline}`;
  }

  /**
   * Cambia tracciato dal menu o dalla pausa: ricrea pista, ambiente, mondo fisico e auto,
   * mantenendo meteo, qualità, modello e impostazioni audio. Dalla pausa la gara riparte
   * subito dalla griglia del nuovo tracciato; dal menu aggiorna l'anteprima.
   */
  private setTrack(trackId: TrackId, persist = true): void {
    if (!isTrackId(trackId) || trackId === this.trackId) return;
    const restarting = this.state === "paused";
    if (this.state !== "menu" && !restarting) return;
    this.releaseDriveInput();
    this.input.resetAxes();
    this.tearDownWorld();
    this.buildWorld(trackId);
    this.ui.setMinimapTrack(this.track.def);
    this.ui.setRivalCount(this.rivals.length);
    this.ui.setTrack(trackId, this.trackNote());
    this.applyWeather(this.weather, true);
    this.applyQuality(this.quality, true);
    this.director.setAspect(window.innerWidth / Math.max(1, window.innerHeight));
    this.director.resetForSession();
    if (persist) this.saveSetting(TRACK_KEY, trackId);
    if (restarting) {
      this.state = "playing";
      this.audio.resume();
      this.ui.hidePause();
      this.resetSession();
      this.lastTime = performance.now();
      this.ui.showToast(`PISTA · ${this.track.def.name}`, 1600);
    } else {
      this.syncMenuCamera(0.016);
      this.hudAccum = HUD_UPDATE_INTERVAL;
    }
  }

  private loadSettings(): void {
    try {
      const q = localStorage.getItem(QUALITY_KEY);
      if (q === "high" || q === "low") this.quality = q;
      const mute = localStorage.getItem(MUTE_KEY);
      if (mute === "1") this.audioMuted = true;
      const slowmo = localStorage.getItem(SLOWMO_KEY);
      if (slowmo === "0") this.slowMoEnabled = false;
      else if (slowmo === "1") this.slowMoEnabled = true;
      this.weather = parseWeather(localStorage.getItem(WEATHER_KEY));
      this.aiLevel = parseAILevel(localStorage.getItem(AI_LEVEL_KEY));
      this.carModel = parseCarModel(localStorage.getItem(CAR_MODEL_KEY));
      this.trackId = parseTrackId(localStorage.getItem(TRACK_KEY));
      const best = Number(localStorage.getItem(bestLapKey(this.trackId)));
      if (Number.isFinite(best) && best > 4 && best < 900) this.progress.bestLap = best;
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
    if (!initial) {
      this.saveSetting(QUALITY_KEY, quality);
      this.adaptSlowTime = 0;
      this.adaptFastTime = 0;
    }
    this.renderer.setPixelRatio(this.desiredPixelRatio(quality));
    this.env.applyQuality(quality === "high", this.renderer);
    for (const car of this.cars) car.setReflectionQuality(quality === "high");
    // In Prestazioni le ombre dinamiche sono spente: le ombre di contatto danno appoggio alle auto.
    this.contactShadows?.setVisible(quality !== "high");
    // Prestazioni: meno detriti rigidi attivi (fisica e draw call più leggere).
    this.debris.setLimits(quality === "high" ? 88 : 54, quality === "high" ? 132 : 84);
    this.effects.setRain(this.weather === "rain", quality === "high");
    this.buildComposer();
    this.resize();
  }

  private applyWeather(weather: WeatherMode, initial = false): void {
    if (!isWeatherMode(weather)) return;
    this.weather = weather;
    const look = WEATHER_LOOKS[weather];
    this.env.setWeather(weather);
    this.track.setWet(look.wet);
    this.effects.setRain(look.rain, this.quality === "high");
    const dirt = this.track.def.surface === "dirt";
    for (const car of this.cars) {
      car.setHeadlights(look.headlights);
      car.setRain(look.rain);
      car.setDirt(dirt);
    }
    this.audio.setRain(look.rain);
    this.ui.setWeather(weather);
    if (!initial) {
      this.saveSetting(WEATHER_KEY, weather);
      if (this.state === "playing") this.ui.showToast(`METEO · ${WEATHER_LABELS[weather]}`, 1400);
    }
  }

  /** Cambia la condotta delle rivali senza ricreare auto né toccare la fisica. */
  private setAILevel(level: AILevel): void {
    if (!isAILevel(level)) return;
    this.aiLevel = level;
    for (const rival of this.rivals) rival.ai.setLevel(level);
    this.ui.setAILevel(level);
    this.saveSetting(AI_LEVEL_KEY, level);
    if (this.state === "playing") this.ui.showToast(`AVVERSARI · ${AI_LEVEL_LABELS[level]}`, 1400);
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
    const bloom = new UnrealBloomPass(new THREE.Vector2(w, h), 0.17, 0.32, 1.38);
    composer.addPass(bloom);
    const grade = new ShaderPass(CinematicShader);
    composer.addPass(grade);
    composer.addPass(new OutputPass());
    // Il composer renderizza su una texture senza MSAA: FXAA in LDR dopo l'OutputPass
    // (che converte in sRGB) è molto più economico di un target multisampled.
    composer.addPass(new FXAAPass());
    this.composer = composer;
    this.bloomPass = bloom;
    this.gradePass = grade;
  }

  private desiredPixelRatio(quality: QualityLevel): number {
    const dpr = window.devicePixelRatio || 1;
    const pixels = Math.max(1, window.innerWidth * window.innerHeight);
    const maxPixels = quality === "high" ? 3_600_000 : 2_100_000;
    const budget = Math.max(0.6, Math.sqrt(maxPixels / pixels));
    if (quality === "high") return Math.min(dpr, 1.75, budget);
    // Prestazioni: risoluzione adattiva (parte più bassa su device modesti e scende
    // se gli FPS restano sotto soglia).
    return Math.max(0.6, Math.min(dpr, 1, budget) * this.lowResScale);
  }

  private updateAdaptiveResolution(realDt: number): void {
    const next = nextAdaptiveResolution(
      { scale: this.lowResScale, slowTime: this.adaptSlowTime, fastTime: this.adaptFastTime },
      this.fps,
      realDt,
    );
    this.adaptSlowTime = next.slowTime;
    this.adaptFastTime = next.fastTime;
    if (Math.abs(next.scale - this.lowResScale) > 0.001) {
      this.lowResScale = next.scale;
      this.resize();
    }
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
    if (this.state === "finished") {
      if (e.code === "Enter") {
        e.preventDefault();
        this.restartFromRace();
      }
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
    // La camera insegue la posa interpolata mostrata a schermo, non il passo fisso grezzo.
    const pos = this.car.getRenderPosition(new THREE.Vector3());
    return {
      mode,
      carPos: pos,
      carForward: this.car.getRenderForwardVector(new THREE.Vector3()),
      carRight: this.car.getRenderRightVector(new THREE.Vector3()),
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
  }

  /**
   * Cambia la carrozzeria del giocatore. In menu aggiorna subito l'anteprima, in pausa
   * o in gara sostituisce l'auto mantenendo posizione e velocità del telaio.
   */
  private setCarModel(model: CarModelId, persist = true): void {
    if (!isCarModelId(model) || model === this.carModel) return;
    const oldCar = this.car;
    const preservePose = this.state !== "menu";
    const pos = oldCar.position(new THREE.Vector3());
    const rot = oldCar.body.rotation();
    const lin = oldCar.body.linvel();
    const ang = oldCar.body.angvel();

    // Riporta i pezzi staccati nell'auto, elimina i suoi detriti e libera le risorse.
    oldCar.repair();
    this.debris.removeBySourcePrefix(`${oldCar.id}:`);
    for (const handle of oldCar.colliderZones.keys()) this.carColliderZones.delete(handle);
    oldCar.dispose();

    this.carModel = model;
    const next = new Car(this.scene, this.world, this.debris, this.effects, this.audio, this.spawnFrame, {
      id: "player",
      skidOffset: 0,
      model,
      paintColor: CAR_MODELS[model].paint,
    });
    this.car = next;
    this.cars[0] = next;
    for (const [handle, zone] of next.colliderZones) {
      this.carColliderZones.set(handle, { carIndex: 0, zone });
    }
    if (preservePose) {
      next.body.setTranslation({ x: pos.x, y: pos.y, z: pos.z }, true);
      next.body.setRotation({ x: rot.x, y: rot.y, z: rot.z, w: rot.w }, true);
      next.body.setLinvel({ x: lin.x, y: lin.y, z: lin.z }, true);
      next.body.setAngvel({ x: ang.x, y: ang.y, z: ang.z }, true);
      next.body.resetForces(true);
      next.body.resetTorques(true);
    }
    next.postStep(0, EMPTY_INPUT);
    next.setReflectionQuality(this.quality === "high");
    next.setHeadlights(WEATHER_LOOKS[this.weather].headlights);
    next.setRain(this.weather === "rain");
    next.setDirt(this.track.def.surface === "dirt");
    this.contactBursts.clear();
    this.pendingEvents.length = 0;
    this.lastReport = null;
    this.accumulator = 0;
    this.releaseDriveInput();
    if (this.state === "menu") {
      this.director.resetForSession();
      this.syncMenuCamera(0.016);
    } else {
      // Un'eventuale regia o orbita in corso appartiene alla carrozzeria precedente.
      this.director.cancelCinema();
      this.cinemaUiActive = false;
      this.ui.setCinema(false);
      this.pendingCameraSnap = true;
    }
    this.hudAccum = HUD_UPDATE_INTERVAL;
    this.ui.setCarModel(model);
    this.ui.updateHud(this.buildHudData(), true);
    if (persist) this.saveSetting(CAR_MODEL_KEY, model);
    if (this.state === "playing") this.ui.showToast(`AUTO · ${CAR_MODELS[model].name}`, 1400);
  }

  private resetSession(): void {
    this.car.repair();
    for (const rival of this.rivals) rival.car.repair();
    this.debris.clearAll();
    this.effects.clearParticles();
    this.effects.resetSkids();
    this.car.placeAt(this.spawnFrame, 0);
    for (const rival of this.rivals) {
      const info = gridSlot(rival.slot, this.track.def.grid);
      rival.car.placeAt(this.gridFrames[rival.slot], 0);
      rival.ai.reset(info.u, rival.launchDelay);
    }
    // Sincronizza subito telemetria e HUD a velocità zero dopo il riposizionamento.
    const idle: CarInput = { throttle: 0, brake: 0, steer: 0, handbrake: false };
    this.car.postStep(0, idle);
    for (const rival of this.rivals) rival.car.postStep(0, rival.ai.input);
    this.contactBursts.clear();
    this.pendingEvents.length = 0;
    this.progress.u = this.track.spawnU;
    this.progress.sampleIndex =
      Math.floor(this.track.spawnU * this.track.def.samples) % this.track.def.samples;
    this.progress.lapRunning = false;
    this.progress.lapTime = 0;
    this.progress.completedLaps = 0;
    this.progress.nextCp = 0;
    this.progress.sector = 1;
    this.score = 0;
    this.crashes = 0;
    this.lastReport = null;
    this.playerRace = createRaceTracker(this.track.raceLaps);
    this.raceClock = 0;
    this.raceWinner = null;
    this.accumulator = 0;
    this.simTime = 0;
    this.cinemaUiActive = false;
    this.ui.setCinema(false);
    this.hudAccum = HUD_UPDATE_INTERVAL;
    this.input.resetAxes();
    this.releaseDriveInput();
    this.director.resetForSession();
    this.director.snapToChase(this.cameraContext("drive"));
    this.updateRacePositions();
    this.ui.updateHud(this.buildHudData(), true);
    // Countdown di partenza: griglia bloccata, semaforo rosso e 3-2-1-VIA!.
    this.countdownElapsed = 0;
    this.countdownPhase = "done";
    this.updateCountdown();
  }

  private isGridLocked(): boolean {
    return this.countdownElapsed < COUNTDOWN_RELEASE_SECONDS;
  }

  /** Aggiorna overlay, semaforo sul gantry e bip solo quando cambia la fase. */
  private updateCountdown(): void {
    const snap = countdownSnapshot(this.countdownElapsed);
    if (snap.phase === this.countdownPhase) return;
    this.countdownPhase = snap.phase;
    this.track.setStartLights(snap.red ? "red" : snap.green ? "green" : "off");
    this.ui.setCountdown(snap.active ? snap.label : null, snap.go);
    if (snap.phase === "go") this.audio.countdownBeep(true);
    else if (snap.phase !== "done") this.audio.countdownBeep(false);
  }

  /** Salta il countdown (collaudo/crash automatico) e spegne overlay e semaforo. */
  private cancelCountdown(): void {
    this.countdownElapsed = COUNTDOWN_TOTAL_SECONDS;
    this.countdownPhase = "done";
    this.track.setStartLights("off");
    this.ui.setCountdown(null, false);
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
  }

  private restartFromRace(): void {
    if (this.state !== "finished") return;
    this.state = "playing";
    this.audio.resume();
    this.ui.hideRaceOver();
    this.resetSession();
    this.lastTime = performance.now();
  }

  private updateRacePositions(): void {
    const entries = [
      {
        progress: raceProgress(this.playerRace, this.progress.u),
        finishedOrder: this.raceWinner === 0 ? 0 : null,
      },
    ];
    for (let i = 0; i < this.rivals.length; i++) {
      entries.push({
        progress: this.rivals[i].ai.raceProgress,
        finishedOrder: this.raceWinner === i + 1 ? 0 : null,
      });
    }
    this.racePositions = computeRacePositions(entries);
  }

  private updateRaceMarkers(): void {
    const w = Math.max(1, window.innerWidth);
    const h = Math.max(1, window.innerHeight);
    const show = this.state === "playing" && this.countdownPhase === "done";
    const markers = this.rivals.map((rival, i) => {
      const p = rival.car.group.position;
      this.tmpV1.set(p.x, p.y + 2.15, p.z);
      const distance = this.camera.position.distanceTo(this.tmpV1);
      this.tmpV1.project(this.camera);
      const visible =
        show &&
        this.tmpV1.z > -1 &&
        this.tmpV1.z < 1 &&
        Math.abs(this.tmpV1.x) < 1.02 &&
        Math.abs(this.tmpV1.y) < 1.02 &&
        distance < 75;
      return {
        x: (this.tmpV1.x * 0.5 + 0.5) * w,
        y: (-this.tmpV1.y * 0.5 + 0.5) * h,
        visible,
        position: this.racePositions[i + 1] ?? i + 2,
        integrity: rival.car.telemetry.integrity,
        dead: rival.car.isWrecked,
      };
    });

    // Evita che due etichette vicine si coprano: le più in alto restano sopra.
    const order = markers
      .map((m, i) => ({ m, i }))
      .filter(({ m }) => m.visible)
      .sort((a, b) => a.m.y - b.m.y);
    const placed: Array<{ x: number; y: number }> = [];
    for (const { m } of order) {
      for (let guard = 0; guard < 6; guard++) {
        const hit = placed.find((p) => Math.abs(p.x - m.x) < 42 && Math.abs(p.y - m.y) < 28);
        if (!hit) break;
        m.y = hit.y - 28;
      }
      m.y = Math.max(10, m.y);
      placed.push({ x: m.x, y: m.y });
    }

    this.ui.updateRivalMarkers(markers);
  }

  private checkRaceFinish(): void {
    if (this.state !== "playing") return;
    if (raceCompleted(this.playerRace)) {
      this.finishRace(0);
      return;
    }
    for (let i = 0; i < this.rivals.length; i++) {
      if (this.rivals[i].ai.raceFinished) {
        this.finishRace(i + 1);
        return;
      }
    }
  }

  private finishRace(winnerIndex: number): void {
    if (this.state !== "playing") return;
    this.raceWinner = winnerIndex;
    this.updateRacePositions();
    this.state = "finished";
    this.accumulator = 0;
    this.releaseDriveInput();
    this.director.cancelCinema();
    this.cinemaUiActive = false;
    this.ui.setCinema(false);
    this.audio.suspend();
    this.updateRaceMarkers();
    const winnerName = winnerIndex > 0 ? (this.rivals[winnerIndex - 1]?.name ?? "AVVERSARIO") : null;
    this.ui.showRaceOver({
      winner: winnerIndex === 0,
      position: this.racePositions[0] ?? 1,
      total: this.cars.length,
      time: this.raceClock,
      score: this.score,
      winnerName,
      laps: this.track.raceLaps,
    });
  }

  private toggleAudio(): void {
    this.audioMuted = !this.audioMuted;
    if (!this.audio.ready) this.audio.init();
    this.audio.setMuted(this.audioMuted);
    this.ui.setAudioMuted(this.audioMuted);
    this.saveSetting(MUTE_KEY, this.audioMuted ? "1" : "0");
    if (!this.audioMuted) this.audio.uiClick();
  }

  private setSlowMoEnabled(enabled: boolean, persist = true): void {
    this.slowMoEnabled = enabled;
    this.ui.setSlowMoEnabled(enabled);
    if (persist) this.saveSetting(SLOWMO_KEY, enabled ? "1" : "0");
    if (!enabled) {
      // Spegne subito un eventuale rallentatore in corso.
      this.director.cancelCinema();
      this.cinemaUiActive = false;
      this.ui.setCinema(false);
    }
    if (this.state === "playing") {
      this.ui.showToast(enabled ? "RALLENTATORE ATTIVO" : "RALLENTATORE DISATTIVATO", 1300);
    }
  }

  private toggleSlowMo(): void {
    this.setSlowMoEnabled(!this.slowMoEnabled);
    this.audio.uiClick();
  }

  private recoverCar(auto: boolean): void {
    if (this.state !== "playing" || this.isGridLocked()) return;
    if (this.car.isWrecked) {
      if (!auto) this.ui.showToast("AUTO DISTRUTTA · NON PUÒ RIPARTIRE", 1600);
      return;
    }
    const frame = this.track.frameAtU(this.progress.u);
    this.director.cancelCinema();
    this.cinemaUiActive = false;
    this.ui.setCinema(false);
    this.car.recover(frame);
    this.progress.sampleIndex =
      Math.floor(this.progress.u * this.track.def.samples) % this.track.def.samples;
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
    const realDt = Math.min(MAX_REAL_DT, Math.max(0.0005, rawDt));
    this.elapsedReal += realDt;
    this.fpsAccum += Math.min(0.25, Math.max(0.0005, rawDt));
    this.fpsFrames++;
    if (this.fpsAccum >= 0.5) {
      this.fps = this.fpsFrames / this.fpsAccum;
      this.fpsAccum = 0;
      this.fpsFrames = 0;
    }

    if (this.state === "playing" && this.quality === "low" && !document.hidden) {
      this.updateAdaptiveResolution(realDt);
    } else {
      this.adaptSlowTime = 0;
      this.adaptFastTime = 0;
    }

    if (this.state === "playing") {
      if (this.countdownElapsed < COUNTDOWN_TOTAL_SECONDS) {
        this.countdownElapsed = Math.min(COUNTDOWN_TOTAL_SECONDS, this.countdownElapsed + realDt);
        this.updateCountdown();
      }
      // Prima del verde la fisica non avanza: auto ferme in griglia e cronometro a zero.
      if (!this.isGridLocked()) {
        // I contatti dentro il passo leggono il gruppo: va prima riallineato alla posa fisica.
        for (const car of this.cars) car.restorePhysicsPose();
        const simScale = this.director.timeScale;
        this.accumulator += realDt * simScale;
        let steps = 0;
        while (this.accumulator >= PHYSICS_STEP && steps < FIXED_STEP_MAX && this.state === "playing") {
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
    }

    // Il tempo residuo dell'accumulatore viene interpolato tra l'ultimo e il penultimo
    // passo: senza questo le auto avanzano a salti di 1/120 s, evidenti in velocità.
    const renderAlpha = renderInterpolationAlpha(this.accumulator, PHYSICS_STEP);
    for (const car of this.cars) car.applyRenderPose(renderAlpha);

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

    this.updateRacePositions();
    this.camera.updateMatrixWorld();
    this.updateRaceMarkers();

    if (this.state === "playing") {
      this.updateAudio(realDt);
      // HUD a 20 Hz: sufficiente per velocità/tempo e molto più leggero sulla CPU mobile.
      this.hudAccum += realDt;
      if (this.hudAccum >= HUD_UPDATE_INTERVAL) {
        this.hudAccum = 0;
        this.ui.updateHud(this.buildHudData());
      }
    }

    if (this.gradePass) {
      this.gradePass.uniforms.uSlow.value = this.director.slowMo;
      this.gradePass.uniforms.uTime.value = this.elapsedReal;
    }

    const focus = this.car.getRenderPosition(this.tmpV3);
    this.env.update(this.elapsedReal, this.camera, focus);
    this.track.update(this.elapsedReal);
    this.contactShadows?.update(this.cars);
    if (this.state !== "paused") this.effects.updateRain(this.elapsedReal, this.camera);
    this.render();
  };

  private fixedUpdate(dt: number, input: CarInput): void {
    this.simTime += dt;
    this.raceClock += dt;
    this.speedBeforeStep = this.car.telemetry.speedKmh;
    for (let i = 0; i < this.cars.length; i++) {
      const v = this.cars[i].body.linvel();
      const preV = this.preStepLin[i];
      preV.x = v.x;
      preV.y = v.y;
      preV.z = v.z;
      const a = this.cars[i].body.angvel();
      const preA = this.preStepAng[i];
      preA.x = a.x;
      preA.y = a.y;
      preA.z = a.z;
    }
    const playerProgress = raceProgress(this.playerRace, this.progress.u);
    for (const rival of this.rivals) {
      rival.car.preStep(dt, rival.ai.update(dt, { car: this.car, progress: playerProgress }));
    }
    this.car.preStep(dt, input);
    this.world.step(this.eventQueue);
    this.wallScrapeFlag.fill(false);
    this.processContactEvents(dt);
    this.applyWallScrapes(dt);
    this.car.postStep(dt, input);
    for (const rival of this.rivals) rival.car.postStep(dt, rival.ai.input);
    this.finalizeContactBursts();
    this.updateProgress(dt);
    this.updateRecoveryCheck();
    this.checkRaceFinish();
  }

  /** Smorza l'effetto spigolo negli urti radenti: l'auto striscia e rallenta. */
  private applyWallScrapes(dt: number): void {
    for (let i = 0; i < this.cars.length; i++) {
      if (!this.wallScrapeFlag[i]) continue;
      const pre = this.preStepLin[i];
      const result = evaluateWallScrape(pre.x, pre.z, this.wallScrapeNormalX[i], this.wallScrapeNormalZ[i], dt);
      if (!result.scrape) continue;
      const car = this.cars[i];
      const currentVel = car.body.linvel();
      car.body.setLinvel({ x: result.vx, y: currentVel.y, z: result.vz }, true);
      const currentAng = car.body.angvel();
      car.body.setAngvel(dampScrapeAngular(this.preStepAng[i], currentAng), true);
    }
  }

  private markWallScrape(carIndex: number, point: THREE.Vector3): void {
    const hint = carIndex === 0 ? this.progress.sampleIndex : this.rivals[carIndex - 1]?.ai.sampleIndex;
    const near = this.track.nearest(point, hint, 28);
    const lateral =
      (point.x - near.sample.pos.x) * near.sample.right.x +
      (point.z - near.sample.pos.z) * near.sample.right.z;
    if (Math.abs(lateral) < 1) return;
    const side = lateral > 0 ? 1 : -1;
    this.wallScrapeFlag[carIndex] = true;
    // Normale del muretto rivolta verso la pista.
    this.wallScrapeNormalX[carIndex] = -side * near.sample.right.x;
    this.wallScrapeNormalZ[carIndex] = -side * near.sample.right.z;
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
    registerStartLineCrossing(this.playerRace, prevU, u);

    // Passaggio dal traguardo (avanti): ultimo quarto -> primo quarto
    const crossedStart = prevU > 0.8 && u < 0.2;
    if (crossedStart) {
      if (!this.progress.lapRunning) {
        this.progress.lapRunning = true;
        this.progress.lapTime = 0;
        this.progress.nextCp = 0;
      } else if (this.progress.nextCp >= this.track.def.cpUs.length) {
        const lap = this.progress.lapTime;
        this.progress.completedLaps++;
        this.progress.lapTime = 0;
        this.progress.nextCp = 0;
        if (this.progress.bestLap === null || lap < this.progress.bestLap) {
          this.progress.bestLap = lap;
          this.saveSetting(bestLapKey(this.trackId), String(lap));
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

    // Checkpoint in ordine secondo il profilo del tracciato
    while (this.progress.lapRunning && this.progress.nextCp < this.track.def.cpUs.length) {
      const cp = this.track.def.cpUs[this.progress.nextCp];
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
    if (this.car.isWrecked) return;
    const pos = this.car.position(this.tmpV1);
    if (this.car.isFlipped() || pos.y < -2.5) {
      this.recoverCar(true);
    }
  }

  // ───────────────────────────── Collisioni e danni ─────────────────────────────

  private processContactEvents(dt: number): void {
    this.pendingEvents.length = 0;
    this.eventQueue.drainContactForceEvents((ev) => {
      const h1 = ev.collider1();
      const h2 = ev.collider2();
      if (h1 === h2) return;
      if (!this.carColliderZones.has(h1) && !this.carColliderZones.has(h2)) return;
      this.pendingEvents.push({ own: h1, other: h2, force: ev.totalForceMagnitude() });
    });

    // Trasforma i punti di contatto nello spazio locale delle auto ADESSO,
    // cioè mentre l'urto è in corso: i telai nel frattempo si muovono.
    for (const e of this.pendingEvents) {
      if (!(e.force > 0)) continue;
      const ownEntry = this.carColliderZones.get(e.own);
      const otherEntry = this.carColliderZones.get(e.other);
      const ownCollider = this.world.getCollider(e.own);
      const otherCollider = this.world.getCollider(e.other);
      if (!ownCollider || !otherCollider) continue;

      const point = this.findContactPoint(ownCollider, otherCollider);
      if (!point) continue;
      const impulse = e.force * dt;

      if (ownEntry && otherEntry) {
        if (ownEntry.carIndex === otherEntry.carIndex) continue;
        this.addBurstSample(ownEntry, "car", otherEntry.carIndex, point, impulse);
        this.addBurstSample(otherEntry, "car", ownEntry.carIndex, point, impulse);
      } else if (ownEntry) {
        const surface = this.track.staticSurfaces.get(e.other);
        if (surface && surface !== "road") {
          this.addBurstSample(ownEntry, surface, -1, point, impulse);
          if (surface === "wall") this.markWallScrape(ownEntry.carIndex, point);
        }
      } else if (otherEntry) {
        const surface = this.track.staticSurfaces.get(e.own);
        if (surface && surface !== "road") {
          this.addBurstSample(otherEntry, surface, -1, point, impulse);
          if (surface === "wall") this.markWallScrape(otherEntry.carIndex, point);
        }
      }
    }
  }

  private addBurstSample(
    entry: CarColliderEntry,
    surface: StaticSurface | "car",
    otherCarIndex: number,
    point: THREE.Vector3,
    impulse: number,
  ): void {
    const car = this.cars[entry.carIndex];
    if (!car) return;
    const dv = impulse / car.mass;
    if (dv <= 0.0001) return;

    const key = `${entry.carIndex}|${entry.zone}|${surface}${otherCarIndex >= 0 ? otherCarIndex : ""}`;
    const simTime = this.simTime;
    const speedKmh = entry.carIndex === 0 ? this.speedBeforeStep : car.telemetry.speedKmh;
    let burst = this.contactBursts.get(key);
    if (!burst) {
      burst = {
        key,
        car,
        carIndex: entry.carIndex,
        zone: entry.zone,
        surface,
        otherCarIndex,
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
        speedKmh,
      };
      this.contactBursts.set(key, burst);
    }
    burst.speedKmh = Math.max(burst.speedKmh, speedKmh);
    burst.lastTime = simTime;
    burst.totalDv += dv;
    burst.weight += dv;
    burst.px += point.x * dv;
    burst.py += point.y * dv;
    burst.pz += point.z * dv;
    const local = this.tmpV4
      .copy(point)
      .sub(car.group.position)
      .applyQuaternion(this.tmpQ.copy(car.group.quaternion).invert());
    burst.lx += local.x * dv;
    burst.ly += local.y * dv;
    burst.lz += local.z * dv;
    burst.events++;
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
    const car = burst.car;
    const isPlayer = burst.carIndex === 0;
    const localPoint = new THREE.Vector3(burst.lx / burst.weight, burst.ly / burst.weight, burst.lz / burst.weight);
    // Direzione "verso l'interno" dell'auto: deforma la lamiera verso il centro.
    const localInward = new THREE.Vector3(-localPoint.x, -localPoint.y * 0.35, -localPoint.z);
    if (localInward.lengthSq() < 1e-5) localInward.set(0, 1, 0);
    localInward.normalize();

    const speedBefore = burst.speedKmh;
    // Il danno usa il punto congelato al momento dell'urto, nello spazio locale.
    const report = car.applyLocalImpact(localPoint, localInward.clone(), severity, burst.zone);
    if (isPlayer && report) this.lastReport = report;
    // Effetti e regia usano la posa attuale dell'auto, coerente con il pannello deformato.
    const centerWorld = car.group.localToWorld(localPoint.clone());
    const carPos = car.position(this.tmpV2);
    const inward = new THREE.Vector3().copy(carPos).sub(centerWorld);
    inward.y *= 0.35;
    if (inward.lengthSq() < 1e-5) inward.copy(localInward).applyQuaternion(car.group.quaternion);
    inward.normalize();

    const carVel = car.velocity(this.tmpV4);
    const outDir = inward.clone().negate();

    // Scintille, lampo, fumo
    const sparkCount = Math.round(Math.min(70, 6 + severity * 10));
    this.effects.emitSparks(centerWorld, outDir, sparkCount, 0.7 + severity * 0.16, carVel, 0.85);
    if (isPlayer) {
      this.effects.flash(centerWorld, 0xff9f4a, 2.2 + severity * 0.8, 0.22 + Math.min(0.16, severity * 0.02));
    }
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
    if (isPlayer) {
      this.director.addShake(clamp(0.04 + severity * 0.035, 0.04, 0.32));
    }

    // Audio: un solo suono per collisione tra rivali, volume ridotto.
    if (isPlayer) {
      if (severity >= 0.55) {
        this.audio.impact(clamp01((severity - 0.3) / 5.2), false);
      } else {
        this.audio.scrape(clamp01(severity / 0.8));
      }
    } else if (
      severity >= 0.55 &&
      (burst.surface !== "car" || burst.carIndex < burst.otherCarIndex)
    ) {
      this.audio.impact(clamp01((severity - 0.3) / 5.2) * 0.4, false);
    }

    if (!isPlayer || !report) return;

    // Punteggio
    const gained =
      Math.round(severity * 80) +
      report.detached.length * 230 +
      (report.glassJustShattered ? 95 : 0);
    this.score += Math.max(0, gained);

    // Regia slow-motion: soglie selettive e disattivabile dalle impostazioni.
    const worthCinema = shouldTriggerSlowMo(
      {
        severity,
        detachedCount: report.detached.length,
        glassJustShattered: report.glassJustShattered,
      },
      this.slowMoEnabled,
    );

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

  private buildMinimapData(): MinimapData {
    const p = this.car.position(this.minimapPos);
    const pf = this.car.forwardVector(this.minimapForward);
    const player = { x: p.x, z: p.z, forwardX: pf.x, forwardZ: pf.z, dead: this.car.isWrecked };
    const rivals = this.rivals.map((rival) => {
      const rp = rival.car.position(this.minimapPos);
      const rf = rival.car.forwardVector(this.minimapForward);
      return {
        x: rp.x,
        z: rp.z,
        forwardX: rf.x,
        forwardZ: rf.z,
        color: rival.color,
        dead: rival.car.isWrecked,
      };
    });
    return { player, rivals };
  }

  private buildHudData(): HudData {
    const t = this.car.telemetry;
    return {
      lapTime: this.progress.lapTime,
      lapRunning: this.progress.lapRunning,
      bestLap: this.progress.bestLap,
      lapCount: Math.min(this.progress.completedLaps + 1, this.track.raceLaps),
      speedKmh: t.speedKmh,
      rpm: t.rpm,
      gear: t.gear,
      score: this.score,
      integrity: this.car.getIntegrity(),
      position: this.racePositions[0] ?? 1,
      minimap: this.buildMinimapData(),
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
    this.cancelCountdown();
    const frame = this.track.frameAtU(u);
    const yawDelta = new THREE.Quaternion().setFromAxisAngle(
      new THREE.Vector3(0, 1, 0),
      side * THREE.MathUtils.degToRad(angleDeg),
    );
    const q = yawDelta.clone().multiply(frame.quaternion);
    const dir = frame.forward.clone().applyQuaternion(yawDelta).normalize();
    const pos = frame.pos
      .clone()
      .addScaledVector(frame.right, side * startLateral)
      .addScaledVector(frame.up, 0.62);
    this.car.body.setTranslation({ x: pos.x, y: pos.y, z: pos.z }, true);
    this.car.body.setRotation({ x: q.x, y: q.y, z: q.z, w: q.w }, true);
    const speed = speedKmh / 3.6;
    this.car.body.setLinvel({ x: dir.x * speed, y: dir.y * speed, z: dir.z * speed }, true);
    this.car.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
    this.car.body.resetForces(true);
    // Sposta le rivali lontano dalla zona del test e le tiene ferme.
    for (let i = 0; i < this.rivals.length; i++) {
      const rival = this.rivals[i];
      const u = (0.16 + i * 0.07) % 1;
      rival.car.placeAt(this.track.frameAtU(u), 0);
      rival.ai.reset(u, 999);
    }
    this.car.syncRenderHistory();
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
    const rivals = this.rivals.map((rival, i) => {
      const p = rival.car.position(new THREE.Vector3());
      return {
        u: Number(rival.ai.u.toFixed(4)),
        speedKmh: Number(rival.car.telemetry.speedKmh.toFixed(1)),
        x: Number(p.x.toFixed(2)),
        z: Number(p.z.toFixed(2)),
        recoveries: rival.ai.recoveries,
        integrity: Number(rival.car.getIntegrity().toFixed(3)),
        raceLaps: rival.ai.raceLaps,
        position: this.racePositions[i + 1] ?? i + 2,
        racecraft: rival.ai.racecraftSnapshot(),
      };
    });
    return {
      state: this.state,
      quality: this.quality,
      weather: this.weather,
      aiLevel: this.aiLevel,
      carModel: this.carModel,
      carName: CAR_MODELS[this.carModel].name,
      trackId: this.trackId,
      trackName: this.track.def.name,
      trackLength: Number(this.track.length.toFixed(1)),
      pixelRatio: Number(this.renderer.getPixelRatio().toFixed(2)),
      slowMoEnabled: this.slowMoEnabled,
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
      raceLaps: this.playerRace.laps,
      racePosition: this.racePositions[0] ?? 1,
      raceClock: Number(this.raceClock.toFixed(2)),
      countdownPhase: this.countdownPhase,
      countdownElapsed: Number(this.countdownElapsed.toFixed(2)),
      gridLocked: this.isGridLocked(),
      rivals,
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
      setWeather: (weather: WeatherMode) => this.applyWeather(weather),
      setAILevel: (level: AILevel) => this.setAILevel(level),
      setTrack: (track: TrackId) => this.setTrack(track),
      setCarModel: (model: CarModelId) => this.setCarModel(model),
      skipCountdown: () => this.cancelCountdown(),
      setSlowMo: (enabled: boolean) => this.setSlowMoEnabled(enabled),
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
    for (const rival of this.rivals) rival.car.dispose();
    this.car.dispose();
    this.composer?.dispose();
    this.renderer.dispose();
  }
}
