import { fileURLToPath } from 'node:url'

import { oneCopy } from '@norn-apps/markdown-editor/vite'
import { kokoroAssets } from '@norn-apps/speech-kokoro/vite'
import { keepSpeaking } from '@norn-apps/speech-listen/vite'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'electron-vite'

// Entry points follow electron-vite defaults, src/preload/index.ts and src/renderer/index.html,
// but for src/main, which has the app itself and what an assistant elsewhere reads the workspace with.
export default defineConfig({
  main: { build: { rolldownOptions: { input: { index: 'src/main/index.ts', assistant: 'src/main/assistant.ts' } } } },
  preload: {},
  renderer: {
    // kokoroAssets serves the files the local voices (Kokoro) run on from the app, not a CDN.
    plugins: [react(), tailwindcss(), kokoroAssets()],
    // The voices' worker loads part of its runtime on demand, which needs module workers.
    worker: { format: 'es', plugins: () => [keepSpeaking()] },
    // The packages from norns-kit would otherwise bring their own, which modelSource.ts doesn't reach.
    resolve: { dedupe: ['@huggingface/transformers', '@norn-apps/speech-kokoro', ...oneCopy] },
    server: { fs: { allow: [fileURLToPath(new URL('.', import.meta.url)), fileURLToPath(new URL('../../norns-kit', import.meta.url))] } },
    // Found only once a speech worker starts, they would make the dev server reload the page then.
    optimizeDeps: { include: ['@huggingface/transformers', '@norn-apps/speech-kokoro', '@norn-apps/speech-kokoro/worker', '@norn-apps/speech-listen', '@norn-apps/speech-listen/local', '@norn-apps/speech-listen/worker'] },
  },
})
