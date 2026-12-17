import { defineConfig } from "vite"

// Frontend-only Atelier spike. Own root, own port, loopback only.
// Run from the repo root: npm run atelier
export default defineConfig({
  root: "apps/hq/atelier",
  server: { host: "127.0.0.1", port: 7410, strictPort: true },
  build: { assetsInlineLimit: 0 },
})
