import { defineConfig } from "vite";
import { NODE_URL, securityHeaders } from "./server/headers.ts";

const relay = { "/t3": { target: NODE_URL, changeOrigin: true, rewrite: (p: string) => p.replace(/^\/t3/, "") } };

export default defineConfig({
  server: { headers: securityHeaders, proxy: relay },
  preview: { headers: securityHeaders, proxy: relay },
  build: {
    target: "es2022",
    sourcemap: true,
    chunkSizeWarningLimit: 4096,
    rollupOptions: { input: { main: "index.html", privacy: "privacy.html" } },
  },
  optimizeDeps: { exclude: ["@terminal3/t3n-sdk"] },
});
