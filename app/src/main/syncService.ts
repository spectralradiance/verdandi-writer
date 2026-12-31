import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import path from 'node:path'

import { knownHost, type OAuthClient, parseRepoUrl, type SignIn, startSignIn } from '@norn-apps/git-sync'
import { signInThroughBrowser } from '@norn-apps/git-sync/loopback'

import { DRIVE_FOLDER, type DriveKind, dropboxClient, unregistered } from '../shared/drives'
import type { SyncState } from '../shared/ipc'
import { createSyncController, dismissConflict, earlierConflicts, type SyncConflict, type SyncController, type SyncSaved, type SyncStore, tokenHelp } from '../shared/sync'
import type { Cipher } from './secrets'
import { folderFiles, syncedFolders } from './syncFolder'

/** Sync after a save, once the writer pauses. */
const AFTER_SAVE_MS = 20_000
/** Sync on a timer too, so edits made in Drive, Obsidian or by other tools reach the repository. */
const INTERVAL_MS = 5 * 60_000

/** Google's desktop apps get a "client secret" that Google itself says isn't one, but wants sent. */
const googleClient = (): OAuthClient | null => (import.meta.env.VITE_GOOGLE_CLIENT_ID
  ? { id: import.meta.env.VITE_GOOGLE_CLIENT_ID, secret: import.meta.env.VITE_GOOGLE_CLIENT_SECRET }
  : null)

const clientFor = (kind: DriveKind) => (kind === 'dropbox' ? dropboxClient() : googleClient())

interface StoredFile {
  folder: string | null
  saved: SyncSaved | null
  /** The token, encrypted with the OS (DPAPI on Windows), base64. */
  token: string | null
  conflicts: SyncConflict[]
}

/** Settings and token in <userData>/sync.json; the token encrypted like the AI keys. */
class FileStore implements SyncStore {
  private readonly file: string
  private readonly cipher: Cipher

  constructor(file: string, cipher: Cipher) {
    this.file = file
    this.cipher = cipher
  }

  read(): StoredFile {
    let stored: Partial<StoredFile> = {}
    try {
      if (existsSync(this.file)) stored = JSON.parse(readFileSync(this.file, 'utf8')) as Partial<StoredFile>
    } catch {
      // A damaged file is treated as no sync set up.
    }
    return { folder: null, saved: null, token: null, conflicts: earlierConflicts(stored.saved ?? null), ...stored }
  }

  write(change: Partial<StoredFile>): void {
    const next = { ...this.read(), ...change }
    mkdirSync(path.dirname(this.file), { recursive: true })
    const temporary = `${this.file}.tmp`
    writeFileSync(temporary, `${JSON.stringify(next, null, 2)}\n`, 'utf8')
    renameSync(temporary, this.file)
  }

  async load() {
    return this.read().saved
  }

  async save(saved: SyncSaved | null) {
    this.write({ saved })
  }

  async loadToken() {
    const stored = this.read().token
    if (!stored) return null
    try {
      return this.cipher.decrypt(Buffer.from(stored, 'base64'))
    } catch {
      return null // encrypted by another user or machine
    }
  }

  async saveToken(token: string | null) {
    if (token && !this.cipher.available()) throw new Error('This system cannot encrypt the token, so it will not be stored.')
    this.write({ token: token ? this.cipher.encrypt(token).toString('base64') : null })
  }

  async loadConflicts() {
    return this.read().conflicts
  }

  async saveConflicts(conflicts: SyncConflict[]) {
    this.write({ conflicts })
  }
}

/** The folder that holds every workspace folder, when they share one; sync's default. */
export function commonParent(roots: readonly string[], pathApi: path.PlatformPath = path): string | null {
  if (!roots.length) return null
  const parents = new Set(roots.map((root) => pathApi.dirname(pathApi.resolve(root)).toLowerCase()))
  return parents.size === 1 ? pathApi.dirname(pathApi.resolve(roots[0])) : null
}

export interface DesktopSyncOptions {
  userData: string
  cipher: Cipher
  roots: () => readonly string[]
  /** Adds workspace folders that came from the repository. */
  addRoots: (folders: string[]) => void
  trash: (target: string) => Promise<void>
  /** Opens a drive's sign-in page in the user's browser. */
  openPage: (url: string) => Promise<void>
  /** The user is done in the browser. */
  signedIn?: () => void
  send: (state: SyncState) => void
}

/**
 * Desktop sync: the folder holding the workspace folders (by default their common parent),
 * synced through the host's API, never with a .git folder, so it can sit in Google Drive.
 */
export class DesktopSync {
  private readonly options: DesktopSyncOptions
  private readonly store: FileStore
  private controller: SyncController | null = null
  private folder: string | null = null
  private unsubscribe: (() => void) | null = null
  private interval: ReturnType<typeof setInterval> | undefined
  /** A Dropbox sign-in waiting for its code. */
  private waiting: { signIn: SignIn; client: OAuthClient; folder: string } | null = null

  constructor(options: DesktopSyncOptions) {
    this.options = options
    this.store = new FileStore(path.join(options.userData, 'sync.json'), options.cipher)
    const folder = this.store.read().folder
    if (folder) this.use(folder)
  }

  private use(folder: string): SyncController {
    this.unsubscribe?.()
    this.folder = folder
    const controller = createSyncController({
      store: this.store,
      local: folderFiles(folder, { remove: this.options.trash }),
      device: 'desktop',
      onPulled: () => void this.addNewFolders(folder),
    })
    this.controller = controller
    this.unsubscribe = controller.subscribe(() => this.options.send(this.stateNow()))
    return controller
  }

