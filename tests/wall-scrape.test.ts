import { describe, expect, it } from "vitest";
import { WALL_SCRAPE, dampScrapeAngular, evaluateWallScrape } from "../src/game/wall-scrape";

const DT = 1 / 120;
const DEG = Math.PI / 180;

/** Velocità che punta verso il muretto a destra (normale verso la pista = -X). */
function towardRightWall(speed: number, angleDeg: number): { vx: number; vz: number } {
  const a = angleDeg * DEG;
  return { vx: Math.sin(a) * speed, vz: Math.cos(a) * speed };
}

describe("strisciamento contro i muretti", () => {
  it("a basso angolo riporta la velocità lungo il muro senza inchiodare", () => {
    for (const angle of [4, 8, 12]) {
      const v = towardRightWall(30, angle);
      const r = evaluateWallScrape(v.vx, v.vz, -1, 0, DT);
      expect(r.scrape).toBe(true);
      expect(r.angle).toBeLessThanOrEqual(WALL_SCRAPE.MAX_ANGLE_RAD);
      // La componente verso il muro sparisce: resta solo lo scorrimento tangenziale.
      expect(r.vx).toBe(0);
      expect(r.vz).toBeGreaterThan(29.2);
      expect(r.vz).toBeLessThan(30);
      expect(r.targetSpeed).toBeCloseTo(30 * Math.cos(angle * DEG) - (WALL_SCRAPE.BASE_DECEL + WALL_SCRAPE.SPEED_DECEL * 30 * Math.cos(angle * DEG)) * DT, 4);
    }
  });

  it("oltre l'angolo massimo lascia l'urto alla fisica normale", () => {
    const v = towardRightWall(30, 25);
    const r = evaluateWallScrape(v.vx, v.vz, -1, 0, DT);
    expect(r.scrape).toBe(false);
    expect(r.vx).toBe(v.vx);
    expect(r.vz).toBe(v.vz);
  });

  it("non agisce se l'auto è ferma, troppo lenta o si sta già allontanando", () => {
    expect(evaluateWallScrape(0, 0, -1, 0, DT).scrape).toBe(false);
    expect(evaluateWallScrape(0, 4, -1, 0, DT).scrape).toBe(false);
    expect(evaluateWallScrape(-5, 30, -1, 0, DT).scrape).toBe(false);
    // Perfettamente parallela al muro ma ancora a contatto: continua a strisciare e rallentare.
    expect(evaluateWallScrape(0, 30, -1, 0, DT).scrape).toBe(true);
  });

  it("rallenta in modo progressivo: dopo 2 secondi l'auto scorre ancora", () => {
    let v = towardRightWall(30, 8);
    let prev = Math.hypot(v.vx, v.vz);
    for (let i = 0; i < 240; i++) {
      const r = evaluateWallScrape(v.vx, v.vz, -1, 0, DT);
      expect(r.scrape).toBe(true);
      v = { vx: r.vx, vz: r.vz };
      const speed = Math.hypot(v.vx, v.vz);
      expect(speed).toBeLessThanOrEqual(prev + 1e-9);
      // Dopo il primo passo (che assorbe la componente normale) il calo è graduale.
      if (i > 0) expect(prev - speed).toBeLessThan(0.1);
      prev = speed;
    }
    expect(prev).toBeGreaterThan(10);
    expect(prev).toBeLessThan(20);
  });

  it("smorza la rotazione aggiunta dall'urto e la limita", () => {
    const pre = { x: 0, y: 0.2, z: 0 };
    const post = { x: 10, y: 10, z: -10 };
    const out = dampScrapeAngular(pre, post);
    expect(Math.abs(out.x)).toBeLessThanOrEqual(WALL_SCRAPE.MAX_ANGULAR_SPEED);
    expect(Math.abs(out.y)).toBeLessThanOrEqual(WALL_SCRAPE.MAX_ANGULAR_SPEED);
    expect(Math.abs(out.z)).toBeLessThanOrEqual(WALL_SCRAPE.MAX_ANGULAR_SPEED);
    expect(out.y).toBeGreaterThan(pre.y);
    expect(out.y).toBeLessThan(post.y);
  });
});
