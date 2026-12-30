// window.verdandi for the web and phone build (PLAN.md Phase 7). The desktop's main process
// answers these calls over IPC; here the same document code (main/layerDocument.ts and
// friends) runs in the page, over the file store in ./fs.ts, and the workspace syncs with a
// Git repository through the host's API (shared/sync.ts). What needs the desktop (the AI
// server, the 1 GB dictionary, exports, the search index) says so instead of failing quietly.

import { normalizeAiConfig } from '../shared/ai'
import type { DictionaryStatus, SearchStatus, SidecarStatus, SyncState, VerdandiApi, WorkspaceState } from '../shared/ipc'
import { normalizePreferences, type Preferences } from '../shared/preferences'
import { setLocalFileUrlResolver } from '../shared/paths'
import { DRIVE_FOLDER, dropboxClient, unregistered } from '../shared/drives'
import { SyncController, type SyncSaved, type SyncStore, tokenHelp } from '../shared/sync'
import { BackupStore, PathGuard, writeTextDocument } from '../main/fileService'
import {
  addAttachments, changeLayers, convertFileToFolder, createLayerDocument, isFolderDocument, readDocument, readViews, renameLayerDocument, restoreFolderDocument,
  addSession, readSessions, removeSession, saveViews, setLayerLocked, setOwnWords, setSectionFields, setTrackUnits, trashFolderDocument, type TrashedFolder, undoConversion, writeLayerDocument,
} from '../main/layerDocument'
import { LexiconStore } from '../main/lexicon'
import { SnapshotStore } from '../main/snapshots'
import { folderFiles } from '../main/syncFolder'
import { createFolder, moveEntry, readFolder, renameFile, renameFolder, restoreFile, trashFile, type TrashedFile, validateName } from '../main/workspaceService'
import { knownHost, parseRepoUrl, type SignIn, startSignIn } from '@norn-apps/git-sync'
import * as fs from './fs'
import path from './path'

/** This device's own files: backups, history, the lexicon, deleted files. Hidden, so never synced or shown. */
const DEVICE = '/.device'
const TRASH = `${DEVICE}/trash`
const PREFERENCES_KEY = 'verdandi.preferences'
const SYNC_KEY = 'verdandi.sync'
const TOKEN_KEY = 'verdandi.sync.token'
/** Focus syncs when the last sync is older than this. */
const STALE_MS = 60_000

const notAvailable = (what: string) => () => Promise.reject(new Error(`${what} isn’t available on the phone yet.`))
const noop = () => () => {}

// ---------------------------------------------------------------------------
// Workspace: the top-level folders under "/", which are the repository's top-level folders.

function roots(): string[] {
  return fs.listSync('/').filter((name) => !name.startsWith('.')).map((name) => `/${name}`).sort((a, b) => a.localeCompare(b))
}

const guard = new PathGuard(() => roots())
const backups = new BackupStore(`${DEVICE}/backups`, new PathGuard(() => ['/']))
const snapshots = new SnapshotStore(`${DEVICE}/snapshots`)
const lexicon = new LexiconStore(`${DEVICE}/lexicon`)

const workspaceListeners = new Set<(state: WorkspaceState) => void>()
const fileListeners = new Set<(paths: string[]) => void>()
const workspaceState = (): WorkspaceState => ({ roots: roots(), open: null })
function workspaceChanged() {
  const state = workspaceState()
  for (const listener of workspaceListeners) listener(state)
}

