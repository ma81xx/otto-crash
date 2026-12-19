import { describe, expect, it } from "vitest";
import {
  SW_UPDATE_CHECK_INTERVAL_MS,
  serviceWorkerUrl,
  shouldReloadForControllerChange,
} from "../src/pwa";

describe("aggiornamento automatico della PWA", () => {
  it("versiona l'URL del service worker senza cambiare lo scope", () => {
    const url = serviceWorkerUrl("https://example.test/otto/", "build-42");
    expect(url.href).toBe("https://example.test/otto/sw.js?v=build-42");
    expect(new URL("./", url).href).toBe("https://example.test/otto/");
    expect(serviceWorkerUrl("https://example.test/otto/index.html", "build-42").href).toBe(
      "https://example.test/otto/sw.js?v=build-42",
    );
  });

  it("ricarica solo quando un worker già attivo viene sostituito", () => {
    // Primo install: il worker prende il controllo ma la pagina è già aggiornata.
    expect(shouldReloadForControllerChange(false, true, false)).toBe(false);
    // Nuova build: il vecchio worker controllava la pagina, va ricaricata.
    expect(shouldReloadForControllerChange(true, true, false)).toBe(true);
    // Un solo reload anche se l'evento arriva più volte.
    expect(shouldReloadForControllerChange(true, true, true)).toBe(false);
    expect(shouldReloadForControllerChange(true, false, false)).toBe(false);
  });

  it("controlla gli aggiornamenti almeno una volta al minuto", () => {
    expect(SW_UPDATE_CHECK_INTERVAL_MS).toBeGreaterThan(0);
    expect(SW_UPDATE_CHECK_INTERVAL_MS).toBeLessThanOrEqual(60_000);
  });
});
