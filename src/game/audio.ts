import { clamp01, lerp, mulberry32 } from "./math";

export interface AudioDriveState {
  active: boolean;
  rpm: number;
  throttle: number;
  brake: number;
  speedNorm: number;
  slip: number;
  slowMo: number;
  engineHealth: number;
}

/**
 * Audio interamente sintetizzato con Web Audio: nessun campione esterno.
 * Motore, vento, pneumatici, impatti, vetri e transizioni slow-motion.
 */
export class GameAudio {
  private ctx: AudioContext | null = null;
  private master!: GainNode;
  private toneFilter!: BiquadFilterNode;
  private sfxBus!: GainNode;
  private engineGain!: GainNode;
  private engineFilter!: BiquadFilterNode;
  private oscMain!: OscillatorNode;
  private oscHarmonic!: OscillatorNode;
  private oscSub!: OscillatorNode;
  private oscOctave!: OscillatorNode;
  private mainGain!: GainNode;
  private harmonicGain!: GainNode;
  private subGain!: GainNode;
  private octaveGain!: GainNode;
  private tireGain!: GainNode;
  private windGain!: GainNode;
  private rainGain: GainNode | null = null;
  private rainActive = false;
  private noiseBuffer!: AudioBuffer;
  private rng = mulberry32(7331);

  muted = false;
  private slowMoActive = false;
  private initialized = false;

  get ready(): boolean {
    return this.initialized;
  }

  init(): void {
    if (this.initialized) {
      void this.ctx?.resume();
      return;
    }
    const Ctor =
      window.AudioContext ??
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return;
    const ctx = new Ctor();
    this.ctx = ctx;
    this.initialized = true;

    this.master = ctx.createGain();
    this.master.gain.value = this.muted ? 0 : 0.82;
    this.master.connect(ctx.destination);

    this.toneFilter = ctx.createBiquadFilter();
    this.toneFilter.type = "lowpass";
    this.toneFilter.frequency.value = 20000;
    this.toneFilter.Q.value = 0.4;
    this.toneFilter.connect(this.master);

    this.sfxBus = ctx.createGain();
    this.sfxBus.gain.value = 0.9;
    this.sfxBus.connect(this.master);

    this.noiseBuffer = this.createNoiseBuffer(ctx, 2.5);

    // ── Motore ──
    this.engineGain = ctx.createGain();
    this.engineGain.gain.value = 0;
    this.engineFilter = ctx.createBiquadFilter();
    this.engineFilter.type = "lowpass";
    this.engineFilter.frequency.value = 600;
    this.engineFilter.Q.value = 1.1;

    const shaper = ctx.createWaveShaper();
    shaper.curve = this.makeDistortionCurve(2.4);
    shaper.oversample = "2x";

    this.engineFilter.connect(shaper);
    shaper.connect(this.engineGain);
    this.engineGain.connect(this.toneFilter);

    this.oscMain = ctx.createOscillator();
    this.oscMain.type = "sawtooth";
    this.oscMain.frequency.value = 42;
    this.mainGain = ctx.createGain();
    this.mainGain.gain.value = 0.34;
    this.oscMain.connect(this.mainGain);
    this.mainGain.connect(this.engineFilter);

    this.oscHarmonic = ctx.createOscillator();
    this.oscHarmonic.type = "sawtooth";
    this.oscHarmonic.frequency.value = 84;
    this.oscHarmonic.detune.value = 9;
    this.harmonicGain = ctx.createGain();
    this.harmonicGain.gain.value = 0.14;
    this.oscHarmonic.connect(this.harmonicGain);
    this.harmonicGain.connect(this.engineFilter);

    this.oscSub = ctx.createOscillator();
    this.oscSub.type = "square";
    this.oscSub.frequency.value = 21;
    this.subGain = ctx.createGain();
    this.subGain.gain.value = 0.18;
    this.oscSub.connect(this.subGain);
    this.subGain.connect(this.engineFilter);

    this.oscOctave = ctx.createOscillator();
    this.oscOctave.type = "triangle";
    this.oscOctave.frequency.value = 126;
    this.octaveGain = ctx.createGain();
    this.octaveGain.gain.value = 0.08;
    this.oscOctave.connect(this.octaveGain);
    this.octaveGain.connect(this.engineFilter);

    this.oscMain.start();
    this.oscHarmonic.start();
    this.oscSub.start();
    this.oscOctave.start();

    // ── Pneumatici ──
    const tireSrc = ctx.createBufferSource();
    tireSrc.buffer = this.noiseBuffer;
    tireSrc.loop = true;
    const tireFilter = ctx.createBiquadFilter();
    tireFilter.type = "bandpass";
    tireFilter.frequency.value = 1550;
    tireFilter.Q.value = 2.4;
    this.tireGain = ctx.createGain();
    this.tireGain.gain.value = 0;
    tireSrc.connect(tireFilter);
    tireFilter.connect(this.tireGain);
    this.tireGain.connect(this.toneFilter);
    tireSrc.start();

    // ── Vento ──
    const windSrc = ctx.createBufferSource();
    windSrc.buffer = this.noiseBuffer;
    windSrc.loop = true;
    windSrc.playbackRate.value = 0.72;
    const windFilter = ctx.createBiquadFilter();
    windFilter.type = "lowpass";
    windFilter.frequency.value = 520;
    windFilter.Q.value = 0.3;
    this.windGain = ctx.createGain();
    this.windGain.gain.value = 0;
    windSrc.connect(windFilter);
    windFilter.connect(this.windGain);
    this.windGain.connect(this.toneFilter);
    windSrc.start();

    // ── Pioggia (solo con meteo piovoso) ──
    const rainSrc = ctx.createBufferSource();
    rainSrc.buffer = this.noiseBuffer;
    rainSrc.loop = true;
    rainSrc.playbackRate.value = 1.37;
    const rainFilter = ctx.createBiquadFilter();
    rainFilter.type = "bandpass";
    rainFilter.frequency.value = 2400;
    rainFilter.Q.value = 0.45;
    this.rainGain = ctx.createGain();
    this.rainGain.gain.value = this.rainActive ? 0.065 : 0;
    rainSrc.connect(rainFilter);
    rainFilter.connect(this.rainGain);
    this.rainGain.connect(this.toneFilter);
    rainSrc.start();
  }

