import { oneCopy } from '@norn-apps/markdown-editor/vite'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  resolve: { dedupe: oneCopy },
  test: {
    include: ['src/**/*.test.ts'],
    environment: 'node',
  },
})
