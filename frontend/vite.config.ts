import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import { nodePolyfills } from "vite-plugin-node-polyfills";

// The app uses the off-chain package (its "browser" entry, built by
// `just -f off-chain/Justfile build`), so it and the CLI share one
// implementation of every transaction. Published deployments are read from
// ../deployments.
export default defineConfig({
  resolve: {
    alias: {
      "@deployments": fileURLToPath(new URL("../deployments", import.meta.url)),
    },
  },
  // Node modules Mesh imports get browser versions. The globals (Buffer,
  // process, global) are set by src/polyfills.ts instead of injected: the
  // linked off-chain package's files cannot resolve the injected shims.
  plugins: [
    nodePolyfills({
      include: ["buffer", "process", "util", "stream", "crypto", "events"],
      globals: { Buffer: false, global: false, process: false },
    }),
  ],
  build: { target: "es2022", chunkSizeWarningLimit: 8000 },
  optimizeDeps: { esbuildOptions: { target: "es2022" } },
  server: {
    fs: { allow: [".."] },
    // Koios answers CORS preflights but not the requests themselves, so the
    // page calls it same-origin. vercel.json does the same in production.
    proxy: {
      "/koios": {
        target: `https://${process.env.VITE_NETWORK || "preprod"}.koios.rest`,
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/koios/, "/api/v1"),
      },
    },
  },
});