  /** Attiva o spegne il sottofondo di pioggia (sintetizzato, nessun campione). */
  setRain(active: boolean): void {
    if (this.rainActive === active) return;
    this.rainActive = active;
    if (!this.ctx || !this.rainGain) return;
    const now = this.ctx.currentTime;
    this.rainGain.gain.cancelScheduledValues(now);
    this.rainGain.gain.setTargetAtTime(active ? 0.065 : 0, now, 0.3);
  }

  private createNoiseBuffer(ctx: AudioContext, seconds: number): AudioBuffer {
    const length = Math.floor(ctx.sampleRate * seconds);
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    const rng = mulberry32(5127);
    for (let i = 0; i < length; i++) {
      data[i] = rng() * 2 - 1;
    }
    return buffer;
  }

  private makeDistortionCurve(amount: number): Float32Array<ArrayBuffer> {
    const n = 1024;
    const curve = new Float32Array(new ArrayBuffer(n * 4));
    for (let i = 0; i < n; i++) {
      const x = (i / (n - 1)) * 2 - 1;
      curve[i] = Math.tanh(x * amount);
    }
    return curve;
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    this.master.gain.cancelScheduledValues(now);
    this.master.gain.setTargetAtTime(muted ? 0 : 0.82, now, 0.04);
  }

  /** Aggiornamento continuo (motore, vento, filtro slow-motion). */
  update(dt: number, state: AudioDriveState): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const now = ctx.currentTime;
    const on = state.active;
    const rpmNorm = clamp01((state.rpm - 800) / 7000);
    const fireFreq = Math.max(24, (state.rpm / 60) * 2.2);
    const load = on ? state.throttle : 0;

    const set = (param: AudioParam, value: number, tc = 0.04) => {
      param.setTargetAtTime(value, now, tc);
    };

