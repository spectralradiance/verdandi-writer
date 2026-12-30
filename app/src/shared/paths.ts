import { LOCAL_FILE_SCHEME } from './ipc'

// Path helpers usable in the renderer, which has no access to node:path.

export function dirname(path: string): string {
  const index = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'))
  return index <= 0 ? path.slice(0, index + 1) : path.slice(0, index)
}

export function isAbsolutePath(path: string): boolean {
  return /^[a-zA-Z]:[\\/]/.test(path) || path.startsWith('/') || path.startsWith('\\\\')
}

/** Resolve `relative` (as written in Markdown) against a directory, normalizing . and .. segments. */
export function resolvePath(directory: string, relative: string): string {
  const joined = isAbsolutePath(relative) ? relative : `${directory}/${relative}`
  const separator = joined.includes('\\') || /^[a-zA-Z]:/.test(joined) ? '\\' : '/'
  const segments = joined.split(/[\\/]+/)
  const resolved: string[] = []
  for (const segment of segments) {
    if (segment === '.' || (segment === '' && resolved.length > 0)) continue
    if (segment === '..') {
      if (resolved.length > 1) resolved.pop()
      continue
    }
    resolved.push(segment)
  }
  return resolved.join(separator) || separator
}

let fileUrlResolver: ((path: string) => string) | null = null

/** The web build serves images from its own file store instead of the desktop's file scheme. */
export function setLocalFileUrlResolver(resolver: ((path: string) => string) | null): void {
  fileUrlResolver = resolver
}

/** URL for an image inside the workspace; the main process checks it is under a workspace root. */
export function localFileUrl(path: string): string {
  if (fileUrlResolver) return fileUrlResolver(path)
  return `${LOCAL_FILE_SCHEME}://file/${encodeURIComponent(path)}`
}

export function pathFromLocalFileUrl(url: string): string | null {
  const prefix = `${LOCAL_FILE_SCHEME}://file/`
  if (!url.startsWith(prefix)) return null
  try {
    return decodeURIComponent(url.slice(prefix.length))
  } catch {
    return null
  }
}

export function joinPath(directory: string, name: string): string {
  const separator = directory.includes('\\') || /^[a-zA-Z]:/.test(directory) ? '\\' : '/'
  return directory.endsWith(separator) ? directory + name : directory + separator + name
}

/** Path equality as the OS sees it: case-insensitive for Windows paths, ignoring trailing separators. */
export function samePath(left: string, right: string): boolean {
  const normalize = (value: string) => {
    const trimmed = value.replace(/[\\/]+$/, '')
    const windows = /^[a-zA-Z]:/.test(trimmed) || trimmed.includes('\\')
    return windows ? trimmed.replace(/\//g, '\\').toLowerCase() : trimmed
  }
  return normalize(left) === normalize(right)
}

/** The document a file belongs to: its folder for a document folder's main file, else the file itself. */
export function documentPath(path: string): string {
  const folder = dirname(path)
  const name = path.slice(folder.length).replace(/^[\\/]+|[\\/]+$/g, '')
  return /\.md$/i.test(name) && samePath(joinPath(dirname(folder), name.replace(/\.md$/i, '')), folder) ? folder : path.replace(/[\\/]+$/, '')
}

/** Where `path` is once `from`, which is it or a folder around it, has become `to`; unchanged when it is neither. */
export function movedPath(path: string, from: string, to: string): string {
  return isWithin(path, from) ? to + path.slice(from.replace(/[\\/]+$/, '').length) : path
}

/** Whether `path` is `folder` itself or somewhere inside it. */
export function isWithin(path: string, folder: string): boolean {
  if (samePath(path, folder)) return true
  const base = folder.replace(/[\\/]+$/, '')
  return path.length > base.length && /[\\/]/.test(path[base.length]) && samePath(path.slice(0, base.length), base)
}
