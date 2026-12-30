import { movedPath } from '../../shared/paths'
import { readPref, writePref } from './prefs'

/** What is kept for each document under its lower-cased path: how it is shown, its session, callouts and terms. */
const BY_DOCUMENT = ['view:', 'session:', 'keptCallouts:', 'terms:']

/** Keeps a document's own preferences with it when it, or a folder around it, is moved or renamed. */
export function movePrefs(from: string, to: string): void {
  let names: string[]
  try {
    names = Object.keys(window.localStorage)
  } catch {
    return
  }
  const moves = names.flatMap((name) => {
    const key = name.replace(/^verdandi\./, '')
    const kind = BY_DOCUMENT.find((prefix) => name !== key && key.startsWith(prefix))
    if (!kind) return []
    const next = kind + movedPath(key.slice(kind.length), from, to).toLowerCase()
    return next === key ? [] : [{ key, next, value: readPref(key) }]
  })
  for (const { key } of moves) writePref(key, null)
  for (const { next, value } of moves) writePref(next, value)
}
