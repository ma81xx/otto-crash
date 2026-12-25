import type { FullscreenState } from "./fullscreen";
import { TAU, clamp01, formatTime, padScore } from "./math";
import { isWeatherMode, type WeatherMode } from "./weather";
import { isAILevel, type AILevel } from "./ai-racecraft";
import { CAR_MODELS, isCarModelId, type CarModelId } from "./car-models";
import {
  createMinimapProjection,
  minimapHeadingAngle,
  projectMinimapPoint,
  type MinimapPoint,
  type MinimapProjection,
} from "./minimap";
import { isTrackId, type TrackDef, type TrackId } from "./track-defs";
import { buildTrackShape } from "./track-shape";

export type QualityLevel = "high" | "low";

export interface UIHandlers {
  onStart: () => void;
  onResume: () => void;
  onRestart: () => void;
  onQuality: (quality: QualityLevel) => void;
  onWeather: (weather: WeatherMode) => void;
  onAILevel: (level: AILevel) => void;
  onTrack: (track: TrackId) => void;
  onCarModel: (model: CarModelId) => void;
  onAudioToggle: () => void;
  onSlowMoToggle: () => void;
  onFullscreen: () => void;
  onInstall: () => void;
  onRaceRestart: () => void;
}

export interface MinimapVehicleData {
  x: number;
  z: number;
  forwardX: number;
  forwardZ: number;
}

export interface MinimapRivalData extends MinimapVehicleData {
  color: string;
  dead: boolean;
}

export interface MinimapData {
  player: MinimapVehicleData & { dead: boolean };
  rivals: MinimapRivalData[];
}

export interface HudData {
  lapTime: number;
  lapRunning: boolean;
  bestLap: number | null;
  lapCount: number;
  speedKmh: number;
  rpm: number;
  gear: string;
  score: number;
  integrity: number;
  position: number;
  minimap: MinimapData;
}

export interface RivalMarkerData {
  x: number;
  y: number;
  visible: boolean;
  position: number;
  integrity: number;
  dead: boolean;
}

export interface RaceOverData {
  winner: boolean;
  position: number;
  total: number;
  time: number;
  score: number;
  winnerName: string | null;
  laps: number;
}

export interface CinemaCaption {
  kicker: string;
  title: string;
  meta: string;
  code: string;
}

function byId<T extends Element>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Elemento UI mancante: #${id}`);
  return el as unknown as T;
}

