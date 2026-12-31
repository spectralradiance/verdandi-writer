import {
  connect,
  connectDrive,
  type LocalFiles,
  mergeText,
  remoteFor,
  sync,
  SyncController as Controller,
  type SyncSaved,
  type SyncSnapshot as Snapshot,
  type SyncStore as Store,
} from '@norn-apps/git-sync'

export { LocalChangedError, type SyncSaved, type SyncStatus, tokenHelp } from '@norn-apps/git-sync'

// Sync of the workspace (PLAN.md Phase 7), through a Git repository or a folder in Dropbox or
// Google Drive, which the package treats alike. One repository holds the workspace folders as
// its top-level folders; desktop syncs the folder that holds them, the phone keeps its own copy.
// Both go through the host's API (@norn-apps/git-sync), so there is never a .git folder to
// trip up Google Drive or another sync tool. Files merge line by line; where both sides edited
// the same lines, this device's lines stay in the file and the others go to the conflicts list.
// The controller that runs it is the package's, shared with Urdr Reader; here is what's Verdandi's.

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

export type SyncController = Controller<SyncConflict>
export type SyncStore = Store<SyncConflict>
export type SyncSnapshot = Snapshot<SyncConflict>

/** The conflicts an earlier version kept with the connection, where disconnecting lost them. */
export const earlierConflicts = (saved: SyncSaved | null): SyncConflict[] =>
  (saved as { conflicts?: SyncConflict[] } | null)?.conflicts ?? []

export interface SyncControllerOptions {
  store: SyncStore
  local: LocalFiles
  /** Names this device in commit messages, e.g. "desktop" or "phone". */
  device: string
  /** Told the paths sync wrote here, so open documents reload. */
  onPulled?: (paths: string[]) => void
}

/**
 * Keeps the workspace and the repository in step. The platform decides when to call
 * `syncNow` (launch, focus, a timer) and calls `schedule` after the user saves.
 */
export function createSyncController({ store, local, device, onPulled }: SyncControllerOptions): SyncController {
  return new Controller<SyncConflict>({
    store,
    hosts: { connect, connectDrive, remoteFor },
    sync: (run) => {
      let count = 0
      return sync<SyncConflict>({
        ...run,
        include: isSyncedPath,
        local,
        message: `Sync from Verdandi (${device})`,
        merge: ({ path, base, ours, theirs }) => {
          const { content, conflicts = [] } = mergeText(base, ours, theirs)
          const at = new Date().toISOString()
          return { content, conflicts: conflicts.map((conflict) => ({ id: `${at}-${count++}`, path, at, ...conflict })) }
        },
      })
    },
    onSynced: ({ pulled, merged }) => {
      const written = [...pulled, ...merged.map((entry) => entry.path)]
      if (written.length) onPulled?.(written)
    },
  })
}

/** Takes one conflict off the list, or all of them. */
export const dismissConflict = (controller: SyncController, id: string | null): Promise<void> =>
  controller.dismissConflicts((conflict) => id === null || conflict.id === id)
