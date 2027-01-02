import { readFile } from 'node:fs/promises'
import { extname, join, resolve, sep } from 'node:path'

/**
 * Where the window's page is. It's electron-vite's development address in the built app too, where
 * nothing listens on it: the files are handed over from here instead. The page's preferences and
 * downloaded voices are kept by address, so the app has the same ones however it was started.
 */
export const APP_ORIGIN = 'http://localhost:5173'

const TYPES: Record<string, string> = {
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json',
  '.mjs': 'text/javascript; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.wasm': 'application/wasm',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
}

/** A file of the built page, from `root`; null when the address isn't the app's. */
export async function appPage(root: string, address: string): Promise<Response | null> {
  const { origin, pathname } = new URL(address)
  if (origin !== APP_ORIGIN) return null
  const missing = new Response('Not found', { status: 404 })
  try {
    const file = resolve(join(root, pathname === '/' ? 'index.html' : decodeURIComponent(pathname)))
    if (!file.startsWith(resolve(root) + sep)) return missing
    return new Response(new Uint8Array(await readFile(file)), {
      headers: { 'Content-Type': TYPES[extname(file).toLowerCase()] ?? 'application/octet-stream', 'X-Content-Type-Options': 'nosniff' },
    })
  } catch {
    return missing
  }
}
