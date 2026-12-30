// The web and phone build's stand-in for node:fs/promises (vite.web.config.ts aliases it here),
// so the desktop's document code (main/layerDocument.ts and friends) runs unchanged in a browser.
// Files live in memory and are written through to IndexedDB; only the calls that code makes are
// here, with Node's error codes, since it checks them (ENOENT, EEXIST).

import path from './path'

interface FileEntry {
  kind: 'file'
  data: Uint8Array
  mtimeMs: number
}

interface DirEntry {
  kind: 'dir'
  mtimeMs: number
}

type Entry = FileEntry | DirEntry

const DB_NAME = 'verdandi-files'
const STORE = 'entries'

const entries = new Map<string, Entry>([['/', { kind: 'dir', mtimeMs: 0 }]])
let lastTime = 0
let db: IDBDatabase | null = null
let pending: Promise<void> = Promise.resolve()
const listeners = new Set<(paths: string[]) => void>()

/** Strictly increasing, so two saves in one millisecond still look different to the mtime checks. */
function now(): number {
  lastTime = Math.max(Date.now(), lastTime + 1)
  return lastTime
}

function normal(target: string): string {
  const resolved = path.resolve('/', String(target))
  return resolved.length > 1 && resolved.endsWith('/') ? resolved.slice(0, -1) : resolved
}

export class FsError extends Error {
  readonly code: string
  readonly path: string
  constructor(code: string, syscall: string, target: string) {
    super(`${code}: ${syscall} '${target}'`)
    this.code = code
    this.path = target
  }
}

const fail = (code: string, syscall: string, target: string): never => {
  throw new FsError(code, syscall, target)
}

function persist(changed: Map<string, Entry | null>) {
  if (!db || !changed.size) return
  const database = db
  pending = pending.then(() => new Promise<void>((resolve) => {
    const transaction = database.transaction(STORE, 'readwrite')
    const store = transaction.objectStore(STORE)
    for (const [key, entry] of changed) {
      if (entry) store.put(entry, key)
      else store.delete(key)
    }
    transaction.oncomplete = () => resolve()
    transaction.onerror = () => {
      console.error('Could not save to this device', transaction.error)
      resolve()
    }
  }))
  const paths = [...changed.keys()]
  for (const listener of listeners) listener(paths)
}

function set(target: string, entry: Entry) {
  entries.set(target, entry)
  persist(new Map([[target, entry]]))
}

function parentOf(target: string, syscall: string): DirEntry {
  const parent = entries.get(path.dirname(target))
  if (!parent) return fail('ENOENT', syscall, target)
  if (parent.kind !== 'dir') return fail('ENOTDIR', syscall, target)
  return parent
}

function childrenOf(target: string): string[] {
  const prefix = target === '/' ? '/' : `${target}/`
  return [...entries.keys()].filter((key) => key !== target && key.startsWith(prefix) && !key.slice(prefix.length).includes('/'))
}

function descendantsOf(target: string): string[] {
  const prefix = target === '/' ? '/' : `${target}/`
  return [...entries.keys()].filter((key) => key.startsWith(prefix))
}

const encoder = new TextEncoder()
const decoder = new TextDecoder('utf-8', { ignoreBOM: true })

type Encoding = string | null | undefined
type Options = Encoding | { encoding?: Encoding; flag?: string; recursive?: boolean; force?: boolean; withFileTypes?: boolean }
const encodingOf = (options?: Options): Encoding => (typeof options === 'string' || options === null || options === undefined ? options : options.encoding)

// ---------------------------------------------------------------------------
// Opening and watching

/** Loads the files kept on this device. Call before anything reads. */
export async function openStore(name = DB_NAME): Promise<void> {
  if (typeof indexedDB === 'undefined') return
  db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(name, 1)
    request.onupgradeneeded = () => request.result.createObjectStore(STORE)
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
  const database = db
  await new Promise<void>((resolve, reject) => {
    const request = database.transaction(STORE).objectStore(STORE).openCursor()
    request.onsuccess = () => {
      const cursor = request.result
      if (!cursor) return resolve()
      const entry = cursor.value as Entry
      entries.set(String(cursor.key), entry)
      lastTime = Math.max(lastTime, entry.mtimeMs)
      cursor.continue()
    }
    request.onerror = () => reject(request.error)
  })
}