  /** Starts the timers and the first sync. */
  async start(): Promise<void> {
    if (!this.controller) return
    await this.controller.load()
    clearInterval(this.interval)
    this.interval = setInterval(() => {
      if (this.controller?.connected) void this.controller.syncNow()
    }, INTERVAL_MS)
    if (this.controller.connected) void this.controller.syncNow()
  }

  stop(): void {
    clearInterval(this.interval)
  }

  /** After a save in Verdandi. */
  saved(): void {
    this.controller?.schedule(AFTER_SAVE_MS)
  }

  /** When the window comes back to the front. */
  focused(): void {
    const controller = this.controller
    if (!controller) return
    if (controller.stale && controller.getSnapshot().status.state !== 'syncing') void controller.syncNow()
  }

  private stateNow(): SyncState {
    const snapshot = this.controller?.getSnapshot() ?? { status: { state: 'off' as const }, repo: null, conflicts: [] }
    return { ...snapshot, folder: this.folder, defaultFolder: commonParent(this.options.roots()) }
  }

  async state(): Promise<SyncState> {
    await this.controller?.load()
    return this.stateNow()
  }

  async connect(url: string, token: string, folder: string | null): Promise<SyncState> {
    const target = await this.checkFolder(folder)
    return this.connectWith(target, (controller) => controller.connect(url, token))
  }

  drives(): Record<DriveKind, 'ready' | 'unregistered'> {
    const state = (kind: DriveKind) => (clientFor(kind) ? 'ready' : 'unregistered')
    return { dropbox: state('dropbox'), googledrive: state('googledrive') }
  }

  async signIn(drive: DriveKind, folder: string | null): Promise<{ state: SyncState } | { codeFrom: string }> {
    const client = clientFor(drive)
    if (!client) throw new Error(unregistered(drive))
    const target = await this.checkFolder(folder)
    const signIn = await startSignIn(drive, client)
    if (drive === 'dropbox') {
      this.waiting = { signIn, client, folder: target }
      await this.options.openPage(signIn.url)
      return { codeFrom: signIn.url }
    }
    const { code, redirectUri } = await signInThroughBrowser({ url: signIn.url, open: this.options.openPage, app: 'Verdandi' })
    this.options.signedIn?.()
    const token = await signIn.finish(code, redirectUri)
    return { state: await this.connectWith(target, (controller) => controller.connectDrive(drive, client, token, DRIVE_FOLDER)) }
  }

  async finishSignIn(code: string): Promise<SyncState> {
    const waiting = this.waiting
    if (!waiting) throw new Error('Start the sign-in again.')
    const token = await waiting.signIn.finish(code)
    this.waiting = null
    return this.connectWith(waiting.folder, (controller) => controller.connectDrive('dropbox', waiting.client, token, DRIVE_FOLDER))
  }

  /** The folder to sync, once it's sure that only the workspace is in it. */
  private async checkFolder(folder: string | null): Promise<string> {
    const target = folder ?? commonParent(this.options.roots())
    if (!target) throw new Error('Choose the folder that holds your workspace folders.')
    if (!existsSync(target)) throw new Error(`${target} does not exist.`)
    // Every folder in it goes to the repository or drive, so make sure that means only writing.
    const roots = this.options.roots().map((root) => path.resolve(root).toLowerCase())
    const others = (await syncedFolders(target)).filter((candidate) => !roots.includes(path.resolve(candidate).toLowerCase()))
    if (others.length) {
      const names = others.map((other) => `“${path.basename(other)}”`).join(', ')
      throw new Error(`${target} also holds ${names}, which ${others.length === 1 ? 'is' : 'are'} not in the workspace and would be synced too. Add ${others.length === 1 ? 'it' : 'them'} to the workspace, or choose a folder that holds only workspace folders.`)
    }
    return target
  }

  private async connectWith(target: string, connect: (controller: SyncController) => Promise<unknown>): Promise<SyncState> {
    if (this.controller?.connected) await this.controller.disconnect()
    this.store.write({ folder: target })
    const controller = this.use(target)
    await connect(controller)
    await this.start()
    return this.stateNow()
  }

  async disconnect(): Promise<SyncState> {
    await this.controller?.disconnect()
    clearInterval(this.interval)
    return this.stateNow()
  }

  async now(): Promise<SyncState> {
    await this.controller?.syncNow()
    return this.stateNow()
  }

  async dismiss(id: string | null): Promise<SyncState> {
    if (this.controller) await dismissConflict(this.controller, id)
    return this.stateNow()
  }

  /** Workspace folders made on another device become workspace folders here too. */
  private async addNewFolders(folder: string): Promise<void> {
    const roots = this.options.roots().map((root) => path.resolve(root).toLowerCase())
    const missing = (await syncedFolders(folder)).filter((candidate) => !roots.includes(path.resolve(candidate).toLowerCase()))
    if (missing.length) this.options.addRoots(missing)
  }
}

/** Token help for an address, without asking the host. */
export function tokenHelpFor(url: string): { url: string; steps: string } | null {
  try {
    const { origin } = parseRepoUrl(url)
    const host = knownHost(origin) ?? 'github'
    return tokenHelp({ host, origin })
  } catch {
    return null
  }
}
