import { describe, expect, it } from "vitest";
import {
  AIRacecraft,
  AI_RACECRAFT,
  parseAILevel,
  type RacecraftObservation,
  type RacecraftPlan,
} from "../src/game/ai-racecraft";

const DT = 1 / 60;

function obs(overrides: Partial<RacecraftObservation> = {}): RacecraftObservation {
  return {
    active: true,
    gapMeters: 8,
    rivalLateral: 0,
    playerLateral: 0,
    halfWidth: 7,
    insideSide: 0,
    rivalSpeed: 20,
    playerSpeed: 20,
    playerWrecked: false,
    playerAligned: true,
    ...overrides,
  };
}

const NEUTRAL: RacecraftPlan = {
  boostMultiplier: 1,
  laneOverride: null,
  contact: "none",
  attacking: false,
  pressure: 0,
  frustration: 0,
};

function advance(
  planner: AIRacecraft,
  seconds: number,
  observation: RacecraftObservation,
): RacecraftPlan {
  let plan = NEUTRAL;
  const steps = Math.max(1, Math.round(seconds / DT));
  for (let i = 0; i < steps; i++) plan = planner.update(DT, observation);
  return plan;
}

function failAttempt(planner: AIRacecraft): void {
  advance(planner, 0.7, obs({ gapMeters: 8 }));
  planner.update(DT, obs({ gapMeters: 30 }));
}

describe("livello AI", () => {
  it("accetta solo i livelli noti e ripiega su BASE", () => {
    expect(parseAILevel("high")).toBe("high");
    expect(parseAILevel("medium")).toBe("medium");
    expect(parseAILevel("base")).toBe("base");
    expect(parseAILevel("AGGRESSIVO")).toBe("base");
    expect(parseAILevel(null)).toBe("base");
  });
});

describe("condotta di gara BASE", () => {
  it("resta identica alla guida precedente: nessun boost, attacco o contatto", () => {
    const planner = new AIRacecraft("base");
    let plan = planner.update(DT, obs());
    for (let i = 0; i < 600; i++) {
      plan = planner.update(DT, obs({ gapMeters: 3, playerLateral: 2.25, rivalLateral: 0 }));
    }
    expect(plan.boostMultiplier).toBe(1);
    expect(plan.laneOverride).toBeNull();
    expect(plan.contact).toBe("none");
    expect(planner.snapshot().failedAttempts).toBe(0);
  });
});

describe("boost leggero dietro al giocatore", () => {
  it("si accende solo dietro, resta leggero e poi sfuma", () => {
    const planner = new AIRacecraft("medium");
    expect(planner.update(DT, obs({ gapMeters: -10 })).boostMultiplier).toBe(1);

    const behind = advance(planner, 1, obs({ gapMeters: 10 }));
    expect(behind.boostMultiplier).toBeGreaterThan(1);
    expect(behind.boostMultiplier).toBeLessThanOrEqual(1 + AI_RACECRAFT.BOOST_STRENGTH);

    const passed = advance(planner, 1.5, obs({ gapMeters: -6 }));
    expect(passed.boostMultiplier).toBe(1);
  });

  it("non si attiva se il giocatore è distrutto, contro-mano o fermo", () => {
    const wrecked = new AIRacecraft("medium");
    expect(advance(wrecked, 1, obs({ playerWrecked: true })).boostMultiplier).toBe(1);
    const wrongWay = new AIRacecraft("medium");
    expect(advance(wrongWay, 1, obs({ playerAligned: false })).boostMultiplier).toBe(1);
    const slow = new AIRacecraft("medium");
    expect(advance(slow, 1, obs({ rivalSpeed: 3 })).boostMultiplier).toBe(1);
  });

  it("ha un tetto temporale e una ricarica, senza diventare un motore permanente", () => {
    const planner = new AIRacecraft("medium");
    let peak = 1;
    for (let t = 0; t < 4; t += DT) {
      peak = Math.max(peak, planner.update(DT, obs({ gapMeters: 10 })).boostMultiplier);
    }
    expect(peak).toBeCloseTo(1 + AI_RACECRAFT.BOOST_STRENGTH, 5);
    expect(planner.snapshot().boostMultiplier).toBe(1);

    const again = advance(planner, 4, obs({ gapMeters: 10 }));
    expect(again.boostMultiplier).toBeGreaterThan(1);
    expect(again.boostMultiplier).toBeLessThanOrEqual(1 + AI_RACECRAFT.BOOST_STRENGTH);
  });

  it("MEDIO e AGGRESSIVO hanno lo stesso boost: il livello massimo non corre di più", () => {
    const medium = new AIRacecraft("medium");
    const high = new AIRacecraft("high");
    for (let i = 0; i < 90; i++) {
      const a = obs({ gapMeters: 10 });
      expect(medium.update(DT, a).boostMultiplier).toBeCloseTo(high.update(DT, a).boostMultiplier, 8);
    }
  });
});