/** Moves a file or folder into this device's trash, so Undo can bring it back. */
async function trash(target: string): Promise<void> {
  const parked = path.join(TRASH, `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, path.basename(target))
  await fs.mkdir(path.dirname(parked), { recursive: true })
  await fs.rename(target, parked)
}

const trashed = new Map<string, { folder: TrashedFolder } | { file: TrashedFile }>()

// ---------------------------------------------------------------------------
// Images: blob: URLs made from the store, kept while the file is unchanged.

const imageUrls = new Map<string, { mtime: number; url: string }>()
const IMAGE_TYPES: Record<string, string> = {
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.avif': 'image/avif', '.bmp': 'image/bmp',
}

function imageUrl(target: string): string {
  const file = fs.peekFile(target)
  if (!file) return 'data:,'
  const cached = imageUrls.get(target)
  if (cached?.mtime === file.mtimeMs) return cached.url
  if (cached) URL.revokeObjectURL(cached.url)
  const type = IMAGE_TYPES[path.extname(target).toLowerCase()] ?? 'application/octet-stream'
  const url = URL.createObjectURL(new Blob([file.data as BlobPart], { type }))
  imageUrls.set(target, { mtime: file.mtimeMs, url })
  return url
}

/** Files picked or dropped on the page, given paths under /.device/incoming so addImages can copy them in. */
const incoming = new Map<string, File>()

function pickImages(): Promise<File[]> {
  return new Promise((resolve) => {
    const input = document.createElement('input')
    input.type = 'file'
    input.multiple = true
    input.accept = 'image/*'
    input.onchange = () => resolve([...(input.files ?? [])])
    input.oncancel = () => resolve([])
    input.click()
  })
}

// ---------------------------------------------------------------------------
// Sync

class LocalSyncStore implements SyncStore {
  async load() {
    try {
      const text = localStorage.getItem(SYNC_KEY)
      return text ? (JSON.parse(text) as SyncSaved) : null
    } catch {
      return null
    }
  }
  async save(saved: SyncSaved | null) {
    if (saved) localStorage.setItem(SYNC_KEY, JSON.stringify(saved))
    else localStorage.removeItem(SYNC_KEY)
  }
  async loadToken() {
    return localStorage.getItem(TOKEN_KEY)
  }
  async saveToken(token: string | null) {
    if (token) localStorage.setItem(TOKEN_KEY, token)
    else localStorage.removeItem(TOKEN_KEY)
  }
}

const syncListeners = new Set<(state: SyncState) => void>()
let controller: SyncController
/** A Dropbox sign-in waiting for its code. */
let waiting: SignIn | null = null

const syncState = (): SyncState => ({ ...controller.getSnapshot(), defaultFolder: null })

/** After a change the user made: sync once they pause. */
function changed() {
  controller.schedule()
}

// ---------------------------------------------------------------------------

function preferences(): Preferences {
  try {
    return normalizePreferences(JSON.parse(localStorage.getItem(PREFERENCES_KEY) ?? 'null') ?? undefined)
  } catch {
    return normalizePreferences(undefined)
  }
}

/** Follows the chosen color scheme; styles.css is rewritten for the web build to read data-scheme. */
function applyScheme(theme: Preferences['appearance']['theme']) {
  if (theme === 'system') delete document.documentElement.dataset.scheme
  else document.documentElement.dataset.scheme = theme
}

const text = (value: unknown): string => {
  if (typeof value !== 'string') throw new TypeError('Expected a string.')
  return value
}

const SIDECAR_OFF: SidecarStatus = { state: 'stopped', health: null, error: 'The AI server runs on the desktop app only.', restarts: 0 }
const SEARCH_OFF: SearchStatus = { files: 0, indexing: false, done: 0, total: 0, ready: false }
const DICTIONARY_OFF: DictionaryStatus = { available: false, path: null, error: 'The dictionary is on the desktop app only, for now.' }

/** A document's version history follows it when it is renamed or moved. */
async function relocated(from: string, to: string): Promise<void> {
  if (from !== to) await snapshots.moved(from, to).catch(() => {})
}

export const webApi: VerdandiApi = {
  preferences: {
    get: async () => {
      const value = preferences()
      applyScheme(value.appearance.theme)
      return value
    },
    save: async (value) => {
      const normal = normalizePreferences(value)
      localStorage.setItem(PREFERENCES_KEY, JSON.stringify(normal))
      applyScheme(normal.appearance.theme)
      return normal
    },
  },
  spelling: {
    state: async () => ({ available: [], systemLanguage: null, words: [] }),
    addWord: async () => [],
    removeWord: async () => [],
  },
  sidecar: {
    getStatus: async () => SIDECAR_OFF,
    getLogs: async () => [],
    restart: async () => {},
    stop: async () => {},
    onStatus: noop,
  },
  workspace: {
    get: async () => workspaceState(),
    addRoot: async () => {
      const name = window.prompt('Name of the new workspace folder')?.trim()
      if (!name) return workspaceState()
      const error = validateName(name)
      if (error) throw new Error(error)
      await fs.mkdir(`/${name}`)
      workspaceChanged()
      changed()
      return workspaceState()
    },
    removeRoot: notAvailable('Removing a workspace folder') as VerdandiApi['workspace']['removeRoot'],
    onChanged: (listener) => {
      workspaceListeners.add(listener)
      return () => {
        workspaceListeners.delete(listener)
      }
    },
    onMenuCommand: noop,
  },
  window: {
    platform: 'web',
    menuNames: async () => [],
    showMenu: async () => {},
    setTextMenu: () => {},
    onTextMenuDictionary: noop,
    onTextMenuReadAloud: noop,
    setMenuState: () => {},
    setTitleBarColors: (colors) => {
      document.querySelector('meta[name="theme-color"]')?.setAttribute('content', colors.color)
    },
  },
  files: {
    read: (target, options) => readDocument(guard.resolve(target), options?.allowMissing === true, true),
    write: async (request) => {
      const target = guard.resolve(request?.path)
      const result = (await isFolderDocument(target)) ? await writeLayerDocument(target, request, backups) : await writeTextDocument(target, request, backups)
      if (result.ok) {
        void snapshots.afterSave(target, request.text).catch(() => {})
        changed()
      }
      return result
    },
    rename: async (file, name) => {
      const target = guard.resolve(file)
      const renamed = (await isFolderDocument(target)) ? await renameLayerDocument(target, text(name).trim()) : await renameFile(target, text(name))
      await relocated(target, renamed)
      changed()
      return renamed
    },
    move: async (item, folder) => {
      const source = guard.resolve(item)
      if (roots().includes(source)) throw new Error('A workspace folder can’t be moved from here.')
      const moved = await moveEntry(source, guard.resolve(folder))
      await relocated(source, moved)
      changed()
      return moved
    },
    trash: async (file) => {
      const target = guard.resolve(file)
      const entry = (await isFolderDocument(target)) ? { folder: await trashFolderDocument(target, trash) } : { file: await trashFile(target, trash) }
      const undoId = crypto.randomUUID()
      trashed.set(undoId, entry)
      changed()
      return { undoId }
    },
    restore: async (undoId) => {
      const entry = trashed.get(text(undoId))
      if (!entry) throw new Error('That deletion can no longer be undone.')
      if ('folder' in entry) await restoreFolderDocument(entry.folder)
      else await restoreFile(entry.file)
      trashed.delete(text(undoId))
      changed()
    },
    reveal: notAvailable('Showing files in a folder') as VerdandiApi['files']['reveal'],
    pathOf: (file) => {
      const target = `${DEVICE}/incoming/${crypto.randomUUID()}/${file.name}`
      incoming.set(target, file)
      return target
    },
    onChanged: (listener) => {
      fileListeners.add(listener)
      return () => {
        fileListeners.delete(listener)
      }
    },
  },
  folders: {
    rename: async (folder, name) => {
      const source = guard.resolve(folder)
      const target = await renameFolder(source, text(name))
      await relocated(source, target)
      if (path.dirname(source) === '/') workspaceChanged()
      changed()
      return target
    },
    read: async (folder) => {
      const target = guard.resolve(folder)
      return { ...(await readFolder(target)), document: await isFolderDocument(target) }
    },
    create: async (parent, name) => {
      const made = await createFolder(guard.resolve(parent), text(name))
      changed()
      return made
    },
    trash: async (folder) => {
      const resolved = guard.resolve(folder)
      if (roots().includes(resolved)) throw new Error('This is a workspace folder; it comes from the repository.')
      await trash(resolved)
      changed()
    },
  },
  documents: {
    create: async (parent, name) => {
      const error = validateName(text(name))
      if (error) throw new Error(error)
      const made = await createLayerDocument(guard.resolve(parent), text(name).trim())
      changed()
      return made
    },
    convert: async (file) => {
      const converted = await convertFileToFolder(guard.resolve(file))
      changed()
      return converted.folder
    },
    undoConvert: async (folder) => {
      const restored = await undoConversion(guard.resolve(folder), trash)
      changed()
      return restored
    },
    changeLayers: async (folder, change) => {
      await changeLayers(guard.resolve(folder), change, backups, trash)
      changed()
    },
    setFields: async (folder, id, change, expected) => {
      const result = await setSectionFields(guard.resolve(folder), id, change, expected, backups)
      changed()
      return result
    },
    setLocked: async (folder, layer, locked, expected) => {
      const result = await setLayerLocked(guard.resolve(folder), layer, locked, expected, backups)
      changed()
      return result
    },
    setTrackUnits: async (folder, on, expected) => {
      const result = await setTrackUnits(guard.resolve(folder), on, expected, backups)
      changed()
      return result
    },
    setOwnWords: async (folder, on, expected) => {
      const result = await setOwnWords(guard.resolve(folder), on, expected, backups)
      changed()
      return result
    },
    readSessions: (folder) => readSessions(guard.resolve(folder)),
    addSession: async (folder, record) => {
      const kept = await addSession(guard.resolve(folder), record)
      changed()
      return kept
    },
    removeSession: async (folder, record) => {
      const kept = await removeSession(guard.resolve(folder), record.at, record.date, record.unit)
      changed()
      return kept
    },
    readViews: (folder) => readViews(guard.resolve(folder)),
    saveViews: async (folder, views) => {
      await saveViews(guard.resolve(folder), views)
      changed()
    },
    addImages: async (folder, files) => {
      const target = guard.resolve(folder)
      let sources = files ?? []
      if (!files) sources = (await pickImages()).map((file) => webApi.files.pathOf(file))
      for (const source of sources) {
        const file = incoming.get(source)
        if (!file) continue
        await fs.mkdir(path.dirname(source), { recursive: true })
        await fs.writeFile(source, new Uint8Array(await file.arrayBuffer()))
        incoming.delete(source)
      }
      const added = await addAttachments(target, sources)
      await fs.rm(`${DEVICE}/incoming`, { recursive: true, force: true })
      changed()
      return added
    },
  },
  dictionary: {
    status: async () => DICTIONARY_OFF,
    choose: async () => DICTIONARY_OFF,
    download: async () => DICTIONARY_OFF,
    cancelDownload: async () => {},
    onDownload: noop,
    lookup: async () => [],
    search: async () => [],
    ask: async () => null,
  },
  lexicon: {
    location: async () => lexicon.location,
    list: () => lexicon.list(),
    save: (entry) => lexicon.save(entry),
    remove: (word) => lexicon.remove(text(word), (file) => fs.rm(file, { force: true })),
  },
  ai: {
    settings: async () => ({ config: normalizeAiConfig(undefined), keys: [], encryptionAvailable: false, compatBaseUrl: '', ollamaUrl: '', promptsDir: '' }),
    saveConfig: notAvailable('AI') as VerdandiApi['ai']['saveConfig'],
    onSettings: noop,
    setKey: notAvailable('AI') as VerdandiApi['ai']['setKey'],
    setCompatBaseUrl: notAvailable('AI') as VerdandiApi['ai']['setCompatBaseUrl'],
    openPrompts: notAvailable('AI') as VerdandiApi['ai']['openPrompts'],
    run: notAvailable('AI') as VerdandiApi['ai']['run'],
    cancel: async () => {},
    render: notAvailable('AI') as VerdandiApi['ai']['render'],
    onEvent: noop,
  },
  chats: {
    list: async () => [],
    load: async () => null,
    save: async () => null,
    moved: async () => {},
    remove: async () => {},
  },
  ollama: {
    status: notAvailable('Local models') as VerdandiApi['ollama']['status'],
    pull: notAvailable('Local models') as VerdandiApi['ollama']['pull'],
    cancelPull: async () => {},
    remove: notAvailable('Local models') as VerdandiApi['ollama']['remove'],
    unload: notAvailable('Local models') as VerdandiApi['ollama']['unload'],
    setUrl: notAvailable('Local models') as VerdandiApi['ollama']['setUrl'],
    onPull: noop,
    searchHf: async () => [],
    hfVariants: async () => [],
  },
  stats: {
    document: notAvailable('Statistics') as VerdandiApi['stats']['document'],
    setGoal: notAvailable('Statistics') as VerdandiApi['stats']['setGoal'],
    daily: async () => [],
    style: notAvailable('Statistics') as VerdandiApi['stats']['style'],
    onChanged: noop,
  },
  history: {
    list: (target) => snapshots.list(guard.resolve(target)),
    read: (target, id) => snapshots.read(guard.resolve(target), text(id)),
    snapshot: (target, content, label) => snapshots.manual(guard.resolve(target), text(content), typeof label === 'string' ? label : ''),
  },
  exports: {
    document: notAvailable('Export') as VerdandiApi['exports']['document'],
    showInFolder: async () => {},
  },
  search: {
    status: async () => SEARCH_OFF,
    sync: async () => SEARCH_OFF,
    query: async () => [],
    related: async () => [],
    onProgress: noop,
  },
  notes: {
    state: notAvailable('Ask my notes') as VerdandiApi['notes']['state'],
    addFolder: async () => null,
    removeFolder: notAvailable('Ask my notes') as VerdandiApi['notes']['removeFolder'],
    setFolderOn: notAvailable('Ask my notes') as VerdandiApi['notes']['setFolderOn'],
    allowFile: notAvailable('Ask my notes') as VerdandiApi['notes']['allowFile'],
    setModel: notAvailable('Ask my notes') as VerdandiApi['notes']['setModel'],
    search: notAvailable('Ask my notes') as VerdandiApi['notes']['search'],
    around: async () => [],
    summarize: notAvailable('Ask my notes') as VerdandiApi['notes']['summarize'],
    cancel: async () => {},
    reveal: notAvailable('Ask my notes') as VerdandiApi['notes']['reveal'],
    onProgress: noop,
    onEvent: noop,
  },
  sync: {
    state: async () => {
      await controller.load()
      return syncState()
    },
    connect: async (url, token) => {
      await controller.connect(url, token)
      workspaceChanged()
      return syncState()
    },
    // Google gives a page in a browser no lasting sign-in, only an hour at a time.
    drives: async () => ({ dropbox: dropboxClient() ? 'ready' : 'unregistered', googledrive: 'desktop' }),
    signIn: async (drive) => {
      if (drive !== 'dropbox') throw new Error('Google Drive works in the desktop app only.')
      const client = dropboxClient()
      if (!client) throw new Error(unregistered(drive))
      waiting = await startSignIn(drive, client)
      window.open(waiting.url, '_blank', 'noopener')
      return { codeFrom: waiting.url }
    },
    finishSignIn: async (code) => {
      const client = dropboxClient()
      if (!waiting || !client) throw new Error('Start the sign-in again.')
      const token = await waiting.finish(code)
      waiting = null
      await controller.connectDrive('dropbox', client, token, DRIVE_FOLDER)
      workspaceChanged()
      return syncState()
    },
    disconnect: async () => {
      await controller.disconnect()
      return syncState()
    },
    now: async () => {
      await controller.syncNow()
      return syncState()
    },
    dismiss: async (id) => {
      await controller.dismissConflict(id)
      return syncState()
    },
    chooseFolder: async () => null,
    tokenHelp: async (url) => {
      try {
        const { origin } = parseRepoUrl(url)
        return tokenHelp({ host: knownHost(origin) ?? 'github', origin })
      } catch {
        return null
      }
    },
    onChanged: (listener) => {
      syncListeners.add(listener)
      return () => {
        syncListeners.delete(listener)
      }
    },
  },
}

/** Opens this device's files, installs window.verdandi and starts syncing. */
export async function installWebApi(options: { storeName?: string } = {}): Promise<void> {
  await fs.openStore(options.storeName)
  setLocalFileUrlResolver(imageUrl)

  controller = new SyncController({
    store: new LocalSyncStore(),
    local: folderFiles('/', { remove: (target) => fs.rm(target, { force: true }) }),
    device: /iPhone|iPad/.test(navigator.userAgent) ? 'iPhone' : /Android/.test(navigator.userAgent) ? 'Android' : 'web',
    onPulled: (paths) => {
      const absolute = paths.map((relative) => `/${relative}`)
      for (const listener of fileListeners) listener(absolute)
      workspaceChanged()
    },
  })
  controller.subscribe(() => {
    const state = syncState()
    for (const listener of syncListeners) listener(state)
  })
  window.verdandi = webApi
  applyScheme(preferences().appearance.theme)

  await controller.load()
  const stale = () => {
    const status = controller.getSnapshot().status
    const last = 'lastSynced' in status ? status.lastSynced : undefined
    return !last || Date.now() - Date.parse(last) > STALE_MS
  }
  window.addEventListener('online', () => void controller.syncNow())
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && stale()) void controller.syncNow()
    // Leaving the app: send what's waiting now rather than in a few seconds, which may never come.
    if (document.visibilityState === 'hidden' && controller.connected) void controller.syncNow()
  })
  if (controller.connected) void controller.syncNow()
}
