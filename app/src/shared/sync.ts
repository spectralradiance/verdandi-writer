import {
  AuthError,
  connect as connectRemote,
  connectDrive,
  type Connection,
  type DriveKind,
  EMPTY_BASE,
  type Fetch,
  type HostKind,
  type LocalFiles,
  mergeText,
  NotFoundError,
  type OAuthClient,
  type Remote,
  type RemoteConfig,
  remoteFor,
  sync,
  type SyncBase,
  tokenHelp,
} from '@norn-apps/git-sync'

// Sync of the workspace (PLAN.md Phase 7), through a Git repository or a folder in Dropbox or
// Google Drive, which the package treats alike. One repository holds the workspace folders as
// its top-level folders; desktop syncs the folder that holds them, the phone keeps its own copy.
// Both go through the host's API (@norn-apps/git-sync), so there is never a .git folder to
// trip up Google Drive or another sync tool. Files merge line by line; where both sides edited
// the same lines, this device's lines stay in the file and the others go to the conflicts list.

/** File types that sync. Everything else (images other than SVG, say) stays on its device. */
const SYNCED_FILE = /\.(?:md|markdown|txt|ya?ml|svg)$/i

/**
 * Whether a repository path is part of the workspace: a text file inside a top-level folder.
 * Files beside the folders (a README) and hidden folders are left alone, and so are the earlier
 * files a conversion keeps in `.verdandi/converted` and `.verdandi/original`, which only matter
 * on the device that converted.
 */
export function isSyncedPath(path: string): boolean {
  const parts = path.split('/')
  if (parts.length < 2 || parts.some((part) => part === '')) return false
  if (!SYNCED_FILE.test(parts.at(-1)!)) return false
  for (let i = 0; i < parts.length - 1; i++) {
    const part = parts[i]
    if (part === '.verdandi') {
      if (i === 0 || parts[i + 1] === 'converted' || parts[i + 1] === 'original') return false
    } else if (part.startsWith('.')) return false
  }
  return true
}

/** Lines both devices changed; the file kept this device's, and these are the other's. */
export interface SyncConflict {
  id: string
  /** The file, relative to the synced folder, with `/` separators. */
  path: string
  /** Where this device's lines start in the merged file. */
  line: number
  kind: 'edit' | 'delete'
  /** This device's lines, which the file kept. */
  ours: string
  /** The other device's lines, which the file left out. */
  theirs: string
  at: string
}

export type SyncStatus =
  | { state: 'off' }
  | { state: 'idle' | 'syncing' | 'offline'; lastSynced?: string }
  | { state: 'error'; message: string; needsReconnect: boolean; lastSynced?: string }

export interface SyncRepo {
  /** The Git host, or the cloud drive. Left out of settings saved before there were drives. */
  host?: HostKind
  name: string
  webUrl: string
  isPrivate: boolean
}

export interface SyncSnapshot {
  status: SyncStatus
  repo: SyncRepo | null
  /** Where the synced folders are on this device (desktop), or null. */
  folder: string | null
  conflicts: SyncConflict[]
}

/** What a device keeps between runs. Not secret: the token is stored apart from it. */
export interface SyncSaved {
  config: RemoteConfig
  branch: string
  repo: SyncRepo
  base: SyncBase
  lastSynced?: string
  conflicts: SyncConflict[]
}

/** Where a platform keeps the settings and the token. */
export interface SyncStore {
  load(): Promise<SyncSaved | null>
  save(saved: SyncSaved | null): Promise<void>
  loadToken(): Promise<string | null>
  saveToken(token: string | null): Promise<void>
}

/** Thrown by a LocalFiles when a file changed between reading and writing; sync runs again. */
export class LocalChangedError extends Error {}

const MAX_CONFLICTS = 100
const NOTHING_HERE =
  'None of the synced files are on this device any more, so nothing was synced or deleted. Put them back, or disconnect and connect again to download them.'
const CHANGE_DELAY_MS = 5000
const RETRY_DELAY_MS = 2000