    set(this.oscMain.frequency, fireFreq, 0.035);
    set(this.oscHarmonic.frequency, fireFreq * 2.01, 0.035);
    set(this.oscSub.frequency, fireFreq * 0.5, 0.04);
    set(this.oscOctave.frequency, fireFreq * 3.0, 0.035);

    const engineLevel = on ? 0.06 + load * 0.07 + rpmNorm * 0.035 : 0;
    set(this.engineGain.gain, engineLevel, 0.07);
    set(this.engineFilter.frequency, on ? 320 + rpmNorm * 1750 + load * 650 : 200, 0.06);
    set(this.mainGain.gain, 0.3 - load * 0.03, 0.08);
    set(this.harmonicGain.gain, 0.1 + load * 0.09, 0.08);
    set(this.subGain.gain, 0.14 + load * 0.05, 0.08);
    set(this.octaveGain.gain, 0.05 + rpmNorm * 0.06, 0.08);

    const speedFactor = clamp01(state.speedNorm);
    set(this.windGain.gain, on ? speedFactor * speedFactor * 0.085 : 0, 0.12);
    const slipTarget = on ? clamp01(state.slip) * 0.105 : 0;
    set(this.tireGain.gain, slipTarget, 0.05);

    // Slow-motion: il mondo si "ovatta", il motore cala di tono.
    const sm = clamp01(state.slowMo);
    set(this.toneFilter.frequency, lerp(19000, 1150, sm), 0.05);
    if (on) {
      set(this.oscMain.frequency, fireFreq * lerp(1, 0.82, sm), 0.07);
    }

