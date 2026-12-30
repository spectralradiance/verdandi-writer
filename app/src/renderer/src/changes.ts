import { folderName } from '../../shared/format'
import { dirname, joinPath, samePath } from '../../shared/paths'

type Listener = (paths: string[]) => void

const listeners = new Set<Listener>()
let unsubscribe: (() => void) | null = null

/**
 * One IPC subscription for disk changes, fanned out to however many folder
 * nodes and editor panes are listening.
 */
export function onDiskChange(listener: Listener): () => void {
  listeners.add(listener)
  unsubscribe ??= window.verdandi.files.onChanged((paths) => {
    for (const current of [...listeners]) current(paths)
  })
  return () => {
    listeners.delete(listener)
    if (listeners.size === 0 && unsubscribe) {
      unsubscribe()
      unsubscribe = null
    }
  }
}

/** Tells the listeners of a change made here, without waiting for the disk watcher. */
export function announceChange(paths: string[]): void {
  for (const current of [...listeners]) current(paths)
}

/** Whether a batch of changed paths affects the listing of `folder`. */
export function touchesFolder(paths: string[], folder: string): boolean {
  return paths.some((path) => samePath(path, folder) || samePath(dirname(path), folder))
}

/** Whether a batch of changed paths has the main file of the document folder `folder`. */
export function touchesMainFile(paths: string[], folder: string): boolean {
  return paths.some((path) => samePath(path, joinPath(folder, `${folderName(folder)}.md`)))
}

/** Whether a batch of changed paths affects the document at `file`: the file, or any file in a document folder. */
export function touchesFile(paths: string[], file: string): boolean {
  return paths.some((path) => samePath(path, file) || samePath(path, dirname(file)) || samePath(dirname(path), file))
}