/** A fetch that failed to reach the host at all (browsers and Node word it differently). */
const isNetworkError = (e: unknown) =>
  e instanceof TypeError && /fetch|network|load failed/i.test(e.message)

const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e))

export { tokenHelp }

export interface SyncControllerOptions {
  store: SyncStore
  local: LocalFiles
  /** Names this device in commit messages, e.g. "desktop" or "phone". */
  device: string
  /** Where the synced folders are, shown in settings (desktop only). */
  folder?: string | null
  /** Told the paths sync wrote here, so open documents reload. */
  onPulled?: (paths: string[]) => void
  fetch?: Fetch
  now?: () => Date
}

/**
 * Keeps the workspace and the repository in step. The platform decides when to call
 * `syncNow` (launch, focus, a timer) and calls `schedule` after the user saves.
 */
export class SyncController {
  private readonly options: SyncControllerOptions
  private saved: SyncSaved | null = null
  private token: string | null = null
  private remote: Remote | null = null
  private status: SyncStatus = { state: 'off' }
  private snapshot: SyncSnapshot
  private readonly listeners = new Set<(snapshot: SyncSnapshot) => void>()
  private timer: ReturnType<typeof setTimeout> | undefined
  private running: Promise<void> | null = null
  private again = false
  private loaded: Promise<void> | null = null

  constructor(options: SyncControllerOptions) {
    this.options = options
    this.snapshot = this.makeSnapshot()
  }

  /** Reads the saved settings; call once before anything else. */
  load(): Promise<void> {
    this.loaded ??= (async () => {
      this.saved = await this.options.store.load()
      this.token = await this.options.store.loadToken()
      this.status = this.saved && this.token ? { state: 'idle', lastSynced: this.saved.lastSynced } : { state: 'off' }
      this.emit()
    })()
    return this.loaded
  }

  get connected(): boolean {
    return this.saved !== null && this.token !== null
  }

  subscribe(listener: (snapshot: SyncSnapshot) => void): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  getSnapshot(): SyncSnapshot {
    return this.snapshot
  }

  private makeSnapshot(): SyncSnapshot {
    return { status: this.status, repo: this.saved?.repo ?? null, folder: this.options.folder ?? null, conflicts: this.saved?.conflicts ?? [] }
  }

  private emit() {
    this.snapshot = this.makeSnapshot()
    for (const listener of this.listeners) listener(this.snapshot)
  }

  private setStatus(status: SyncStatus) {
    this.status = status
    this.emit()
  }

  private getRemote(): Remote | null {
    if (!this.saved || !this.token) return null
    this.remote ??= remoteFor(this.saved.config, this.token, this.options.fetch)
    return this.remote
  }

  /** Checks the address and token, saves them, and runs the first sync, which merges this device's files with the repository's. */
  async connect(url: string, token: string): Promise<SyncSnapshot> {
    await this.load()
    return this.use(await connectRemote(url, token.trim(), this.options.fetch), token.trim())
  }

  /** The same for a cloud drive, with the token its sign-in ended with. */
  async connectDrive(kind: DriveKind, client: OAuthClient, token: string, folder: string): Promise<SyncSnapshot> {
    await this.load()
    return this.use(await connectDrive(kind, client, token, folder, this.options.fetch), token)
  }

  private async use({ config, info }: Connection, token: string): Promise<SyncSnapshot> {
    if (!info.canPush) throw new Error(`The token can read ${info.name} but not change it. Give it write access to the repository's contents.`)
    this.token = token
    this.remote = null
    this.saved = {
      config,
      branch: info.defaultBranch,
      repo: { host: info.host, name: info.name, webUrl: info.webUrl, isPrivate: info.isPrivate },
      base: EMPTY_BASE,
      conflicts: [],
    }
    await this.options.store.saveToken(this.token)
    await this.options.store.save(this.saved)
    this.setStatus({ state: 'idle' })
    await this.syncNow()
    return this.snapshot
  }

