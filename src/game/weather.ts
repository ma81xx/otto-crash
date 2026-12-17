import { clamp01, lerp } from "./math";

export type WeatherMode = "sun" | "night" | "rain";

export const WEATHER_MODES: readonly WeatherMode[] = ["sun", "night", "rain"];
export const DEFAULT_WEATHER: WeatherMode = "sun";

export const WEATHER_LABELS: Record<WeatherMode, string> = {
  sun: "SOLE",
  night: "NOTTE",
  rain: "PIOGGIA",
};

export function isWeatherMode(value: unknown): value is WeatherMode {
  return value === "sun" || value === "night" || value === "rain";
}

export function parseWeather(value: string | null | undefined): WeatherMode {
  return isWeatherMode(value) ? value : DEFAULT_WEATHER;
}

export interface WeatherSkyLook {
  sunDir: [number, number, number];
  top: number;
  mid: number;
  horizon: number;
  sun: number;
  glowA: [number, number, number];
  glowB: [number, number, number];
  cloudA: [number, number, number];
  cloudB: [number, number, number];
  cloudLo: number;
  cloudHi: number;
  cloudOpacity: number;
  stars: number;
  sunGlow: number;
  sunDisc: number;
}

export interface WeatherLook {
  sky: WeatherSkyLook;
  background: number;
  fog: number;
  fogNear: number;
  fogFar: number;
  environmentIntensity: number;
  hemiSky: number;
  hemiGround: number;
  hemiIntensity: number;
  keyColor: number;
  keyIntensity: number;
  fillColor: number;
  fillIntensity: number;
  /** Intensità dei fari anteriori (0 = spenti, 1 = notte piena). */
  headlights: number;
  streetLamps: boolean;
  wet: boolean;
  rain: boolean;
}

export const WEATHER_LOOKS: Record<WeatherMode, WeatherLook> = {
  // Il tramonto originale: stessi colori e stesse luci di prima.
  sun: {
    sky: {
      sunDir: [-0.58, 0.2, -0.79],
      top: 0x152752,
      mid: 0xa04a70,
      horizon: 0xffb467,
      sun: 0xffd394,
      glowA: [0.98, 0.42, 0.28],
      glowB: [1.0, 0.72, 0.42],
      cloudA: [0.4, 0.22, 0.32],
      cloudB: [1.0, 0.63, 0.4],
      cloudLo: 0.52,
      cloudHi: 0.78,
      cloudOpacity: 0.72,
      stars: 0,
      sunGlow: 1,
      sunDisc: 1,
    },
    background: 0xe99b6e,
    fog: 0xea9c72,
    fogNear: 140,
    fogFar: 650,
    environmentIntensity: 0.72,
    hemiSky: 0xb8cbff,
    hemiGround: 0x4c382e,
    hemiIntensity: 1.05,
    keyColor: 0xffbb7c,
    keyIntensity: 3.1,
    fillColor: 0x93b4ff,
    fillIntensity: 0.62,
    headlights: 0,
    streetLamps: false,
    wet: false,
    rain: false,
  },
  night: {
    sky: {
      sunDir: [0.38, 0.62, 0.68],
      top: 0x030716,
      mid: 0x081226,
      horizon: 0x121f3a,
      sun: 0xd7e6ff,
      glowA: [0.06, 0.11, 0.24],
      glowB: [0.18, 0.28, 0.48],
      cloudA: [0.015, 0.02, 0.045],
      cloudB: [0.09, 0.12, 0.2],
      cloudLo: 0.58,
      cloudHi: 0.86,
      cloudOpacity: 0.55,
      stars: 1,
      sunGlow: 0.32,
      sunDisc: 0.75,
    },
    background: 0x070c1a,
    fog: 0x0c152b,
    fogNear: 80,
    fogFar: 480,
    environmentIntensity: 0.46,
    hemiSky: 0x3b5488,
    hemiGround: 0x0d0f16,
    hemiIntensity: 0.92,
    keyColor: 0xa9c2ff,
    keyIntensity: 1.45,
    fillColor: 0x4a64a8,
    fillIntensity: 0.3,
    headlights: 1,
    streetLamps: true,
    wet: false,
    rain: false,
  },
  rain: {
    sky: {
      sunDir: [-0.58, 0.35, -0.79],
      top: 0x16202b,
      mid: 0x2a3745,
      horizon: 0x5c6a78,
      sun: 0xcfd8e0,
      glowA: [0.3, 0.34, 0.4],
      glowB: [0.46, 0.51, 0.58],
      cloudA: [0.09, 0.11, 0.14],
      cloudB: [0.32, 0.36, 0.41],
      cloudLo: 0.32,
      cloudHi: 0.64,
      cloudOpacity: 0.95,
      stars: 0,
      sunGlow: 0.12,
      sunDisc: 0,
    },
    background: 0x505c68,
    fog: 0x5c6975,
    fogNear: 55,
    fogFar: 360,
    environmentIntensity: 0.45,
    hemiSky: 0x93a5b8,
    hemiGround: 0x262d30,
    hemiIntensity: 0.95,
    keyColor: 0xbcc8d4,
    keyIntensity: 1.15,
    fillColor: 0x7f93a8,
    fillIntensity: 0.32,
    headlights: 0.22,
    streetLamps: false,
    wet: true,
    rain: true,
  },
};

/** Gocce di pioggia disegnate come segmenti: poche in Prestazioni, più fitte in Alta. */
export function weatherRainDrops(high: boolean): number {
  return high ? 900 : 480;
}

/** Limite massimo di particelle di spruzzi sollevate dalle ruote. */
export function weatherSprayLimit(high: boolean): number {
  return high ? 220 : 140;
}

/**
 * Intervallo tra due spruzzi della stessa ruota (secondi). Sotto i 4,5 m/s la
 * ruota non solleva acqua; velocità e slittamento aumentano la frequenza.
 */
export function wheelSprayInterval(speed: number, slip = 0): number | null {
  if (speed < 4.5) return null;
  const speedNorm = clamp01((speed - 4.5) / 30);
  return lerp(0.09, 0.045, speedNorm) / (1 + clamp01(slip) * 0.9);
}

/** Intensità visiva dello spruzzo (dimensione e opacità) in base a velocità e slittamento. */
export function wheelSprayStrength(speed: number, slip = 0): number {
  if (speed < 4.5) return 0;
  const speedNorm = clamp01((speed - 4.5) / 30);
  return clamp01(0.4 + speedNorm * 0.42 + clamp01(slip) * 0.35);
}

/** Intensità emissiva dei fari anteriori: spenti di giorno, accesi con notte e pioggia. */
export function headlightEmissive(level: number): number {
  const l = clamp01(level);
  return l <= 0.01 ? 0.12 : 1.5 + l * 3.3;
}