    if (sm > 0.4 && !this.slowMoActive) {
      this.slowMoActive = true;
      this.playSlowMoIn();
    } else if (sm < 0.08 && this.slowMoActive) {
      this.slowMoActive = false;
      this.playSlowMoOut();
    }
    void dt;
  }

  private noiseBurst(opts: {
    duration: number;
    gain: number;
    type: BiquadFilterType;
    frequency: number;
    endFrequency?: number;
    q?: number;
    attack?: number;
    delay?: number;
    playbackRate?: number;
    destination?: AudioNode;
  }): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const start = ctx.currentTime + (opts.delay ?? 0);
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    src.playbackRate.value = opts.playbackRate ?? 1;
    const filter = ctx.createBiquadFilter();
    filter.type = opts.type;
    filter.frequency.setValueAtTime(opts.frequency, start);
    if (opts.endFrequency) {
      filter.frequency.exponentialRampToValueAtTime(Math.max(20, opts.endFrequency), start + opts.duration);
    }
    filter.Q.value = opts.q ?? 0.8;
    const gain = ctx.createGain();
    const attack = opts.attack ?? 0.005;
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.exponentialRampToValueAtTime(Math.max(0.0002, opts.gain), start + attack);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + opts.duration);
    src.connect(filter);
    filter.connect(gain);
    gain.connect(opts.destination ?? this.sfxBus);
    src.start(start);
    src.stop(start + opts.duration + 0.05);
  }

  private tone(opts: {
    type: OscillatorType;
    freq: number;
    endFreq?: number;
    duration: number;
    gain: number;
    attack?: number;
    delay?: number;
    destination?: AudioNode;
  }): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const start = ctx.currentTime + (opts.delay ?? 0);
    const osc = ctx.createOscillator();
    osc.type = opts.type;
    osc.frequency.setValueAtTime(opts.freq, start);
    if (opts.endFreq) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(10, opts.endFreq), start + opts.duration);
    }
    const gain = ctx.createGain();
    const attack = opts.attack ?? 0.004;
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.exponentialRampToValueAtTime(Math.max(0.0002, opts.gain), start + attack);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + opts.duration);
    osc.connect(gain);
    gain.connect(opts.destination ?? this.sfxBus);
    osc.start(start);
    osc.stop(start + opts.duration + 0.04);
  }

  /** Impatto metallico/carrozzeria. strength 0..1. */
  impact(strength: number, glass = false): void {
    if (!this.ctx) return;
    const s = clamp01(strength);
    const g = 0.16 + s * 0.42;
    // Colpo secco
    this.noiseBurst({ duration: 0.24 + s * 0.24, gain: g, type: "lowpass", frequency: 1600 + s * 1300, endFrequency: 180, q: 0.6, attack: 0.004 });
    // Corpo grave
    this.tone({ type: "sine", freq: 88 - s * 18, endFreq: 34, duration: 0.28 + s * 0.22, gain: 0.26 + s * 0.34, attack: 0.006 });
    // Risonanza metallica
    if (s > 0.2) {
      this.noiseBurst({ duration: 0.16, gain: g * 0.5, type: "bandpass", frequency: 2100 + this.rng() * 1500, q: 5, attack: 0.002, delay: 0.012 });
      this.tone({ type: "triangle", freq: 190 + this.rng() * 80, endFreq: 92, duration: 0.22, gain: g * 0.18, attack: 0.003, delay: 0.01 });
    }
    if (glass) this.glass(s);
  }

  /** Vetri infranti: pioggia di tintinnii e frizione. */
  glass(strength = 0.7): void {
    if (!this.ctx) return;
    const s = clamp01(strength);
    this.noiseBurst({ duration: 0.46, gain: 0.1 + s * 0.14, type: "highpass", frequency: 3200, q: 0.7, attack: 0.003 });
    this.noiseBurst({ duration: 0.3, gain: 0.11, type: "bandpass", frequency: 5200, q: 1.2, attack: 0.002, delay: 0.03 });
    const count = 5 + Math.floor(s * 4);
    for (let i = 0; i < count; i++) {
      const f = 2300 + this.rng() * 4200;
      this.tone({
        type: "sine",
        freq: f,
        endFreq: f * (0.88 + this.rng() * 0.08),
        duration: 0.08 + this.rng() * 0.26,
        gain: 0.025 + this.rng() * 0.045,
        attack: 0.002,
        delay: 0.015 + this.rng() * 0.34,
      });
    }
  }

  /** Tonfo sordo di un detrito che rimbalza. */
  debrisHit(strength = 0.4): void {
    this.noiseBurst({ duration: 0.12, gain: 0.08 + strength * 0.12, type: "bandpass", frequency: 420 + this.rng() * 400, q: 1.6, attack: 0.002 });
    this.tone({ type: "triangle", freq: 150 + this.rng() * 80, endFreq: 70, duration: 0.11, gain: 0.06 + strength * 0.08, attack: 0.003 });
  }

  scrape(intensity: number): void {
    if (!this.ctx) return;
    this.noiseBurst({ duration: 0.16, gain: 0.05 + clamp01(intensity) * 0.12, type: "bandpass", frequency: 2600 + this.rng() * 900, q: 3.2, attack: 0.01 });
  }

  uiClick(): void {
    if (!this.ctx) return;
    this.tone({ type: "triangle", freq: 660, endFreq: 880, duration: 0.07, gain: 0.06, attack: 0.003 });
  }

  /** Segnale del countdown di partenza: tre bip brevi e uno più lungo per il via. */
  countdownBeep(final = false): void {
    if (!this.ctx) return;
    if (final) {
      this.tone({ type: "triangle", freq: 990, duration: 0.38, gain: 0.16, attack: 0.006 });
      this.tone({ type: "square", freq: 660, duration: 0.3, gain: 0.055, attack: 0.006 });
    } else {
      this.tone({ type: "triangle", freq: 660, duration: 0.16, gain: 0.14, attack: 0.004 });
      this.tone({ type: "square", freq: 330, duration: 0.1, gain: 0.045, attack: 0.004 });
    }
  }

  private playSlowMoIn(): void {
    this.noiseBurst({ duration: 0.55, gain: 0.15, type: "bandpass", frequency: 3800, endFrequency: 280, q: 1.1, attack: 0.05, destination: this.master });
    this.tone({ type: "sine", freq: 128, endFreq: 38, duration: 0.62, gain: 0.25, attack: 0.04, destination: this.master });
  }

  private playSlowMoOut(): void {
    this.noiseBurst({ duration: 0.36, gain: 0.085, type: "highpass", frequency: 300, endFrequency: 1900, q: 0.6, attack: 0.06, destination: this.master });
  }

  suspend(): void {
    void this.ctx?.suspend();
  }

  resume(): void {
    void this.ctx?.resume();
  }
}
