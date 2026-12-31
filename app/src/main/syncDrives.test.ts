import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { MemoryRemote } from '@norn-apps/git-sync'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import type { SyncConflict } from '../shared/sync'
import { DesktopSync, type DesktopSyncOptions } from './syncService'

const remote = new MemoryRemote()
const connected = vi.fn()
vi.mock('@norn-apps/git-sync', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@norn-apps/git-sync')>()),
  startSignIn: async () => ({ url: 'https://drive.test/allow', finish: async (code: string, back?: string) => `token for ${code}${back ? ` at ${back}` : ''}` }),
  remoteFor: () => remote,
  connectDrive: async (kind: 'dropbox', client: object, token: string, folder: string) => {
    connected(kind, client, token, folder)
    return { config: { host: kind, origin: 'https://drive.test', path: folder, client }, remote, info: { ...(await remote.info()), host: kind } }
  },
}))
vi.mock('@norn-apps/git-sync/loopback', () => ({
  signInThroughBrowser: async ({ url, open }: { url: string; open: (url: string) => Promise<void> }) => {
    await open(url)
    return { code: 'google-code', redirectUri: 'http://127.0.0.1:1/' }
  },
}))

let scratch: string
let sync: DesktopSync
let options: DesktopSyncOptions
const openPage = vi.fn(async () => {})
beforeEach(async () => {
  scratch = await mkdtemp(path.join(tmpdir(), 'verdandi-drives-'))
  await mkdir(path.join(scratch, 'work', 'Essays'), { recursive: true })
  await writeFile(path.join(scratch, 'work', 'Essays', 'One.md'), 'one\n')
  vi.stubEnv('VITE_DROPBOX_KEY', 'key')
  options = {
    userData: scratch,
    cipher: { available: () => true, encrypt: (plain) => Buffer.from([...plain].toReversed().join('')), decrypt: (bytes) => [...bytes.toString()].toReversed().join('') },
    roots: () => [path.join(scratch, 'work', 'Essays')],
    addRoots: () => {},
    trash: (target) => rm(target),
    openPage,
    send: () => {},
  }
  sync = new DesktopSync(options)
})
afterEach(async () => {
  sync.stop()
  vi.unstubAllEnvs()
  vi.clearAllMocks()
  await rm(scratch, { recursive: true, force: true })
})

/** Connecting starts a second sync by itself; the state once it's done. */
const settled = () => vi.waitFor(async () => {
  const state = await sync.state()
  expect(state.status.state).toBe('idle')
  return state
})

it('connects to Dropbox with the code its page shows', async () => {
  expect(await sync.signIn('dropbox', null)).toEqual({ codeFrom: 'https://drive.test/allow' })
  expect(openPage).toHaveBeenCalledWith('https://drive.test/allow')
  await sync.finishSignIn('abc')
  const state = await settled()
  expect(connected).toHaveBeenCalledWith('dropbox', { id: 'key' }, 'token for abc', 'Verdandi')
  expect(state).toMatchObject({ status: { state: 'idle' }, repo: { host: 'dropbox' } })
  expect(await remote.files()).toEqual({ 'Essays/One.md': 'one\n' })
  // The sign-in is stored encrypted.
  expect(await readFile(path.join(scratch, 'sync.json'), 'utf8')).not.toContain('token for')
  await expect(sync.finishSignIn('abc')).rejects.toThrow('again')
})

it('says so when the build isn’t registered with a drive, and checks the folder before the browser opens', async () => {
  expect(sync.drives()).toEqual({ dropbox: 'ready', googledrive: 'unregistered' })
  await expect(sync.signIn('googledrive', null)).rejects.toThrow('registered')
  await mkdir(path.join(scratch, 'work', 'Private'))
  await expect(sync.signIn('dropbox', null)).rejects.toThrow('“Private”')
  expect(openPage).not.toHaveBeenCalled()
})

it('connects to Google Drive as soon as the browser is done', async () => {
  vi.stubEnv('VITE_GOOGLE_CLIENT_ID', 'id')
  vi.stubEnv('VITE_GOOGLE_CLIENT_SECRET', 'not-secret')
  const result = await sync.signIn('googledrive', null)
  await settled()
  expect(result).toMatchObject({ state: { repo: { host: 'googledrive' } } })
  expect(connected).toHaveBeenCalledWith('googledrive', { id: 'id', secret: 'not-secret' }, 'token for google-code at http://127.0.0.1:1/', 'Verdandi')
})

it('stays connected when it meets settings from before, and keeps their conflicts through disconnecting', async () => {
  const conflict: SyncConflict = { id: '1', path: 'Essays/One.md', line: 1, kind: 'edit', ours: 'one\n', theirs: 'won\n', at: '2026-12-30T10:00:00.000Z' }
  // As earlier versions wrote it: the conflicts inside `saved`, and nothing beside it.
  await writeFile(path.join(scratch, 'sync.json'), JSON.stringify({
    folder: path.join(scratch, 'work'),
    saved: {
      config: { host: 'dropbox', origin: 'https://drive.test', path: 'Verdandi', client: { id: 'key' } },
      branch: 'main',
      repo: { host: 'dropbox', name: 'Verdandi', webUrl: 'https://drive.test', isPrivate: true },
      base: { commit: null, files: {} },
      lastSynced: '2026-12-30T10:00:00.000Z',
      conflicts: [conflict],
    },
    token: Buffer.from('nekot').toString('base64'),
  }))
  sync = new DesktopSync(options)
  expect(await sync.state()).toMatchObject({ status: { state: 'idle' }, repo: { name: 'Verdandi' }, folder: path.join(scratch, 'work'), conflicts: [conflict] })
  await sync.now()
  await sync.disconnect()

  const later = new DesktopSync(options)
  expect(await later.state()).toMatchObject({ status: { state: 'off' }, repo: null, conflicts: [conflict] })
  expect((await later.dismiss(null)).conflicts).toEqual([])
  expect((await new DesktopSync(options).state()).conflicts).toEqual([])
})
