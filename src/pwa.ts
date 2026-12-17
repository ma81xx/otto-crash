import { isStandaloneDisplay } from "./game/fullscreen";

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed"; platform: string }>;
}

type InstallAvailabilityListener = (available: boolean) => void;

let deferredPrompt: BeforeInstallPromptEvent | null = null;
let promptInFlight = false;
const listeners = new Set<InstallAvailabilityListener>();

function notifyInstallAvailability(): void {
  const available = deferredPrompt !== null && !promptInFlight;
  for (const listener of listeners) listener(available);
}

if (typeof window !== "undefined") {
  // Registrato subito, prima dei tempi di avvio del gioco, per non perdere l'evento.
  window.addEventListener("beforeinstallprompt", (event) => {
    if (isStandaloneDisplay()) return;
    event.preventDefault();
    deferredPrompt = event as BeforeInstallPromptEvent;
    notifyInstallAvailability();
  });

  window.addEventListener("appinstalled", () => {
    deferredPrompt = null;
    promptInFlight = false;
    notifyInstallAvailability();
  });
}

export function canInstall(): boolean {
  return deferredPrompt !== null && !promptInFlight;
}

export function onInstallAvailabilityChange(listener: InstallAvailabilityListener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Mostra il prompt nativo di installazione; l'evento può essere usato una sola volta. */
export async function promptInstall(): Promise<"accepted" | "dismissed" | "unavailable"> {
  const event = deferredPrompt;
  if (!event || promptInFlight) return "unavailable";
  promptInFlight = true;
  notifyInstallAvailability();
  try {
    await event.prompt();
    const choice = await event.userChoice;
    return choice.outcome === "accepted" ? "accepted" : "dismissed";
  } catch {
    return "dismissed";
  } finally {
    if (deferredPrompt === event) deferredPrompt = null;
    promptInFlight = false;
    notifyInstallAvailability();
  }
}

export function registerServiceWorker(): void {
  if (!import.meta.env.PROD || !("serviceWorker" in navigator)) return;
  const register = (): void => {
    const swUrl = new URL("sw.js", document.baseURI);
    const scope = new URL("./", swUrl);
    void navigator.serviceWorker.register(swUrl, { scope: scope.href }).catch(() => {
      // Su HTTP senza HTTPS o in ambienti restrictivi la PWA resta usabile online.
    });
  };
  if (document.readyState === "complete") register();
  else window.addEventListener("load", register, { once: true });
}
