import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { MemoryRemote, type Remote } from '@norn-apps/git-sync'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { createSyncController, dismissConflict, isSyncedPath, type SyncConflict, type SyncSaved, type SyncStore } from '../shared/sync'
import { folderFiles, syncedFolders } from './syncFolder'

// git-sync's connect() would ask a real host; these tests hand the controller a MemoryRemote.
let remote: MemoryRemote
vi.mock('@norn-apps/git-sync', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@norn-apps/git-sync')>()
  return {
    ...actual,
    remoteFor: (): Remote => remote,
    connect: async () => ({
      config: { host: 'github', origin: 'https://github.com', path: 'me/writing' },
      remote,
      info: { host: 'github', name: 'me/writing', webUrl: 'https://github.com/me/writing', defaultBranch: 'main', canPush: true, isPrivate: true },
    }),
  }
})

/** Folders that fail to list, as on a drive that dropped out partway. */
const unlistable = new Set<string>()
vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs/promises')>()
  const readdir = (async (target: string, ...rest: []) => {
    if (unlistable.has(target)) throw Object.assign(new Error(`EIO: i/o error, scandir '${target}'`), { code: 'EIO' })
    return actual.readdir(target, ...rest)
  }) as typeof actual.readdir
  return { ...actual, default: { ...actual, readdir }, readdir }
})

class MemoryStore implements SyncStore {
  saved: SyncSaved | null = null
  token: string | null = null
  conflicts: SyncConflict[] = []
  async load() {
    return this.saved && structuredClone(this.saved)
  }
  async save(saved: SyncSaved | null) {
    this.saved = saved && structuredClone(saved)
  }
  async loadToken() {
    return this.token
  }
  async saveToken(token: string | null) {
    this.token = token
  }
  async loadConflicts() {
    return this.conflicts
  }
  async saveConflicts(conflicts: SyncConflict[]) {
    this.conflicts = conflicts
  }
}

const MAIN = `---
verdandi: document
layers: [notes]
---

## One

first

## Two

second

## Three

third
`

let scratch: string
beforeEach(async () => {
  remote = new MemoryRemote()
  scratch = await mkdtemp(path.join(tmpdir(), 'verdandi-sync-'))
})
afterEach(async () => {
  await rm(scratch, { recursive: true, force: true })
})

async function device(name: string) {
  const root = path.join(scratch, name)
  await mkdir(root, { recursive: true })
  const pulled: string[] = []
  const controller = createSyncController({ store: new MemoryStore(), local: folderFiles(root), device: name, onPulled: (paths) => pulled.push(...paths) })
  const file = (relative: string) => path.join(root, ...relative.split('/'))
  return {
    root,
    controller,
    pulled,
    read: (relative: string) => readFile(file(relative), 'utf8').catch(() => null),
    write: async (relative: string, text: string) => {
      await mkdir(path.dirname(file(relative)), { recursive: true })
      await writeFile(file(relative), text, 'utf8')
    },
  }
}

describe('isSyncedPath', () => {
  it('takes text files inside the workspace folders', () => {
    expect(isSyncedPath('Lighthouse/Lighthouse.md')).toBe(true)
    expect(isSyncedPath('Lighthouse/Lighthouse - Notes.md')).toBe(true)
    expect(isSyncedPath('Lighthouse/attachments/seed.svg')).toBe(true)
    expect(isSyncedPath('Lighthouse/.verdandi/views.yaml')).toBe(true)
    expect(isSyncedPath('Essays/Drafts/On Time.md')).toBe(true)
  })

  it('leaves out files beside the folders, hidden folders, binaries and conversion leftovers', () => {
    expect(isSyncedPath('.build-manifest.json')).toBe(false)
    expect(isSyncedPath('README.md')).toBe(false)
    expect(isSyncedPath('.obsidian/app.md')).toBe(false)
    expect(isSyncedPath('Lighthouse/.obsidian/workspace.yaml')).toBe(false)
    expect(isSyncedPath('Lighthouse/attachments/photo.png')).toBe(false)
    expect(isSyncedPath('Lighthouse/.verdandi/converted/One.md')).toBe(false)
    expect(isSyncedPath('Lighthouse/.verdandi/original/Lighthouse.md')).toBe(false)
    expect(isSyncedPath('.verdandi/views.yaml')).toBe(false)
  })
})

