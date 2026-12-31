import { mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'

import type { LocalFiles } from '@norn-apps/git-sync'

import { isSyncedPath, LocalChangedError } from '../shared/sync'

// The files of a synced folder, for @norn-apps/git-sync (shared/sync.ts). Desktop points it at
// the folder that holds the workspace folders; the phone build runs the same code over its
// own file store (the web build swaps node:fs for it).

const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })

/** The file's text, or null when it is not UTF-8 (an old cp1252 note), which sync leaves alone. */
function decode(bytes: Uint8Array): string | null {
  try {
    return utf8.decode(bytes)
  } catch {
    return null
  }
}

export interface FolderFilesOptions {
  /** Removes a file; desktop moves it to the Recycle Bin. Defaults to deleting it. */
  remove?: (target: string) => Promise<void>
}

/**
 * Reads every synced file under `root` (paths relative to it, with `/`), and writes what sync
 * pulled. A file that changed on disk after `read` (a save in Verdandi, an edit in Obsidian or
 * Drive) makes `apply` write nothing and throw LocalChangedError, so the next sync merges it.
 *
 * A folder that can't be listed (a drive that isn't mounted, say) makes `read` throw: sync would
 * take the files missing from it for deleted ones, and delete them everywhere.
 */
export function folderFiles(root: string, options: FolderFilesOptions = {}): LocalFiles {
  let seen = new Map<string, string>()
  const remove = options.remove ?? ((target: string) => rm(target, { force: true }))
  const absolute = (relative: string) => path.join(root, ...relative.split('/'))

  async function current(relative: string): Promise<string | null> {
    const bytes = await readFile(absolute(relative)).catch(() => null)
    return bytes ? decode(bytes) : null
  }

  return {
    async read() {
      const files = new Map<string, string>()
      async function walk(directory: string, prefix: string): Promise<void> {
        const entries = await readdir(directory, { withFileTypes: true }).catch((cause: unknown) => {
          throw new Error(`${directory} can’t be read, so nothing was synced. Check that it is there and its drive is connected.`, { cause })
        })
        for (const entry of entries) {
          const relative = prefix ? `${prefix}/${entry.name}` : entry.name
          if (entry.isDirectory()) {
            // Skip hidden folders other than .verdandi early, so node_modules-sized trees cost nothing.
            if (entry.name.startsWith('.') && entry.name !== '.verdandi') continue
            await walk(path.join(directory, entry.name), relative)
          } else if (entry.isFile() && isSyncedPath(relative)) {
            const text = decode(await readFile(path.join(directory, entry.name)))
            if (text !== null) files.set(relative, text)
          }
        }
      }
      await walk(root, '')
      seen = files
      return new Map(files)
    },

    async apply(changes) {
      for (const change of changes) {
        if ((await current(change.path)) !== (seen.get(change.path) ?? null)) throw new LocalChangedError(`${change.path} changed while syncing.`)
      }
      for (const change of changes) {
        const target = absolute(change.path)
        if (change.content === null) {
          await remove(target)
        } else {
          await mkdir(path.dirname(target), { recursive: true })
          // Written beside the file and renamed over it, so a crash never leaves half a file.
          const temporary = `${target}.sync-${Date.now()}.tmp`
          await writeFile(temporary, change.content, 'utf8')
          await rename(temporary, target)
        }
        if (change.content === null) seen.delete(change.path)
        else seen.set(change.path, change.content)
      }
    },
  }
}

/** The top-level folders under `root` that hold synced files: the workspace folders. */
export async function syncedFolders(root: string): Promise<string[]> {
  const entries = await readdir(root, { withFileTypes: true }).catch(() => [])
  return entries.filter((entry) => entry.isDirectory() && !entry.name.startsWith('.')).map((entry) => path.join(root, entry.name))
}