export class GameUI {
  private app = byId<HTMLDivElement>("app");
  private loading = byId<HTMLDivElement>("loading");
  private menu = byId<HTMLDivElement>("menu");
  private pause = byId<HTMLDivElement>("pause");
  private hud = byId<HTMLDivElement>("hud");
  private lapTime = byId<HTMLSpanElement>("lap-time");
  private bestTime = byId<HTMLSpanElement>("best-time");
  private lapCount = byId<HTMLSpanElement>("lap-count");
  private speedValue = byId<HTMLSpanElement>("speed-value");
  private rpmValue = byId<HTMLSpanElement>("rpm-value");
  private rpmArc = byId<SVGPathElement>("rpm-arc");
  private gearValue = byId<HTMLElement>("gear-value");
  private crashScore = byId<HTMLSpanElement>("crash-score");
  private integrityFill = byId<HTMLElement>("integrity-fill");
  private integrityValue = byId<HTMLSpanElement>("integrity-value");
  private slowmoBadge = byId<HTMLDivElement>("slowmo-badge");
  private slowmoShot = byId<HTMLElement>("slowmo-shot");
  private countdown = byId<HTMLDivElement>("countdown");
  private countdownLabel = byId<HTMLElement>("countdown-label");
  private countdownNote = byId<HTMLElement>("countdown-note");
  private crashKicker = byId<HTMLSpanElement>("crash-kicker");
  private crashTitle = byId<HTMLElement>("crash-title");
  private crashMeta = byId<HTMLSpanElement>("crash-meta");
  private toast = byId<HTMLDivElement>("toast");
  private canvas = byId<HTMLCanvasElement>("game");
  private menuAudio = byId<HTMLButtonElement>("menu-audio");
  private pauseAudio = byId<HTMLButtonElement>("pause-audio");
  private menuSlowMo = byId<HTMLButtonElement>("menu-slowmo");
  private pauseSlowMo = byId<HTMLButtonElement>("pause-slowmo");
  private menuFullscreenBtn = byId<HTMLButtonElement>("menu-fullscreen-btn");
  private pauseFullscreenBtn = byId<HTMLButtonElement>("pause-fullscreen-btn");
  private installBtn = byId<HTMLButtonElement>("install-btn");
  private fullscreenButtons = [this.menuFullscreenBtn, this.pauseFullscreenBtn];
  private startBtn = byId<HTMLButtonElement>("start-btn");
  private resumeBtn = byId<HTMLButtonElement>("resume-btn");
  private restartBtn = byId<HTMLButtonElement>("restart-btn");
  private pauseBest = byId<HTMLElement>("pause-best");
  private pauseCrashes = byId<HTMLElement>("pause-crashes");
  private pauseScore = byId<HTMLElement>("pause-score");
  private racePosition = byId<HTMLElement>("race-position");
  private raceField = byId<HTMLElement>("race-field");
  private rivalLayer = byId<HTMLDivElement>("rival-markers");
  private minimapCanvas = byId<HTMLCanvasElement>("minimap-canvas");
  private minimapCtx = this.minimapCanvas.getContext("2d");
  private minimapProjection: MinimapProjection | null = null;
  private minimapOutline: MinimapPoint[] = [];
  private minimapStart: { x: number; y: number; angle: number } | null = null;
  private raceOver = byId<HTMLDivElement>("race-over");
  private raceTitle = byId<HTMLElement>("race-title");
  private raceSubtitle = byId<HTMLParagraphElement>("race-subtitle");
  private raceFinalPosition = byId<HTMLElement>("race-final-position");
  private raceTime = byId<HTMLElement>("race-time");
  private raceScore = byId<HTMLElement>("race-score");
  private raceRestartBtn = byId<HTMLButtonElement>("race-restart-btn");
  private rivalMarkers: Array<{
    root: HTMLDivElement;
    pos: HTMLElement;
    fill: HTMLElement;
    lastPosition: number;
    lastState: string;
  }> = [];
  private qualityButtons = Array.from(document.querySelectorAll<HTMLButtonElement>(".seg-btn[data-quality]"));
  private weatherButtons = Array.from(document.querySelectorAll<HTMLButtonElement>(".seg-btn[data-weather]"));
  private aiButtons = Array.from(document.querySelectorAll<HTMLButtonElement>(".seg-btn[data-ai-level]"));
  private carButtons = Array.from(document.querySelectorAll<HTMLButtonElement>(".car-btn[data-car-model]"));
  private carNotes = Array.from(document.querySelectorAll<HTMLElement>(".car-picker-note"));
  private trackButtons = Array.from(document.querySelectorAll<HTMLButtonElement>(".track-btn[data-track]"));
  private trackNotes = Array.from(document.querySelectorAll<HTMLElement>(".track-picker-note"));
  private carModel: CarModelId = "originale";
  private trackId: TrackId = "otto";
  private quality: QualityLevel = "low";
  private lastHud: Record<string, string | number> = {};
  private toastTimeout: number | null = null;
  private loadingSub = byId<HTMLParagraphElement>("loading-sub");

  constructor(handlers: UIHandlers) {
    this.startBtn.addEventListener("click", () => handlers.onStart());
    this.resumeBtn.addEventListener("click", () => handlers.onResume());
    this.restartBtn.addEventListener("click", () => handlers.onRestart());
    for (const btn of this.qualityButtons) {
      btn.addEventListener("click", () => {
        const q = btn.dataset.quality as QualityLevel;
        handlers.onQuality(q);
      });
    }
    for (const btn of this.weatherButtons) {
      btn.addEventListener("click", () => {
        const w = btn.dataset.weather;
        if (isWeatherMode(w)) handlers.onWeather(w);
      });
    }
    for (const btn of this.aiButtons) {
      btn.addEventListener("click", () => {
        const level = btn.dataset.aiLevel;
        if (isAILevel(level)) handlers.onAILevel(level);
      });
    }
    for (const btn of this.trackButtons) {
      btn.addEventListener("click", () => {
        const track = btn.dataset.track;
        if (isTrackId(track)) handlers.onTrack(track);
      });
    }
    for (const btn of this.carButtons) {
      btn.addEventListener("click", () => {
        const model = btn.dataset.carModel;
        if (isCarModelId(model)) handlers.onCarModel(model);
      });
    }
    this.menuAudio.addEventListener("click", () => handlers.onAudioToggle());
    this.pauseAudio.addEventListener("click", () => handlers.onAudioToggle());
    this.menuSlowMo.addEventListener("click", () => handlers.onSlowMoToggle());
    this.pauseSlowMo.addEventListener("click", () => handlers.onSlowMoToggle());
    this.installBtn.addEventListener("click", () => handlers.onInstall());
    for (const btn of this.fullscreenButtons) {
      btn.addEventListener("click", () => handlers.onFullscreen());
    }
    this.raceRestartBtn.addEventListener("click", () => handlers.onRaceRestart());
  }

