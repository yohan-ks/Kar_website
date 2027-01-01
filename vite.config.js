import { defineConfig } from "vite";
import localizeJsx from "./scripts/localize-jsx.mjs";
import { apiProxy } from "./scripts/vite-api-proxy.mjs";
export default defineConfig({
  plugins: [localizeJsx()],
  build: {
    outDir: "dist",
    emptyOutDir: false,
    manifest: true,
    sourcemap: false,
    assetsDir: "assets",
    target: "es2022",
  },
  server: { host: "127.0.0.1", strictPort: true, proxy: apiProxy() },
});
