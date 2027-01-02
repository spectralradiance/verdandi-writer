import { fileURLToPath } from 'node:url'

import { oneCopy } from '@norn-apps/markdown-editor/vite'
import { kokoroAssets } from '@norn-apps/speech-kokoro/vite'
import { keepSpeaking } from '@norn-apps/speech-listen/vite'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin, searchForWorkspaceRoot } from 'vite'
import { VitePWA } from 'vite-plugin-pwa'

// The web and phone build (PLAN.md Phase 7): the desktop renderer, with window.verdandi
// served in the page by src/web/bridge.ts. The desktop's document code imports node:fs,
// node:path and node:crypto; here those resolve to the browser stand-ins in src/web.
const web = (file: string) => fileURLToPath(new URL(`./src/web/${file}`, import.meta.url))

/**
 * Lets the page choose light or dark, not just follow the system: on the desktop Electron
 * switches prefers-color-scheme itself. Each `@media (prefers-color-scheme: dark)` block in the
 * styles also applies under `:root[data-scheme='dark']`, and stands down under
 * `:root[data-scheme='light']`.
 */
export function schemeSwitch(): Plugin {
  const MEDIA = '@media (prefers-color-scheme: dark) {'
  return {
    name: 'verdandi-scheme-switch',
    enforce: 'pre',
    transform(code, id) {
      if (!/\/src\/renderer\/src\/styles\.css(\?|$)/.test(id.replaceAll('\\', '/')) || !code.includes(MEDIA)) return null
      let out = ''
      let rest = code
      for (let start = rest.indexOf(MEDIA); start !== -1; start = rest.indexOf(MEDIA)) {
        let depth = 0
        let end = start + MEDIA.length - 1
        for (; end < rest.length; end++) {
          if (rest[end] === '{') depth++
          else if (rest[end] === '}' && --depth === 0) break
        }
        const body = rest.slice(start + MEDIA.length, end)
        const scoped = (prefix: string) => body.replace(/(^|[},]\s*)(:root)/g, (_match, before: string) => `${before}${prefix}`)
        out += rest.slice(0, start)
        out += `${MEDIA}${scoped(":root:not([data-scheme='light'])")}}\n${scoped(":root[data-scheme='dark']")}`
        rest = rest.slice(end + 1)
      }
      return { code: out + rest, map: null }
    },
  }
}

export default defineConfig({
  root: web(''),
  envDir: fileURLToPath(new URL('.', import.meta.url)),
  base: './',
  publicDir: web('public'),
  plugins: [
    schemeSwitch(),
    react(),
    tailwindcss(),
    kokoroAssets(),
    // Installable on the Home Screen, and opens offline: the service worker keeps the app's own
    // files. Documents live in IndexedDB, not in this cache. The speech model's runtime (over
    // 20 MB) stays out, since read-aloud isn't offered on the phone yet.
    VitePWA({
      registerType: 'autoUpdate',
      injectRegister: 'script-defer',
      includeAssets: ['icon.svg', 'apple-touch-icon.png'],
      manifest: {
        name: 'Verdandi Writer',
        short_name: 'Verdandi',
        description: 'Write and edit your Verdandi documents, synced through your own Git repository or Dropbox.',
        start_url: './',
        scope: './',
        display: 'standalone',
        background_color: '#f7f6f2',
        theme_color: '#3f6b5a',
        icons: [
          { src: 'icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
          { src: 'icon.svg', sizes: 'any', type: 'image/svg+xml' },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg,png,woff2,webmanifest}'],
        globIgnores: ['kokoro-ort/**'],
        maximumFileSizeToCacheInBytes: 4 * 1024 * 1024,
        navigateFallback: 'index.html',
      },
    }),
  ],
  resolve: {
    // The packages from norns-kit would otherwise bring their own.
    dedupe: ['@huggingface/transformers', '@norn-apps/speech-kokoro', ...oneCopy],
    alias: [
      { find: /^node:fs\/promises$/, replacement: web('fs.ts') },
      { find: /^node:fs$/, replacement: web('fs.ts') },
      { find: /^node:path$/, replacement: web('path.ts') },
      { find: /^node:crypto$/, replacement: web('crypto.ts') },
    ],
  },
  define: {
    'process.platform': JSON.stringify('linux'),
  },
  worker: { format: 'es', plugins: () => [keepSpeaking()] },
  // Found only once a speech worker starts, they would make the dev server reload the page then.
  optimizeDeps: { include: ['@huggingface/transformers', '@norn-apps/speech-kokoro', '@norn-apps/speech-kokoro/worker', '@norn-apps/speech-listen', '@norn-apps/speech-listen/local', '@norn-apps/speech-listen/worker'] },
  build: {
    outDir: fileURLToPath(new URL('./dist-web', import.meta.url)),
    emptyOutDir: true,
    target: 'es2022',
  },
  server: {
    port: 5199,
    strictPort: true,
    // VERDANDI_SEED_DIR lets `verdandiDev.seed('/@fs/…/seed.json')` read test documents from outside the app.
    fs: { allow: [searchForWorkspaceRoot(process.cwd()), fileURLToPath(new URL('../../norns-kit', import.meta.url)), ...(process.env.VERDANDI_SEED_DIR ? [process.env.VERDANDI_SEED_DIR] : [])] },
  },
  preview: { port: 5198, strictPort: true },
})
