import { defineConfig } from "vite";

export default defineConfig({
  base: "./",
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
