import RAPIER from "@dimforge/rapier3d-compat";
import { Game } from "./game/game";
import { registerServiceWorker } from "./pwa";

async function boot(): Promise<void> {
  const loadingSub = document.getElementById("loading-sub");
  try {
    loadingSub && (loadingSub.textContent = "AVVIO DEL MOTORE FISICO…");
    await RAPIER.init();
    loadingSub && (loadingSub.textContent = "MONTAGGIO DELLA CARROZZERIA…");
    if (document.fonts && document.fonts.ready) {
      await Promise.race([document.fonts.ready, new Promise((resolve) => setTimeout(resolve, 900))]);
    }
    const canvas = document.getElementById("game") as HTMLCanvasElement | null;
    if (!canvas) throw new Error("Canvas di gioco non trovato");
    const game = new Game();
    await game.init(canvas);
    // Un frame di grazia per compilare gli shader prima di svelare la scena.
    await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    const loading = document.getElementById("loading");
    loading?.classList.add("is-done");
    const startBtn = document.getElementById("start-btn");
    startBtn?.focus({ preventScroll: true });
  } catch (err) {
    console.error(err);
    const sub = document.getElementById("loading-sub");
    if (sub) {
      sub.textContent = `ERRORE DI AVVIO: ${err instanceof Error ? err.message : String(err)}`;
      sub.style.color = "#ff8b6b";
    }
  }
}

registerServiceWorker();
void boot();
