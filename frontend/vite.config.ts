import { fileURLToPath } from 'node:url'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  // The path the UI is served under is known only when the server runs, so
  // the built files find each other by where they are
  base: './',
  plugins: [react()],
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  // The build goes where the Go binary embeds it from. The .gitkeep there is
  // put back by mise run ui
  build: {
    outDir: '../backend/internal/webui/dist',
    emptyOutDir: true,
    // MapLibre alone is this large, and is loaded only with the map
    chunkSizeWarningLimit: 1000,
  },
  // MapLibre's worker is an ES module
  worker: { format: 'es' },
  test: {
    include: ['{src,checks,dev}/**/*.test.ts'],
    // Some compute much, and a busy machine takes long for that
    testTimeout: 20_000,
  },
})
