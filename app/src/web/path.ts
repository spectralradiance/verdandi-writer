// node:path for the web build: POSIX rules, since the phone's files live under "/".

function normalizeArray(parts: string[], absolute: boolean): string[] {
  const out: string[] = []
  for (const part of parts) {
    if (!part || part === '.') continue
    if (part === '..') {
      if (out.length && out.at(-1) !== '..') out.pop()
      else if (!absolute) out.push('..')
    } else out.push(part)
  }
  return out
}

function normalize(target: string): string {
  if (!target) return '.'
  const absolute = target.startsWith('/')
  const trailing = target.endsWith('/')
  let joined = normalizeArray(target.split('/'), absolute).join('/')
  if (!joined && !absolute) joined = '.'
  if (joined && trailing) joined += '/'
  return (absolute ? '/' : '') + joined
}

function join(...parts: string[]): string {
  const joined = parts.filter((part) => part !== '').join('/')
  return joined ? normalize(joined) : '.'
}

function resolve(...parts: string[]): string {
  let resolved = ''
  for (let i = parts.length - 1; i >= 0 && !resolved.startsWith('/'); i--) {
    const part = parts[i]
    if (part) resolved = resolved ? `${part}/${resolved}` : part
  }
  if (!resolved.startsWith('/')) resolved = `/${resolved}`
  const out = normalize(resolved)
  return out.length > 1 && out.endsWith('/') ? out.slice(0, -1) : out
}

function dirname(target: string): string {
  if (!target) return '.'
  const trimmed = target.length > 1 ? target.replace(/\/+$/, '') : target
  const index = trimmed.lastIndexOf('/')
  if (index === -1) return '.'
  if (index === 0) return '/'
  return trimmed.slice(0, index)
}

function basename(target: string, ext?: string): string {
  const trimmed = target.length > 1 ? target.replace(/\/+$/, '') : target
  const base = trimmed.slice(trimmed.lastIndexOf('/') + 1)
  return ext && base.endsWith(ext) && base !== ext ? base.slice(0, -ext.length) : base
}

function extname(target: string): string {
  const base = basename(target)
  const index = base.lastIndexOf('.')
  return index <= 0 ? '' : base.slice(index)
}

function relative(from: string, to: string): string {
  const a = resolve(from).split('/').filter(Boolean)
  const b = resolve(to).split('/').filter(Boolean)
  let common = 0
  while (common < a.length && common < b.length && a[common] === b[common]) common++
  return [...Array(a.length - common).fill('..'), ...b.slice(common)].join('/')
}

function isAbsolute(target: string): boolean {
  return target.startsWith('/')
}

function parse(target: string) {
  const root = target.startsWith('/') ? '/' : ''
  const base = basename(target)
  const ext = extname(target)
  const dir = dirname(target)
  return { root, dir: dir === '.' ? '' : dir, base, ext, name: ext ? base.slice(0, -ext.length) : base }
}

function format(parts: { dir?: string; root?: string; base?: string; name?: string; ext?: string }): string {
  const dir = parts.dir || parts.root || ''
  const base = parts.base || `${parts.name ?? ''}${parts.ext ?? ''}`
  return dir ? (dir.endsWith('/') ? dir + base : `${dir}/${base}`) : base
}

const posix = { sep: '/', delimiter: ':', normalize, join, resolve, dirname, basename, extname, relative, isAbsolute, parse, format }
const path = { ...posix, posix, win32: posix }

export { basename, dirname, extname, format, isAbsolute, join, normalize, parse, relative, resolve }
export const sep = '/'
export const delimiter = ':'
export { posix }
export default path