  /** Prepara la sagoma del tracciato sulla minimappa; le auto vengono disegnate a ogni HUD. */
  setMinimapTrack(def: TrackDef): void {
    const shape = buildTrackShape(def);
    const projection = createMinimapProjection(shape.points);
    const w = this.minimapCanvas.width;
    const h = this.minimapCanvas.height;
    this.minimapProjection = projection;
    this.minimapOutline = shape.points.map((p) => {
      const q = projectMinimapPoint(projection, p.x, p.z);
      return { x: q.x * w, y: q.y * h };
    });
    const n = shape.points.length;
    if (n >= 2) {
      const first = shape.points[0];
      const next = shape.points[1];
      const prev = shape.points[n - 1];
      const start = projectMinimapPoint(projection, first.x, first.z);
      this.minimapStart = {
        x: start.x * w,
        y: start.y * h,
        angle: minimapHeadingAngle(next.x - prev.x, next.z - prev.z),
      };
    } else {
      this.minimapStart = null;
    }
    this.drawMinimapBase();
  }

  private drawMinimapBase(): void {
    const ctx = this.minimapCtx;
    if (!ctx || this.minimapOutline.length < 2) return;
    const w = this.minimapCanvas.width;
    const h = this.minimapCanvas.height;
    ctx.clearRect(0, 0, w, h);
    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(this.minimapOutline[0].x, this.minimapOutline[0].y);
    for (let i = 1; i < this.minimapOutline.length; i++) {
      ctx.lineTo(this.minimapOutline[i].x, this.minimapOutline[i].y);
    }
    ctx.closePath();
    ctx.lineWidth = 30;
    ctx.strokeStyle = "rgba(4, 6, 11, 0.82)";
    ctx.stroke();
    ctx.lineWidth = 14;
    ctx.strokeStyle = "rgba(246, 240, 228, 0.84)";
    ctx.stroke();
    if (this.minimapStart) {
      const s = this.minimapStart;
      const px = Math.cos(s.angle) * 12;
      const py = Math.sin(s.angle) * 12;
      ctx.beginPath();
      ctx.moveTo(s.x - px, s.y - py);
      ctx.lineTo(s.x + px, s.y + py);
      ctx.lineWidth = 8;
      ctx.strokeStyle = "#ff5b1f";
      ctx.stroke();
    }
  }

  private updateMinimap(data: MinimapData): void {
    this.drawMinimapBase();
    const ctx = this.minimapCtx;
    const projection = this.minimapProjection;
    if (!ctx || !projection) return;
    const w = this.minimapCanvas.width;
    const h = this.minimapCanvas.height;

    for (const rival of data.rivals) {
      const q = projectMinimapPoint(projection, rival.x, rival.z);
      const x = Math.min(w - 21, Math.max(21, q.x * w));
      const y = Math.min(h - 21, Math.max(21, q.y * h));
      ctx.beginPath();
      ctx.arc(x, y, 15, 0, TAU);
      ctx.fillStyle = rival.dead ? "#6b6f78" : rival.color;
      ctx.fill();
      ctx.lineWidth = 6;
      ctx.strokeStyle = "rgba(7, 9, 14, 0.92)";
      ctx.stroke();
    }

    const player = data.player;
    const q = projectMinimapPoint(projection, player.x, player.z);
    const x = Math.min(w - 30, Math.max(30, q.x * w));
    const y = Math.min(h - 30, Math.max(30, q.y * h));
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(minimapHeadingAngle(player.forwardX, player.forwardZ));
    ctx.beginPath();
    ctx.moveTo(0, -28);
    ctx.lineTo(21, 19);
    ctx.lineTo(0, 10);
    ctx.lineTo(-21, 19);
    ctx.closePath();
    ctx.fillStyle = player.dead ? "#6b6f78" : "#ff5b1f";
    ctx.fill();
    ctx.lineWidth = 6;
    ctx.strokeStyle = "#f6f0e4";
    ctx.stroke();
    ctx.restore();
  }

