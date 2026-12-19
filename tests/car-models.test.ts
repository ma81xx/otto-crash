import { describe, expect, it } from "vitest";
import {
  CAR_MODELS,
  CAR_MODEL_IDS,
  CAR_MODEL_LIST,
  cycleCarModel,
  isCarModelId,
  parseCarModel,
} from "../src/game/car-models";

describe("catalogo modelli auto", () => {
  it("contiene la coupé originale e sette modelli aggiuntivi", () => {
    expect(CAR_MODEL_IDS).toEqual([
      "originale",
      "gt3",
      "lambo",
      "ferrari",
      "m3",
      "panda",
      "porsche",
      "gclass",
    ]);
    expect(CAR_MODEL_LIST).toHaveLength(8);
  });

  it("ogni modello ha nome, categoria, descrizione e vernice valida", () => {
    const names = new Set<string>();
    for (const id of CAR_MODEL_IDS) {
      const info = CAR_MODELS[id];
      expect(info.id).toBe(id);
      expect(info.name.length).toBeGreaterThan(2);
      expect(info.category.length).toBeGreaterThan(2);
      expect(info.tagline.length).toBeGreaterThan(12);
      expect(info.paint).toBeGreaterThanOrEqual(0);
      expect(info.paint).toBeLessThanOrEqual(0xffffff);
      names.add(info.name);
    }
    expect(names.size).toBe(CAR_MODEL_IDS.length);
  });

  it("valida e analizza la scelta salvata con fallback sicuro", () => {
    expect(isCarModelId("panda")).toBe(true);
    expect(isCarModelId("suv")).toBe(false);
    expect(isCarModelId(null)).toBe(false);
    expect(parseCarModel("gclass")).toBe("gclass");
    expect(parseCarModel("inesistente")).toBe("originale");
    expect(parseCarModel(null)).toBe("originale");
  });

  it("scorre il catalogo in entrambe le direzioni con wrap-around", () => {
    expect(cycleCarModel("originale", -1)).toBe("gclass");
    expect(cycleCarModel("gclass", 1)).toBe("originale");
    expect(cycleCarModel("gt3", 1)).toBe("lambo");
  });
});