  /** Stops syncing and forgets the token. The files stay where they are. */
  async disconnect(): Promise<void> {
    await this.load()
    clearTimeout(this.timer)
    this.saved = null
    this.token = null
    this.remote = null
    await this.options.store.save(null)
    await this.options.store.saveToken(null)
    this.setStatus({ state: 'off' })
  }

  async dismissConflict(id: string | null): Promise<void> {
    if (!this.saved) return
    this.saved.conflicts = id === null ? [] : this.saved.conflicts.filter((conflict) => conflict.id !== id)
    await this.options.store.save(this.saved)
    this.emit()
  }

  /** Syncs a few seconds after the last change, so a burst of saves makes one commit. */
  schedule(delayMs = CHANGE_DELAY_MS): void {
    if (!this.connected) return
    clearTimeout(this.timer)
    this.timer = setTimeout(() => void this.syncNow(), delayMs)
  }

  /** Syncs now, or right after the sync already running. */
  syncNow(): Promise<void> {
    clearTimeout(this.timer)
    if (this.running) {
      this.again = true
      return this.running
    }
    this.running = this.run().finally(() => {
      this.running = null
      if (this.again) {
        this.again = false
        void this.syncNow()
      }
    })
    return this.running
  }

  private async run() {
    await this.load()
    const remote = this.getRemote()
    const saved = this.saved
    if (!remote || !saved) return
    if ((globalThis.navigator as { onLine?: boolean } | undefined)?.onLine === false) {
      this.setStatus({ state: 'offline', lastSynced: saved.lastSynced })
      return
    }
    this.setStatus({ state: 'syncing', lastSynced: saved.lastSynced })
    const now = this.options.now ?? (() => new Date())
    const found: SyncConflict[] = []
    try {
      const result = await sync({
        remote,
        branch: saved.branch,
        base: saved.base,
        include: isSyncedPath,
        local: {
          read: async () => {
            const files = await this.options.local.read()
            // Far likelier a folder that isn't there than every document deleted at once.
            if (files.size === 0 && Object.keys(saved.base.files).length > 0) throw new Error(NOTHING_HERE)
            return files
          },
          apply: (changes) => this.options.local.apply(changes),
        },
        message: `Sync from Verdandi (${this.options.device})`,
        merge: ({ path, base, ours, theirs }) => {
          const out = mergeText(base, ours, theirs)
          const at = now().toISOString()
          for (const [index, conflict] of (out.conflicts ?? []).entries())
            found.push({ id: `${at}-${found.length}-${index}`, path, at, ...conflict })
          return out
        },
      })
      // Disconnected meanwhile: don't bring the settings back.
      if (this.saved !== saved) return
      saved.base = result.base
      saved.lastSynced = now().toISOString()
      // sync() merges again when it has to retry a push, so the same conflict can come twice.
      const seen = new Set<string>()
      const fresh = found.filter((conflict) => {
        const key = `${conflict.path}\0${conflict.line}\0${conflict.theirs}`
        return !seen.has(key) && Boolean(seen.add(key))
      })
      if (fresh.length) saved.conflicts = [...fresh, ...saved.conflicts].slice(0, MAX_CONFLICTS)
      await this.options.store.save(saved)
      const written = [...result.pulled, ...result.merged.map((entry) => entry.path)]
      if (written.length) this.options.onPulled?.(written)
      this.setStatus({ state: 'idle', lastSynced: saved.lastSynced })
    } catch (e) {
      if (e instanceof LocalChangedError) {
        // A file was saved while syncing; nothing was written. Try again in a moment.
        this.setStatus({ state: 'idle', lastSynced: saved.lastSynced })
        this.schedule(RETRY_DELAY_MS)
        return
      }
      if (isNetworkError(e)) {
        this.setStatus({ state: 'offline', lastSynced: saved.lastSynced })
        return
      }
      console.error('Sync failed', e)
      this.setStatus({
        state: 'error',
        message: errorText(e),
        needsReconnect: e instanceof AuthError || e instanceof NotFoundError,
        lastSynced: saved.lastSynced,
      })
    }
  }
}
