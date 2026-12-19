import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { defineConfig, type Plugin } from "vite";

const SW_BUILD_MARKER = "__OTTO_BUILD_ID__";
// Un id nuovo a ogni build: il contenuto di sw.js cambia sempre, anche se il
// codice del service worker è identico, così gli aggiornamenti vengono rilevati.
const BUILD_ID = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

function injectServiceWorkerBuildId(): Plugin {
  let outDir = "";
  return {
    name: "otto-inject-sw-build-id",
    apply: "build",
    configResolved(config) {
      outDir = resolve(config.root, config.build.outDir);
    },
    closeBundle() {
      const swPath = resolve(outDir, "sw.js");
      const source = readFileSync(swPath, "utf8");
      if (!source.includes(SW_BUILD_MARKER)) {
        throw new Error(`Marcatore build mancante in ${swPath}: aggiornamento PWA non versionato`);
      }
      writeFileSync(swPath, source.replaceAll(SW_BUILD_MARKER, BUILD_ID));
    },
  };
}

export default defineConfig({
  base: "./",
  define: {
    __BUILD_ID__: JSON.stringify(BUILD_ID),
  },
  plugins: [injectServiceWorkerBuildId()],
  server: {
    // Il prefisso "." autorizza tutti i sottodomini Tailscale MagicDNS.
    allowedHosts: [".ts.net"],
  },
  preview: {
    allowedHosts: [".ts.net"],
  },
  build: {
    target: "es2022",
    chunkSizeWarningLimit: 6000,
  },
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts"],
  },
});
