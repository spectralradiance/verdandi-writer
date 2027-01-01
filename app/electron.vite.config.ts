import { kokoroAssets } from '@norn-apps/speech-kokoro/vite'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'electron-vite'

// Entry points follow electron-vite defaults:
// src/main/index.ts, src/preload/index.ts, src/renderer/index.html
export default defineConfig({
  main: {},
  preload: {},
  renderer: {
    // kokoroAssets serves the files the local voices (Kokoro) run on from the app, not a CDN.
    plugins: [react(), tailwindcss(), kokoroAssets()],
    // The voices' worker loads part of its runtime on demand, which needs module workers.
    worker: { format: 'es' },
    // Found only once a speech worker starts, they would make the dev server reload the page then.
    optimizeDeps: { include: ['@huggingface/transformers', '@norn-apps/speech-kokoro'] },
  },
})