  setRivalCount(count: number): void {
    while (this.rivalMarkers.length < count) {
      const root = document.createElement("div");
      root.className = "rival-marker is-offscreen";
      const pos = document.createElement("span");
      pos.className = "rival-pos mono";
      pos.textContent = `P${this.rivalMarkers.length + 2}`;
      const bar = document.createElement("span");
      bar.className = "rival-bar";
      const fill = document.createElement("i");
      bar.appendChild(fill);
      root.append(pos, bar);
      this.rivalLayer.appendChild(root);
      this.rivalMarkers.push({ root, pos, fill, lastPosition: this.rivalMarkers.length + 2, lastState: "" });
    }
    while (this.rivalMarkers.length > count) {
      const marker = this.rivalMarkers.pop();
      marker?.root.remove();
    }
    this.raceField.textContent = String(count + 1);
  }

  updateRivalMarkers(markers: RivalMarkerData[]): void {
    for (let i = 0; i < this.rivalMarkers.length; i++) {
      const marker = this.rivalMarkers[i];
      const data = markers[i];
      if (!data || !data.visible) {
        marker.root.classList.add("is-offscreen");
        continue;
      }
      marker.root.classList.remove("is-offscreen");
      marker.root.style.transform = `translate3d(${data.x.toFixed(1)}px, ${data.y.toFixed(1)}px, 0) translate(-50%, -100%)`;
      if (marker.lastPosition !== data.position) {
        marker.lastPosition = data.position;
        marker.pos.textContent = `P${data.position}`;
      }
      const integrity = clamp01(data.integrity);
      marker.fill.style.transform = `scaleX(${integrity})`;
      let state = "";
      if (data.dead || integrity <= 0.005) state = "is-dead";
      else if (integrity <= 0.25) state = "is-bad";
      else if (integrity <= 0.5) state = "is-warn";
      if (state !== marker.lastState) {
        marker.root.classList.remove("is-warn", "is-bad", "is-dead");
        if (state) marker.root.classList.add(state);
        marker.lastState = state;
      }
    }
  }

  showRaceOver(data: RaceOverData): void {
    this.raceTitle.textContent = data.winner ? "HAI VINTO!" : "GARA FINITA";
    this.raceSubtitle.textContent = data.winner
      ? `Hai completato ${data.laps} giri in testa al crash derby.`
      : `${data.winnerName ?? "Un avversario"} ha tagliato il traguardo per primo. Chiudi in P${data.position}.`;
    this.raceFinalPosition.textContent = `P${data.position} / ${data.total}`;
    this.raceTime.textContent = formatTime(data.time);
    this.raceScore.textContent = padScore(data.score);
    this.raceOver.classList.remove("is-hidden");
    window.setTimeout(() => this.raceRestartBtn.focus(), 60);
  }

  hideRaceOver(): void {
    this.raceOver.classList.add("is-hidden");
    this.canvas.focus({ preventScroll: true });
  }

  setLoadingSub(text: string): void {
    this.loadingSub.textContent = text;
  }

  /** Attiva classi e testi dell'interfaccia touch (comandi, hint, menu). */
  setTouchMode(enabled: boolean): void {
    this.app.classList.toggle("is-touch", enabled);
  }

  finishLoading(): void {
    this.loading.classList.add("is-done");
  }

  hideMenu(): void {
    this.menu.classList.add("is-hidden");
    this.app.classList.remove("is-menu");
    this.hud.classList.remove("is-hidden");
  }

  showMenu(): void {
    this.menu.classList.remove("is-hidden");
    this.app.classList.add("is-menu");
    this.hud.classList.add("is-hidden");
  }

  showPause(stats: { best: number | null; crashes: number; score: number }): void {
    this.pauseBest.textContent = formatTime(stats.best);
    this.pauseCrashes.textContent = String(stats.crashes);
    this.pauseScore.textContent = padScore(stats.score);
    this.app.classList.add("is-paused");
    this.pause.classList.remove("is-hidden");
    window.setTimeout(() => this.resumeBtn.focus(), 60);
  }