describe('SyncController with folders on disk', () => {
  it('pushes the desktop folder, pulls it on the phone, and merges edits to different sections', async () => {
    const desk = await device('desk')
    const phone = await device('phone')
    await desk.write('Doc/Doc.md', MAIN)
    await desk.write('Doc/attachments/seed.svg', '<svg/>')
    await desk.write('.build-manifest.json', '{}')

    await desk.controller.connect('https://github.com/me/writing', 'token')
    expect(desk.controller.getSnapshot().status.state).toBe('idle')
    expect([...remote.branches.keys()]).toEqual(['main'])

    await phone.controller.connect('https://github.com/me/writing', 'token')
    expect(await phone.read('Doc/Doc.md')).toBe(MAIN)
    expect(await phone.read('Doc/attachments/seed.svg')).toBe('<svg/>')
    expect(await phone.read('.build-manifest.json')).toBeNull()
    expect(phone.pulled.toSorted()).toEqual(['Doc/Doc.md', 'Doc/attachments/seed.svg'])

    await desk.write('Doc/Doc.md', MAIN.replace('first', 'first, from the desk'))
    await phone.write('Doc/Doc.md', MAIN.replace('third', 'third, from the phone'))
    await phone.write('Doc/Doc - Notes.md', '## Two\n\nA note made on the phone.\n')
    await desk.controller.syncNow()
    await phone.controller.syncNow()
    await desk.controller.syncNow()

    const merged = MAIN.replace('first', 'first, from the desk').replace('third', 'third, from the phone')
    expect(await desk.read('Doc/Doc.md')).toBe(merged)
    expect(await phone.read('Doc/Doc.md')).toBe(merged)
    expect(await desk.read('Doc/Doc - Notes.md')).toBe('## Two\n\nA note made on the phone.\n')
    expect(desk.controller.getSnapshot().conflicts).toEqual([])
  })

  it('keeps this device’s lines when both edit the same lines, and lists the other’s', async () => {
    const desk = await device('desk')
    const phone = await device('phone')
    await desk.write('Doc/Doc.md', MAIN)
    await desk.controller.connect('url', 'token')
    await phone.controller.connect('url', 'token')

    await desk.write('Doc/Doc.md', MAIN.replace('second', 'second, the desk’s way'))
    await phone.write('Doc/Doc.md', MAIN.replace('second', 'second, the phone’s way'))
    await desk.controller.syncNow()
    await phone.controller.syncNow()

    expect(await phone.read('Doc/Doc.md')).toBe(MAIN.replace('second', 'second, the phone’s way'))
    const [conflict] = phone.controller.getSnapshot().conflicts
    expect(conflict).toMatchObject({ path: 'Doc/Doc.md', kind: 'edit', ours: 'second, the phone’s way\n', theirs: 'second, the desk’s way\n' })

    // The phone's version went up; the desk takes it on its next sync.
    await desk.controller.syncNow()
    expect(await desk.read('Doc/Doc.md')).toBe(MAIN.replace('second', 'second, the phone’s way'))

    await phone.controller.disconnect()
    expect(phone.controller.getSnapshot().conflicts).toEqual([conflict])
    await dismissConflict(phone.controller, conflict.id)
    expect(phone.controller.getSnapshot().conflicts).toEqual([])
  })

  it('removes files deleted on the other device', async () => {
    const desk = await device('desk')
    const phone = await device('phone')
    await desk.write('Doc/Doc.md', MAIN)
    await desk.write('Doc/Doc - Old.md', '## One\n\nold\n')
    await desk.controller.connect('url', 'token')
    await phone.controller.connect('url', 'token')

    await rm(path.join(desk.root, 'Doc', 'Doc - Old.md'))
    await desk.controller.syncNow()
    await phone.controller.syncNow()
    expect(await phone.read('Doc/Doc - Old.md')).toBeNull()
    expect(await phone.read('Doc/Doc.md')).toBe(MAIN)
  })

  it('deletes nothing when the synced folder is missing, and carries on when it is back', async () => {
    const desk = await device('desk')
    await desk.write('Doc/Doc.md', MAIN)
    await desk.controller.connect('url', 'token')
    vi.spyOn(console, 'error').mockImplementation(() => {})

    // A drive that isn't mounted, say.
    await rename(desk.root, `${desk.root} away`)
    await desk.controller.syncNow()
    expect(desk.controller.getSnapshot().status).toMatchObject({ state: 'error', needsReconnect: false })
    expect(await remote.files()).toEqual({ 'Doc/Doc.md': MAIN })

    await rename(`${desk.root} away`, desk.root)
    await desk.controller.syncNow()
    expect(desk.controller.getSnapshot().status.state).toBe('idle')
    expect(await desk.read('Doc/Doc.md')).toBe(MAIN)
  })

  it('deletes nothing when the synced folder is there but empty', async () => {
    const desk = await device('desk')
    await desk.write('Doc/Doc.md', MAIN)
    await desk.controller.connect('url', 'token')
    vi.spyOn(console, 'error').mockImplementation(() => {})

    await rm(path.join(desk.root, 'Doc'), { recursive: true })
    await desk.controller.syncNow()
    expect(desk.controller.getSnapshot().status).toMatchObject({ state: 'error', needsReconnect: false })
    expect(await remote.files()).toEqual({ 'Doc/Doc.md': MAIN })
  })

  it('stops when a folder inside can’t be listed, rather than taking its files for deleted', async () => {
    const desk = await device('desk')
    await desk.write('Doc/Doc.md', MAIN)
    await desk.write('Other/Other.md', MAIN)
    unlistable.add(path.join(desk.root, 'Doc'))
    try {
      await expect(folderFiles(desk.root).read()).rejects.toThrow(/Doc can’t be read/)
    } finally {
      unlistable.clear()
    }
  })

  it('writes nothing when a file is saved while syncing, and tries again', async () => {
    const desk = await device('desk')
    const phone = await device('phone')
    await desk.write('Doc/Doc.md', MAIN)
    await desk.controller.connect('url', 'token')
    await phone.controller.connect('url', 'token')
    await desk.write('Doc/Doc.md', MAIN.replace('first', 'desk'))
    await desk.controller.syncNow()

    // A save lands on the phone after sync has read the folder.
    const local = folderFiles(phone.root)
    const files = await local.read()
    await phone.write('Doc/Doc.md', MAIN.replace('third', 'saved just now'))
    await expect(local.apply([{ path: 'Doc/Doc.md', content: files.get('Doc/Doc.md')! }])).rejects.toThrow(/changed while syncing/)
    expect(await phone.read('Doc/Doc.md')).toBe(MAIN.replace('third', 'saved just now'))

    // The controller retries on its own; the next sync merges both.
    await phone.controller.syncNow()
    expect(await phone.read('Doc/Doc.md')).toBe(MAIN.replace('first', 'desk').replace('third', 'saved just now'))
  })

  it('reports a lost token as needing to reconnect', async () => {
    const desk = await device('desk')
    await desk.write('Doc/Doc.md', MAIN)
    await desk.controller.connect('url', 'token')
    const { AuthError } = await import('@norn-apps/git-sync')
    vi.spyOn(remote, 'head').mockRejectedValueOnce(new AuthError('Bad credentials'))
    vi.spyOn(console, 'error').mockImplementation(() => {})
    await desk.controller.syncNow()
    expect(desk.controller.getSnapshot().status).toMatchObject({ state: 'error', needsReconnect: true })
  })

  it('lists the workspace folders under the synced folder', async () => {
    const desk = await device('desk')
    await desk.write('One/One.md', MAIN)
    await desk.write('Two/Two.md', MAIN)
    await desk.write('.build-manifest.json', '{}')
    await mkdir(path.join(desk.root, '.git'))
    expect((await syncedFolders(desk.root)).map((folder) => path.basename(folder)).toSorted()).toEqual(['One', 'Two'])
  })
})
