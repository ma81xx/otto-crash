import * as THREE from "three";
import { clamp01, mulberry32, smoothstep } from "./math";

function createCanvas(width: number, height: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas 2D non disponibile");
  return [canvas, ctx];
}

function toTexture(canvas: HTMLCanvasElement, srgb = true): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  if (srgb) tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 8;
  tex.needsUpdate = true;
  return tex;
}

export function createAsphaltTexture(): THREE.CanvasTexture {
  const size = 256;
  const [canvas, ctx] = createCanvas(size, size);
  const rng = mulberry32(4171);
  const img = ctx.createImageData(size, size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = (y * size + x) * 4;
      const grain = (rng() - 0.5) * 26;
      const blotch = Math.sin(x * 0.045 + Math.sin(y * 0.03) * 2.2) * 5 + Math.cos(y * 0.06) * 3;
      const v = 65 + grain + blotch;
      img.data[i] = v + 2;
      img.data[i + 1] = v + 3;
      img.data[i + 2] = v + 7;
      img.data[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  // Graniglia più chiara e micro-crepe
  for (let i = 0; i < 520; i++) {
    const x = rng() * size;
    const y = rng() * size;
    const bright = rng() > 0.45;
    ctx.fillStyle = bright ? `rgba(190,195,205,${0.05 + rng() * 0.12})` : `rgba(10,11,15,${0.1 + rng() * 0.14})`;
    const r = 0.5 + rng() * 1.3;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.strokeStyle = "rgba(18,19,24,0.28)";
  ctx.lineWidth = 1;
  for (let c = 0; c < 4; c++) {
    let x = rng() * size;
    let y = rng() * size;
    ctx.beginPath();
    ctx.moveTo(x, y);
    for (let s = 0; s < 7; s++) {
      x += (rng() - 0.5) * 24;
      y += 6 + rng() * 16;
      ctx.lineTo(x, y);
    }
    ctx.stroke();
  }
  return toTexture(canvas);
}

export function createGrassTexture(): THREE.CanvasTexture {
  const size = 256;
  const [canvas, ctx] = createCanvas(size, size);
  const rng = mulberry32(9182);
  const img = ctx.createImageData(size, size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = (y * size + x) * 4;
      const large = Math.sin(x * 0.035 + Math.cos(y * 0.028) * 2) * 9 + Math.cos((x + y) * 0.025) * 6;
      const grain = (rng() - 0.5) * 18;
      img.data[i] = 55 + large * 0.7 + grain;
      img.data[i + 1] = 86 + large + grain;
      img.data[i + 2] = 44 + large * 0.45 + grain * 0.6;
      img.data[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  for (let i = 0; i < 900; i++) {
    const x = rng() * size;
    const y = rng() * size;
    const light = rng() > 0.5;
    ctx.strokeStyle = light ? `rgba(140,170,85,${0.12 + rng() * 0.2})` : `rgba(20,42,22,${0.18 + rng() * 0.2})`;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + (rng() - 0.5) * 3, y - 2 - rng() * 3);
    ctx.stroke();
  }
  return toTexture(canvas);
}

export function createGravelTexture(): THREE.CanvasTexture {
  const size = 128;
  const [canvas, ctx] = createCanvas(size, size);
  const rng = mulberry32(7714);
  ctx.fillStyle = "#9a8a72";
  ctx.fillRect(0, 0, size, size);
  for (let i = 0; i < 1600; i++) {
    const g = 105 + Math.floor(rng() * 95);
    ctx.fillStyle = `rgba(${g + 12},${g + 2},${g - 14},${0.35 + rng() * 0.45})`;
    const s = 0.7 + rng() * 1.8;
    ctx.fillRect(rng() * size, rng() * size, s, s);
  }
  return toTexture(canvas);
}

/** Terra battuta del rally: grana calda, ciottoli e leggere tracce longitudinali. */
export function createDirtTexture(): THREE.CanvasTexture {
  const size = 256;
  const [canvas, ctx] = createCanvas(size, size);
  const rng = mulberry32(6248);
  const img = ctx.createImageData(size, size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = (y * size + x) * 4;
      const large = Math.sin(y * 0.032 + Math.sin(x * 0.041) * 1.8) * 11 + Math.cos(x * 0.055 + y * 0.014) * 7;
      const grain = (rng() - 0.5) * 24;
      img.data[i] = 132 + large * 0.85 + grain;
      img.data[i + 1] = 99 + large * 0.68 + grain * 0.8;
      img.data[i + 2] = 65 + large * 0.42 + grain * 0.55;
      img.data[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  // Solchi appena accennati lungo il senso di marcia (asse v della texture).
  for (let i = 0; i < 220; i++) {
    const x = rng() * size;
    const y = rng() * size;
    const len = 14 + rng() * 42;
    const light = rng() > 0.5;
    ctx.strokeStyle = light ? `rgba(206,175,132,${0.1 + rng() * 0.16})` : `rgba(62,43,26,${0.12 + rng() * 0.18})`;
    ctx.lineWidth = 0.8 + rng() * 1.6;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.quadraticCurveTo(x + (rng() - 0.5) * 5, y + len * 0.5, x + (rng() - 0.5) * 4, y + len);
    ctx.stroke();
  }
  // Ciottoli e grumi chiari sparsi.
  for (let i = 0; i < 640; i++) {
    const x = rng() * size;
    const y = rng() * size;
    const r = 0.6 + rng() * 1.8;
    const g = 150 + Math.floor(rng() * 70);
    ctx.fillStyle = `rgba(${g + 18},${g},${g - 28},${0.28 + rng() * 0.38})`;
    ctx.beginPath();
    ctx.ellipse(x, y, r, r * (0.6 + rng() * 0.5), rng() * Math.PI, 0, Math.PI * 2);
    ctx.fill();
  }
  return toTexture(canvas);
}

export function createCheckerTexture(): THREE.CanvasTexture {
  const [canvas, ctx] = createCanvas(512, 128);
  const cols = 16;
  const rows = 4;
  const cw = canvas.width / cols;
  const ch = canvas.height / rows;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      ctx.fillStyle = (r + c) % 2 === 0 ? "#f2eee6" : "#12141a";
      ctx.fillRect(c * cw, r * ch, cw, ch);
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

export function createBannerTexture(): THREE.CanvasTexture {
  const [canvas, ctx] = createCanvas(1024, 128);
  ctx.fillStyle = "#0d1018";
  ctx.fillRect(0, 0, 1024, 128);

  // Strisce diagonali laterali
  ctx.save();
  ctx.fillStyle = "#ff5b1f";
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.lineTo(172, 0);
  ctx.lineTo(104, 128);
  ctx.lineTo(0, 128);
  ctx.closePath();
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(1024, 0);
  ctx.lineTo(852, 0);
  ctx.lineTo(920, 128);
  ctx.lineTo(1024, 128);
  ctx.closePath();
  ctx.fill();
  ctx.restore();

  // Scacchiera
  const sq = 16;
  for (let r = 0; r < 2; r++) {
    for (let c = 0; c < 5; c++) {
      ctx.fillStyle = (r + c) % 2 === 0 ? "#f2eee6" : "#171a22";
      ctx.fillRect(164 + c * sq, 16 + r * sq, sq, sq);
      ctx.fillRect(1024 - 164 - (c + 1) * sq, 80 + r * sq, sq, sq);
    }
  }

  ctx.fillStyle = "#f6f0e4";
  ctx.font = "italic 900 92px 'Barlow Condensed', 'Arial Narrow', Arial, sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText("OTTO", 512, 58);

  ctx.fillStyle = "#ffc15a";
  ctx.font = "700 17px 'Inter', Arial, sans-serif";
  ctx.letterSpacing = "8px";
  ctx.fillText("CRASH CIRCUIT · ∞", 514, 108);
  ctx.letterSpacing = "0px";

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

export function createNumberTexture(number: number): THREE.CanvasTexture {
  const [canvas, ctx] = createCanvas(128, 128);
  ctx.fillStyle = "#f2eee6";
  ctx.beginPath();
  ctx.arc(64, 64, 58, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "#0b0d14";
  ctx.font = "italic 800 78px 'Barlow Condensed', 'Arial Narrow', Arial, sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(String(number), 64, 68);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/** Alone di luce calda proiettato a terra da lampioni e torri faro (additivo). */
export function createLightPoolTexture(): THREE.CanvasTexture {
  const size = 128;
  const [canvas, ctx] = createCanvas(size, size);
  const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  // Il gradiente si annulla a metà raggio: su una mesh mappata 0..1 il bordo
  // della texture è nero, quindi la pozza di luce non viene mai tagliata di netto.
  g.addColorStop(0, "rgba(255,255,255,1)");
  g.addColorStop(0.16, "rgba(255,244,224,0.74)");
  g.addColorStop(0.32, "rgba(255,226,185,0.26)");
  g.addColorStop(0.47, "rgba(255,214,160,0.03)");
  g.addColorStop(0.5, "rgba(255,206,150,0)");
  g.addColorStop(1, "rgba(255,206,150,0)");
  ctx.fillStyle = "#000";
  ctx.fillRect(0, 0, size, size);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.anisotropy = 2;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Proiezione a terra di un faro anteriore: parte stretto e intenso vicino
 * all'auto, si allarga a ventaglio e sfuma dolcemente in lontananza.
 * uv.y = 0 è il bordo vicino (paraurti), uv.y = 1 il fondo del fascio.
 */
export function createHeadlightProjectionTexture(): THREE.CanvasTexture {
  const width = 128;
  const height = 256;
  const [canvas, ctx] = createCanvas(width, height);
  const img = ctx.createImageData(width, height);
  for (let y = 0; y < height; y++) {
    // Con flipY attivo la riga in alto (y = 0) corrisponde a v = 1 (lontano).
    const t = 1 - y / (height - 1);
    const nearFade = smoothstep(0, 0.035, t);
    const along = nearFade * Math.pow(1 - t, 1.5) * (0.82 + 0.18 * Math.exp(-t * 14));
    const beamHalf = 0.44 + 0.52 * t;
    for (let x = 0; x < width; x++) {
      const u = x / (width - 1);
      const nx = Math.abs(u * 2 - 1);
      const q = clamp01(1 - nx / beamHalf);
      const smooth = q * q * (3 - 2 * q);
      const lateral = smooth * (0.72 + 0.28 * smooth);
      const a = clamp01(along * lateral);
      const i = (y * width + x) * 4;
      img.data[i] = 255;
      img.data[i + 1] = 239;
      img.data[i + 2] = 210;
      img.data[i + 3] = Math.round(a * 255);
    }
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.anisotropy = 2;
  tex.needsUpdate = true;
  return tex;
}

export function createSparkleTexture(): THREE.CanvasTexture {
  const [canvas, ctx] = createCanvas(64, 64);
  const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0, "rgba(255,255,255,1)");
  g.addColorStop(0.25, "rgba(255,240,210,0.85)");
  g.addColorStop(1, "rgba(255,200,140,0)");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 64);
  return toTexture(canvas, false);
}

/**
 * Ombra di contatto morbida per la qualità Prestazioni, dove le ombre dinamiche
 * sono spente: un rettangolo nero con angoli sfumati, centrato sotto l'auto.
 */
export function createContactShadowTexture(): THREE.CanvasTexture {
  const size = 128;
  const [canvas, ctx] = createCanvas(size, size);
  const img = ctx.createImageData(size, size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const nx = ((x + 0.5) / size) * 2 - 1;
      const ny = ((y + 0.5) / size) * 2 - 1;
      // Superellisse: forma rettangolare dagli angoli arrotondati, più naturale di un ovale.
      const d = Math.pow(Math.pow(Math.abs(nx), 4) + Math.pow(Math.abs(ny), 4), 0.25);
      const alpha = Math.pow(smoothstep(1, 0.28, d), 1.25);
      const i = (y * size + x) * 4;
      img.data[i] = 0;
      img.data[i + 1] = 0;
      img.data[i + 2] = 0;
      img.data[i + 3] = Math.round(alpha * 216);
    }
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.anisotropy = 1;
  tex.needsUpdate = true;
  return tex;
}