  hidePause(): void {
    this.app.classList.remove("is-paused");
    this.pause.classList.add("is-hidden");
    this.canvas.focus({ preventScroll: true });
  }

  setQuality(quality: QualityLevel): void {
    this.quality = quality;
    for (const btn of this.qualityButtons) {
      const active = btn.dataset.quality === quality;
      btn.classList.toggle("is-active", active);
      btn.setAttribute("aria-pressed", String(active));
    }
  }

  getQuality(): QualityLevel {
    return this.quality;
  }

  /** Evidenzia il modello scelto e aggiorna la descrizione in menu e pausa. */
  setCarModel(model: CarModelId): void {
    this.carModel = model;
    const info = CAR_MODELS[model];
    for (const btn of this.carButtons) {
      const active = btn.dataset.carModel === model;
      btn.classList.toggle("is-active", active);
      btn.setAttribute("aria-pressed", String(active));
      if (active) {
        // Mantiene il pulsante attivo visibile nella striscia orizzontale, senza muovere la pagina.
        const track = btn.parentElement;
        if (track && track.scrollWidth > track.clientWidth + 1) {
          const left = btn.offsetLeft;
          const right = left + btn.offsetWidth;
          if (left < track.scrollLeft) track.scrollLeft = Math.max(0, left - 8);
          else if (right > track.scrollLeft + track.clientWidth) track.scrollLeft = right - track.clientWidth + 8;
        }
      }
    }
    const note = `${info.category} · ${info.tagline}`;
    for (const el of this.carNotes) el.textContent = note;
  }

  getCarModel(): CarModelId {
    return this.carModel;
  }

  /** Evidenzia il tracciato scelto e aggiorna la scheda con lunghezza e giri. */
  setTrack(track: TrackId, note: string): void {
    this.trackId = track;
    for (const btn of this.trackButtons) {
      const active = btn.dataset.track === track;
      btn.classList.toggle("is-active", active);
      btn.setAttribute("aria-pressed", String(active));
    }
    for (const el of this.trackNotes) el.textContent = note;
  }

  getTrack(): TrackId {
    return this.trackId;
  }

  setWeather(weather: WeatherMode): void {
    for (const btn of this.weatherButtons) {
      const active = btn.dataset.weather === weather;
      btn.classList.toggle("is-active", active);
      btn.setAttribute("aria-pressed", String(active));
    }
    this.app.dataset.weather = weather;
    this.app.classList.toggle("weather-rain", weather === "rain");
    this.app.classList.toggle("weather-night", weather === "night");
  }

  setAILevel(level: AILevel): void {
    for (const btn of this.aiButtons) {
      const active = btn.dataset.aiLevel === level;
      btn.classList.toggle("is-active", active);
      btn.setAttribute("aria-pressed", String(active));
    }
  }

  setAudioMuted(muted: boolean): void {
    const label = muted ? "AUDIO OFF" : "AUDIO ON";
    const html = `<span class="audio-icon" aria-hidden="true"></span> ${label}`;
    for (const btn of [this.menuAudio, this.pauseAudio]) {
      btn.classList.toggle("is-active", !muted);
      btn.setAttribute("aria-pressed", String(!muted));
      btn.innerHTML = html;
    }
  }

  setSlowMoEnabled(enabled: boolean): void {
    const label = enabled ? "RALLENTATORE ON" : "RALLENTATORE OFF";
    const html = `<span class="slowmo-icon" aria-hidden="true"></span> ${label}`;
    for (const btn of [this.menuSlowMo, this.pauseSlowMo]) {
      btn.classList.toggle("is-active", enabled);
      btn.setAttribute("aria-pressed", String(enabled));
      btn.innerHTML = html;
    }
  }

  /** Mostra il countdown di partenza (3, 2, 1, VIA!) oppure lo nasconde con null. */
  setCountdown(label: string | null, go = false): void {
    this.app.classList.toggle("is-countdown", label !== null);
    if (label === null) {
      this.countdown.classList.remove("is-active", "is-go");
      this.countdown.setAttribute("aria-hidden", "true");
      this.countdownLabel.classList.remove("is-pop");
      return;
    }
    const changed = this.countdownLabel.textContent !== label;
    this.countdownLabel.textContent = label;
    this.countdownNote.textContent = go ? "SEMAFORO VERDE" : "SEMAFORO ROSSO";
    this.countdown.classList.toggle("is-go", go);
    this.countdown.classList.add("is-active");
    this.countdown.setAttribute("aria-hidden", "false");
    if (changed) {
      this.countdownLabel.classList.remove("is-pop");
      // Riavvia l'animazione di ingresso del numero.
      void this.countdownLabel.offsetWidth;
      this.countdownLabel.classList.add("is-pop");
    }
  }

