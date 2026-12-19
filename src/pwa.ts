import { isStandaloneDisplay } from "./game/fullscreen";

declare const __BUILD_ID__: string;

/** Ogni build produce un service worker diverso, così il browser ne rileva l'aggiornamento. */
export const SW_UPDATE_CHECK_INTERVAL_MS = 60_000;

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

/**
 * URL del service worker versionato con la build corrente. La query cambia a
 * ogni rilascio e aggira eventuali cache HTTP del file sw.js.
 */
export function serviceWorkerUrl(baseUri: string, buildId: string): URL {
  const url = new URL("sw.js", baseUri);
  if (buildId) url.searchParams.set("v", buildId);
  return url;
}

/**
 * Un client già controllato dal vecchio worker va ricaricato quando il nuovo
 * prende il controllo; al primo install, invece, la pagina è già aggiornata.
 */
export function shouldReloadForControllerChange(
  wasControlled: boolean,
  hasController: boolean,
  reloading: boolean,
): boolean {
  return wasControlled && hasController && !reloading;
}

export function registerServiceWorker(): void {
  if (!import.meta.env.PROD || !("serviceWorker" in navigator)) return;

  const container = navigator.serviceWorker;
  const swUrl = serviceWorkerUrl(document.baseURI, __BUILD_ID__);
  const scope = new URL("./", swUrl).href;
  let controlled = Boolean(container.controller);
  let reloading = false;

  // Il nuovo worker chiama skipWaiting() e clients.claim(): quando sostituisce
  // quello attivo, controllerchange scatta anche nelle PWA già aperte e la
  // pagina si ricarica da sola sull'ultima build.
  container.addEventListener("controllerchange", () => {
    const hasController = Boolean(container.controller);
    const reload = shouldReloadForControllerChange(controlled, hasController, reloading);
    controlled = controlled || hasController;
    if (!reload) return;
    reloading = true;
    window.location.reload();
  });

  let registration: ServiceWorkerRegistration | null = null;
  let busy = false;

  const check = (): void => {
    if (busy) return;
    busy = true;
    const task = registration
      ? registration.update()
      : container.register(swUrl, { scope, updateViaCache: "none" }).then((registered) => {
          registration = registered;
        });
    void task
      .catch(() => {
        // Offline, HTTP senza HTTPS o ambienti restrictivi: si riprova al
        // prossimo controllo senza interrompere il gioco.
        registration = null;
      })
      .finally(() => {
        busy = false;
      });
  };

  const checkIfVisible = (): void => {
    if (document.visibilityState === "visible") check();
  };

  if (document.readyState === "complete") check();
  else window.addEventListener("load", check, { once: true });

  // Al ritorno in primo piano (soprattutto nella PWA installata), al
  // ripristino dalla cache del browser e al ritorno online si controlla subito.
  document.addEventListener("visibilitychange", checkIfVisible);
  window.addEventListener("pageshow", (event) => {
    if (event.persisted) check();
  });
  window.addEventListener("online", check);
  window.setInterval(checkIfVisible, SW_UPDATE_CHECK_INTERVAL_MS);
}