describe("tentativi di sorpasso e frustrazione", () => {
  it("un tentativo fallito aumenta la tensione, uno riuscito la azzera", () => {
    const planner = new AIRacecraft("medium");
    const attack = advance(planner, 0.7, obs({ gapMeters: 8 }));
    expect(attack.attacking).toBe(true);
    expect(attack.laneOverride).not.toBeNull();

    planner.update(DT, obs({ gapMeters: 30 }));
    expect(planner.snapshot().attemptActive).toBe(false);
    expect(planner.snapshot().failedAttempts).toBe(1);
    expect(planner.snapshot().frustration).toBeGreaterThan(AI_RACECRAFT.FAILURE_HEAT - 0.01);

    advance(planner, 2, obs({ gapMeters: 8 }));
    expect(planner.snapshot().attemptActive).toBe(true);
    advance(planner, AI_RACECRAFT.PASS_HOLD_S + 0.1, obs({ gapMeters: -4 }));
    expect(planner.snapshot().failedAttempts).toBe(0);
    expect(planner.snapshot().frustration).toBe(0);
  });

  it("non conta come fallito un avvicinamento ancora fuori dalla finestra d'attacco", () => {
    for (const level of ["medium", "high"] as const) {
      const planner = new AIRacecraft(level);
      advance(planner, 1, obs({ gapMeters: 24 }));
      expect(planner.snapshot().attemptActive).toBe(false);
      expect(planner.snapshot().failedAttempts).toBe(0);
      expect(planner.snapshot().frustration).toBe(0);
    }
  });

  it("la tensione si accumula su più fallimenti e decade lontano dal giocatore", () => {
    const planner = new AIRacecraft("high");
    failAttempt(planner);
    advance(planner, 1.2, obs({ gapMeters: 8 }));
    planner.update(DT, obs({ gapMeters: 30 }));
    const stacked = planner.snapshot();
    expect(stacked.failedAttempts).toBe(2);
    expect(stacked.frustration).toBeGreaterThan(0.7);

    advance(planner, 5, obs({ gapMeters: 40 }));
    expect(planner.snapshot().frustration).toBeLessThan(stacked.frustration);
  });
});

describe("cattiveria e contatti", () => {
  it("dopo i tentativi falliti AGGRESSIVO cerca lo sportello, MEDIO no", () => {
    assertContact("high", "side");
    assertContact("medium", "none");
  });

  it("AGGRESSIVO può toccare anche il quarto posteriore da dietro", () => {
    const planner = new AIRacecraft("high");
    failAttempt(planner);
    advance(planner, 1.2, obs({ gapMeters: 8 }));
    planner.update(DT, obs({ gapMeters: 30 }));
    advance(planner, 0.8, obs({ gapMeters: 8, rivalLateral: 0, playerLateral: 1.45 }));
    const plan = planner.update(
      DT,
      obs({ gapMeters: 6, rivalLateral: 0, playerLateral: 1.45, rivalSpeed: 20, playerSpeed: 19 }),
    );
    expect(plan.contact).toBe("rear");
  });

  it("il contatto ha cooldown e si annulla se il delta di velocità è pericoloso", () => {
    const planner = new AIRacecraft("high");
    failAttempt(planner);
    advance(planner, 0.8, obs({ gapMeters: 8 }));
    planner.update(DT, obs({ gapMeters: 30 }));

    advance(planner, 1, obs({ gapMeters: 8, rivalLateral: 0, playerLateral: 2.25 }));
    const alongside = obs({
      gapMeters: 2,
      rivalLateral: 0,
      playerLateral: 2.25,
      rivalSpeed: 20,
      playerSpeed: 20,
    });
    let plan = planner.update(DT, alongside);
    expect(plan.contact).toBe("side");
    expect(plan.laneOverride).toBeCloseTo(2.25 - AI_RACECRAFT.CONTACT_OFFSET_M, 5);

    // A 10 m/s di chiusura sarebbe un tamponamento in piena: si annulla.
    plan = planner.update(DT, { ...alongside, rivalSpeed: 30 });
    expect(plan.contact).toBe("none");

    // Durante il cooldown non insiste, poi può riprovare.
    advance(planner, 1, alongside);
    plan = planner.update(DT, alongside);
    expect(plan.contact).toBe("none");
    plan = advance(planner, 2, alongside);
    expect(plan.contact).toBe("side");
  });

  it("non aggredisce un giocatore distrutto", () => {
    const planner = new AIRacecraft("high");
    failAttempt(planner);
    advance(planner, 0.8, obs({ gapMeters: 8 }));
    planner.update(DT, obs({ gapMeters: 30 }));
    advance(planner, 1, obs({ gapMeters: 8, playerWrecked: true }));
    const plan = planner.update(
      DT,
      obs({ gapMeters: 2, playerWrecked: true, rivalLateral: 0, playerLateral: 2.25 }),
    );
    expect(plan.contact).toBe("none");
  });
});

function assertContact(level: "medium" | "high", expected: "none" | "side"): void {
  const planner = new AIRacecraft(level);
  for (let i = 0; i < 2; i++) {
    advance(planner, 0.7, obs({ gapMeters: 8, playerLateral: 2.25 }));
    planner.update(DT, obs({ gapMeters: 30 }));
    advance(planner, 1.2, obs({ gapMeters: 8, playerLateral: 2.25 }));
  }
  advance(planner, 0.5, obs({ gapMeters: 8, playerLateral: 2.25 }));
  const plan = planner.update(
    DT,
    obs({ gapMeters: 2, rivalLateral: 0, playerLateral: 2.25, rivalSpeed: 20, playerSpeed: 20 }),
  );
  expect(plan.contact).toBe(expected);
}
