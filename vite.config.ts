import tailwind from "@tailwindcss/vite"
import { defineConfig } from "vite"

// One npm toolchain at the repo root builds the one HQ executable's assets.
// Entry and output live in apps/hq (the Go binary serves apps/hq/dist);
// Tailwind scans the whole repo, so module UI under modules/*/ui is included.
export default defineConfig({
  plugins: [tailwind()],
  build: {
    outDir: "apps/hq/dist",
    emptyOutDir: true,
    rolldownOptions: {
      input: "apps/hq/app.tsx",
      output: { entryFileNames: "app.js", assetFileNames: "app.[ext]" },
    },
  },
})