/** Resolves once everything written so far is in IndexedDB. */
export function flush(): Promise<void> {
  return pending
}

/** Called with the paths of every change, for watchers. */
export function watch(listener: (paths: string[]) => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** Forgets every file (tests, and "remove from this device"). */
export async function clearStore(): Promise<void> {
  entries.clear()
  entries.set('/', { kind: 'dir', mtimeMs: 0 })
  if (!db) return
  const database = db
  await new Promise<void>((resolve) => {
    const transaction = database.transaction(STORE, 'readwrite')
    transaction.objectStore(STORE).clear()
    transaction.oncomplete = () => resolve()
    transaction.onerror = () => resolve()
  })
}

/** The names in a folder, without waiting: the store is in memory. Empty if it isn't a folder. */
export function listSync(target: string): string[] {
  const key = normal(target)
  return entries.get(key)?.kind === 'dir' ? childrenOf(key).map((child) => path.basename(child)).toSorted() : []
}

/** A file's bytes and time, without waiting (image URLs are made synchronously). */
export function peekFile(target: string): { data: Uint8Array; mtimeMs: number } | null {
  const entry = entries.get(normal(target))
  return entry?.kind === 'file' ? { data: entry.data, mtimeMs: entry.mtimeMs } : null
}

// ---------------------------------------------------------------------------
// node:fs/promises

class Stats {
  readonly size: number
  readonly mtimeMs: number
  readonly mtime: Date
  private readonly entry: Entry
  constructor(entry: Entry) {
    this.entry = entry
    this.size = entry.kind === 'file' ? entry.data.byteLength : 0
    this.mtimeMs = entry.mtimeMs
    this.mtime = new Date(entry.mtimeMs)
  }
  isFile() {
    return this.entry.kind === 'file'
  }
  isDirectory() {
    return this.entry.kind === 'dir'
  }
}

class Dirent {
  readonly name: string
  readonly parentPath: string
  private readonly entry: Entry
  constructor(name: string, parentPath: string, entry: Entry) {
    this.name = name
    this.parentPath = parentPath
    this.entry = entry
  }
  isFile() {
    return this.entry.kind === 'file'
  }
  isDirectory() {
    return this.entry.kind === 'dir'
  }
  isSymbolicLink() {
    return false
  }
}

export async function stat(target: string): Promise<Stats> {
  const key = normal(target)
  const entry = entries.get(key)
  if (!entry) return fail('ENOENT', 'stat', key)
  return new Stats(entry)
}

export const lstat = stat

export async function access(target: string): Promise<void> {
  const key = normal(target)
  if (!entries.has(key)) fail('ENOENT', 'access', key)
}

export async function readFile(target: string, options?: Options): Promise<string | Uint8Array> {
  const key = normal(target)
  const entry = entries.get(key)
  if (!entry) return fail('ENOENT', 'open', key)
  if (entry.kind === 'dir') return fail('EISDIR', 'read', key)
  return encodingOf(options) ? decoder.decode(entry.data) : entry.data.slice()
}

export async function writeFile(target: string, data: string | Uint8Array, options?: Options): Promise<void> {
  const key = normal(target)
  parentOf(key, 'open')
  const existing = entries.get(key)
  if (existing?.kind === 'dir') fail('EISDIR', 'open', key)
  if (existing && typeof options === 'object' && options?.flag === 'wx') fail('EEXIST', 'open', key)
  set(key, { kind: 'file', data: typeof data === 'string' ? encoder.encode(data) : new Uint8Array(data), mtimeMs: now() })
}

export async function appendFile(target: string, data: string | Uint8Array): Promise<void> {
  const key = normal(target)
  const existing = entries.get(key)
  const before = existing?.kind === 'file' ? existing.data : new Uint8Array()
  const more = typeof data === 'string' ? encoder.encode(data) : data
  const joined = new Uint8Array(before.length + more.length)
  joined.set(before)
  joined.set(more, before.length)
  await writeFile(key, joined)
}

export async function mkdir(target: string, options?: Options): Promise<string | undefined> {
  const key = normal(target)
  const recursive = typeof options === 'object' && options?.recursive === true
  const existing = entries.get(key)
  if (existing) {
    if (recursive && existing.kind === 'dir') return undefined
    return fail('EEXIST', 'mkdir', key)
  }
  if (!recursive) {
    parentOf(key, 'mkdir')
    set(key, { kind: 'dir', mtimeMs: now() })
    return key
  }
  const made: string[] = []
  for (let current = key; !entries.has(current); current = path.dirname(current)) made.unshift(current)
  const changed = new Map<string, Entry>()
  for (const dir of made) {
    const parent = entries.get(path.dirname(dir))
    if (parent?.kind !== 'dir') fail('ENOTDIR', 'mkdir', dir)
    const entry: DirEntry = { kind: 'dir', mtimeMs: now() }
    entries.set(dir, entry)
    changed.set(dir, entry)
  }
  persist(changed)
  return made[0]
}

export async function readdir(target: string, options?: Options): Promise<string[] | Dirent[]> {
  const key = normal(target)
  const entry = entries.get(key)
  if (!entry) return fail('ENOENT', 'scandir', key)
  if (entry.kind !== 'dir') return fail('ENOTDIR', 'scandir', key)
  const children = childrenOf(key).toSorted()
  if (typeof options === 'object' && options?.withFileTypes) return children.map((child) => new Dirent(path.basename(child), key, entries.get(child)!))
  return children.map((child) => path.basename(child))
}

export async function rename(from: string, to: string): Promise<void> {
  const source = normal(from)
  const target = normal(to)
  const entry = entries.get(source)
  if (!entry) return fail('ENOENT', 'rename', source)
  if (source === target) return
  parentOf(target, 'rename')
  const existing = entries.get(target)
  if (existing?.kind === 'dir' && (entry.kind !== 'dir' || childrenOf(target).length)) fail('EPERM', 'rename', target)
  if (entry.kind === 'dir' && (target + '/').startsWith(source + '/')) fail('EINVAL', 'rename', target)
  const changed = new Map<string, Entry | null>()
  const moving = entry.kind === 'dir' ? [source, ...descendantsOf(source)] : [source]
  // Ancestors sort first, so the folder lands before what's in it.
  for (const key of moving.toSorted()) {
    const moved = entries.get(key)!
    const destination = target + key.slice(source.length)
    entries.delete(key)
    changed.set(key, null)
    entries.set(destination, moved)
    changed.set(destination, moved)
  }
  persist(changed)
}

export async function rm(target: string, options?: Options): Promise<void> {
  const key = normal(target)
  const entry = entries.get(key)
  const force = typeof options === 'object' && options?.force === true
  if (!entry) return force ? undefined : fail('ENOENT', 'rm', key)
  if (entry.kind === 'dir' && !(typeof options === 'object' && options?.recursive)) fail('ERR_FS_EISDIR', 'rm', key)
  if (key === '/') fail('EPERM', 'rm', key)
  const changed = new Map<string, Entry | null>()
  for (const removed of entry.kind === 'dir' ? [key, ...descendantsOf(key)] : [key]) {
    entries.delete(removed)
    changed.set(removed, null)
  }
  persist(changed)
}

export async function rmdir(target: string): Promise<void> {
  const key = normal(target)
  if (childrenOf(key).length) fail('ENOTEMPTY', 'rmdir', key)
  await rm(key, { recursive: true })
}

export async function unlink(target: string): Promise<void> {
  const key = normal(target)
  const entry = entries.get(key)
  if (!entry) return fail('ENOENT', 'unlink', key)
  if (entry.kind === 'dir') return fail('EPERM', 'unlink', key)
  await rm(key)
}

export const constants = { F_OK: 0, R_OK: 4, W_OK: 2, X_OK: 1, COPYFILE_EXCL: 1, COPYFILE_FICLONE: 2, COPYFILE_FICLONE_FORCE: 4 }

export async function copyFile(from: string, to: string, mode = 0): Promise<void> {
  const source = normal(from)
  const entry = entries.get(source)
  if (!entry) return fail('ENOENT', 'copyfile', source)
  if (entry.kind === 'dir') return fail('EISDIR', 'copyfile', source)
  await writeFile(to, entry.data, mode & constants.COPYFILE_EXCL ? { flag: 'wx' } : undefined)
}

export default { access, appendFile, constants, copyFile, lstat, mkdir, readdir, readFile, rename, rm, rmdir, stat, unlink, writeFile }
