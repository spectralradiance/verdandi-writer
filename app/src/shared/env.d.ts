// What app/.env.local can set when Verdandi is built. Name each one in full where it's used:
// `import.meta.env` alone would put them all in that bundle.
interface ImportMetaEnv {
  readonly VITE_DROPBOX_KEY?: string
  /** Desktop only: read them in src/main and nowhere else. */
  readonly VITE_GOOGLE_CLIENT_ID?: string
  readonly VITE_GOOGLE_CLIENT_SECRET?: string
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}
