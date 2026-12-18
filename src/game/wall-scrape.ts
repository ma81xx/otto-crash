import { clamp } from "./math";

export const WALL_SCRAPE = {
  /** Oltre questo angolo l'urto resta un impatto normale, non uno strisciamento. */
  MAX_ANGLE_RAD: (15 * Math.PI) / 180,
  MIN_TANGENT_SPEED: 5,
  /** Piccola componente uscente tollerata: il contatto resta attivo finché si striscia. */
  OUTWARD_TOLERANCE: 0.4,
  /** Rallentamento dello strisciamento: base + quota proporzionale alla velocità. */
  BASE_DECEL: 4.2,
  SPEED_DECEL: 0.11,
  MAX_ANGULAR_SPEED: 1.2,
  /** Quanta parte della rotazione post-urto viene mantenuta nello strisciamento. */
  ANGULAR_BLEND: 0.25,
} as const;

export interface WallScrapeResult {
  scrape: boolean;
  vx: number;
  vz: number;
  /** Angolo tra velocità e piano del muretto (rad). */
  angle: number;
  tangentSpeed: number;
  targetSpeed: number;
}

/**
 * Urto radente contro un muretto: se l'angolo è basso, la velocità viene
 * riportata lungo il muro e rallentata gradualmente invece di essere inchiodata
 * dalle forze normali/attrito dello spigolo. `nx, nz` è la normale del muretto
 * rivolta verso la pista.
 */
export function evaluateWallScrape(
  vx: number,
  vz: number,
  nx: number,
  nz: number,
  dt: number,
): WallScrapeResult {
  const len = Math.hypot(nx, nz);
  const ux = len > 1e-6 ? nx / len : 0;
  const uz = len > 1e-6 ? nz / len : 0;
  const vn = vx * ux + vz * uz;
  const tvx = vx - ux * vn;
  const tvz = vz - uz * vn;
  const tangentSpeed = Math.hypot(tvx, tvz);
  const angle = tangentSpeed > 1e-4 ? Math.atan2(Math.max(0, -vn), tangentSpeed) : Math.PI / 2;
  if (
    len <= 1e-6 ||
    vn > WALL_SCRAPE.OUTWARD_TOLERANCE ||
    tangentSpeed < WALL_SCRAPE.MIN_TANGENT_SPEED ||
    angle > WALL_SCRAPE.MAX_ANGLE_RAD
  ) {
    return { scrape: false, vx, vz, angle, tangentSpeed, targetSpeed: tangentSpeed };
  }
  const decel = WALL_SCRAPE.BASE_DECEL + WALL_SCRAPE.SPEED_DECEL * tangentSpeed;
  const targetSpeed = Math.max(0, tangentSpeed - decel * Math.max(0, dt));
  const k = targetSpeed / tangentSpeed;
  return {
    scrape: true,
    vx: tvx * k,
    vz: tvz * k,
    angle,
    tangentSpeed,
    targetSpeed,
  };
}

/** Conserva solo una parte della rotazione aggiunta dall'urto e limita quella residua. */
export function dampScrapeAngular(
  pre: { x: number; y: number; z: number },
  post: { x: number; y: number; z: number },
): { x: number; y: number; z: number } {
  const max = WALL_SCRAPE.MAX_ANGULAR_SPEED;
  const blend = WALL_SCRAPE.ANGULAR_BLEND;
  return {
    x: clamp(pre.x + (post.x - pre.x) * blend, -max, max),
    y: clamp(pre.y + (post.y - pre.y) * blend, -max, max),
    z: clamp(pre.z + (post.z - pre.z) * blend, -max, max),
  };
}