  setInstallAvailable(available: boolean): void {
    this.installBtn.hidden = !available;
  }

  setFullscreenState(state: FullscreenState): void {
    const visible = state.supported && !state.standalone;
    for (const btn of this.fullscreenButtons) {
      btn.hidden = !visible;
      btn.classList.toggle("is-active", state.active);
      btn.setAttribute("aria-pressed", String(state.active));
      btn.setAttribute("aria-label", state.active ? "Esci da schermo intero" : "Attiva schermo intero");
      const label = btn.querySelector<HTMLElement>(".chip-label");
      if (label) label.textContent = state.active ? "ESCI" : "SCHERMO INTERO";
    }
  }

  setCinema(active: boolean, caption?: CinemaCaption): void {
    this.app.classList.toggle("cinema-active", active);
    this.slowmoBadge.classList.toggle("is-active", active);
    if (active && caption) {
      this.crashKicker.textContent = caption.kicker;
      this.crashTitle.textContent = caption.title;
      this.crashMeta.textContent = caption.meta;
      this.slowmoShot.textContent = caption.code;
    }
  }

  showToast(text: string, duration = 1900): void {
    this.toast.textContent = text;
    this.toast.classList.add("is-visible");
    if (this.toastTimeout !== null) window.clearTimeout(this.toastTimeout);
    this.toastTimeout = window.setTimeout(() => {
      this.toast.classList.remove("is-visible");
      this.toastTimeout = null;
    }, duration);
  }

  updateHud(data: HudData, force = false): void {
    const lapText = formatTime(data.lapRunning ? data.lapTime : 0);
    const bestText = formatTime(data.bestLap);
    const speed = Math.round(data.speedKmh).toString().padStart(3, "0");
    const rpm = String(Math.round(data.rpm / 10) * 10);
    const score = padScore(data.score);
    const lap = String(data.lapCount).padStart(2, "0");
    const position = String(data.position);
    const integrityPct = Math.round(clamp01(data.integrity) * 100);

    if (force || this.lastHud.lapTimeText !== lapText) {
      this.lapTime.textContent = lapText;
      this.lastHud.lapTimeText = lapText;
    }
    if (force || this.lastHud.bestTimeText !== bestText) {
      this.bestTime.textContent = bestText;
      this.lastHud.bestTimeText = bestText;
    }
    if (force || this.lastHud.lapCount !== lap) {
      this.lapCount.textContent = lap;
      this.lastHud.lapCount = lap;
    }
    if (force || this.lastHud.racePosition !== position) {
      this.racePosition.textContent = position;
      this.lastHud.racePosition = position;
    }
    if (force || this.lastHud.speedKmh !== speed) {
      this.speedValue.textContent = speed;
      this.lastHud.speedKmh = speed;
    }
    if (force || this.lastHud.rpm !== rpm) {
      this.rpmValue.textContent = rpm;
      this.lastHud.rpm = rpm;
      // Scala 800–8000 giri/min: il fondo scala resta libero per il fuorigiri.
      const ratio = clamp01((data.rpm - 800) / 7200);
      this.rpmArc.style.strokeDashoffset = String(100 - ratio * 100);
      this.rpmArc.classList.toggle("is-redline", data.rpm >= 6800);
    }
    if (force || this.lastHud.gear !== data.gear) {
      this.gearValue.textContent = data.gear;
      this.lastHud.gear = data.gear;
    }
    if (force || this.lastHud.score !== score) {
      this.crashScore.textContent = score;
      this.lastHud.score = score;
    }
    if (force || this.lastHud.integrity !== integrityPct) {
      this.integrityValue.textContent = `${integrityPct}%`;
      this.integrityFill.style.transform = `scaleX(${clamp01(data.integrity)})`;
      this.lastHud.integrity = integrityPct;
    }
    this.updateMinimap(data.minimap);
  }
}
