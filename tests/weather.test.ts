import { describe, expect, it } from "vitest";
import {
  DEFAULT_WEATHER,
  WEATHER_LABELS,
  WEATHER_LOOKS,
  WEATHER_MODES,
  headlightEmissive,
  isWeatherMode,
  parseWeather,
  weatherRainDrops,
  weatherSprayLimit,
  wheelSprayInterval,
  wheelSprayStrength,
} from "../src/game/weather";

describe("meteo: selezione e configurazione", () => {
  it("accetta solo sole, notte e pioggia e ripiega sul sole", () => {
    expect(DEFAULT_WEATHER).toBe("sun");
    expect(WEATHER_MODES).toEqual(["sun", "night", "rain"]);
    expect(parseWeather("night")).toBe("night");
    expect(parseWeather("rain")).toBe("rain");
    expect(parseWeather("sun")).toBe("sun");
    expect(parseWeather(null)).toBe("sun");
    expect(parseWeather("neve")).toBe("sun");
    expect(isWeatherMode("pioggia")).toBe(false);
    expect(isWeatherMode("rain")).toBe(true);
    expect(WEATHER_LABELS.night).toBe("NOTTE");
  });

  it("il sole resta asciutto e senza fari, la notte accende fari e lampioni", () => {
    const sun = WEATHER_LOOKS.sun;
    const night = WEATHER_LOOKS.night;
    const rain = WEATHER_LOOKS.rain;

    expect(sun.rain).toBe(false);
    expect(sun.wet).toBe(false);
    expect(sun.streetLamps).toBe(false);
    expect(sun.headlights).toBe(0);
    expect(sun.background).toBe(0xe99b6e);
    expect(sun.fog).toBe(0xea9c72);

    expect(night.streetLamps).toBe(true);
    expect(night.headlights).toBe(1);
    expect(night.rain).toBe(false);
    expect(night.wet).toBe(false);
    expect(night.sky.stars).toBeGreaterThan(0.5);

    expect(rain.rain).toBe(true);
    expect(rain.wet).toBe(true);
    expect(rain.streetLamps).toBe(false);
    expect(rain.headlights).toBeGreaterThan(0);
    expect(rain.headlights).toBeLessThan(night.headlights);
    expect(rain.fogFar).toBeLessThan(night.fogFar);
  });

  it("i fari sono spenti di giorno e si accendono con notte e pioggia", () => {
    expect(headlightEmissive(0)).toBeLessThanOrEqual(0.15);
    expect(headlightEmissive(WEATHER_LOOKS.rain.headlights)).toBeGreaterThan(1.5);
    expect(headlightEmissive(WEATHER_LOOKS.night.headlights)).toBeGreaterThan(
      headlightEmissive(WEATHER_LOOKS.rain.headlights),
    );
  });
});

describe("meteo: budget per mantenere le prestazioni", () => {
  it("pioggia e spruzzi restano limitati e crescono solo in qualità Alta", () => {
    expect(weatherRainDrops(false)).toBeLessThanOrEqual(480);
    expect(weatherSprayLimit(false)).toBeLessThanOrEqual(140);
    expect(weatherRainDrops(true)).toBeGreaterThan(weatherRainDrops(false));
    expect(weatherSprayLimit(true)).toBeGreaterThan(weatherSprayLimit(false));
  });

  it("gli spruzzi partono sopra i 4,5 m/s e aumentano con velocità e slittamento", () => {
    expect(wheelSprayInterval(4.4, 1)).toBeNull();
    expect(wheelSprayStrength(4.4, 1)).toBe(0);

    const slow = wheelSprayInterval(8, 0)!;
    const fast = wheelSprayInterval(30, 0)!;
    const sliding = wheelSprayInterval(30, 0.8)!;
    expect(slow).toBeGreaterThan(fast);
    expect(sliding).toBeLessThan(fast);
    expect(fast).toBeGreaterThan(0.02);

    expect(wheelSprayStrength(8, 0)).toBeGreaterThan(0.4);
    expect(wheelSprayStrength(30, 0)).toBeGreaterThan(wheelSprayStrength(8, 0));
    expect(wheelSprayStrength(30, 0.8)).toBeGreaterThan(wheelSprayStrength(30, 0));
    expect(wheelSprayStrength(99, 5)).toBeLessThanOrEqual(1);
  });
});
