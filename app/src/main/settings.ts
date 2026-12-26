import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'

import { type AiConfig, normalizeAiConfig } from '../shared/ai'
import type { NotesFolder } from '../shared/notesAsk'
import { normalizePreferences, type Preferences } from '../shared/preferences'

export interface Settings {
  workspaceRoots: string[]
  /** wiktionary.db chosen by the user or found automatically. */
  dictionaryPath: string | null
  /** Folder of lexicon Markdown files; null means <userData>/lexicon. */
  lexiconDir: string | null
  ai: AiConfig
  /** Base URL for the OpenAI-compatible provider (not secret; its key is stored encrypted). */
  compatBaseUrl: string
  /** Where Ollama listens; empty means its default on this computer. */
  ollamaUrl: string
  /** Appearance and export defaults, from the Settings dialog. */
  preferences: Preferences
  /** "Ask my notes": its folders, the files let in though they look sensitive, and its model (empty: the first found). */
  notes: { folders: NotesFolder[]; allowed: string[]; model: string }
}

function parseNotes(raw: unknown): Settings['notes'] {
  const value = typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>) : {}
  const folders = (Array.isArray(value.folders) ? value.folders as Partial<NotesFolder>[] : [])
    .filter((folder) => folder && typeof folder.path === 'string' && folder.path)
    .map((folder) => ({ path: folder.path as string, on: folder.on !== false }))
  return {
    folders,
    allowed: Array.isArray(value.allowed) ? value.allowed.filter((file): file is string => typeof file === 'string') : [],
    model: typeof value.model === 'string' ? value.model : '',
  }
}

export function parseSettings(raw: unknown): Settings {
  const value = typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>) : {}
  const roots = Array.isArray(value.workspaceRoots)
    ? value.workspaceRoots.filter((root): root is string => typeof root === 'string' && root.length > 0)
    : []
  const optionalPath = (key: string) => (typeof value[key] === 'string' && value[key] ? value[key] as string : null)
  return {
    workspaceRoots: roots,
    dictionaryPath: optionalPath('dictionaryPath'),
    lexiconDir: optionalPath('lexiconDir'),
    ai: normalizeAiConfig(value.ai),
    compatBaseUrl: optionalPath('compatBaseUrl') ?? '',
    ollamaUrl: optionalPath('ollamaUrl') ?? '',
    preferences: normalizePreferences(value.preferences),
    notes: parseNotes(value.notes),
  }
}

/** App settings in <userData>/settings.json, written atomically. */
export class SettingsStore {
  private readonly path: string
  private settings: Settings

  constructor(path: string) {
    this.path = path
    this.settings = this.load()
  }

  get(): Settings {
    return this.settings
  }

  update(patch: Partial<Settings>): Settings {
    this.settings = { ...this.settings, ...patch }
    this.save()
    return this.settings
  }

  private load(): Settings {
    if (!existsSync(this.path)) return parseSettings({})
    try {
      return parseSettings(JSON.parse(readFileSync(this.path, 'utf8')))
    } catch {
      // Keep the unreadable file for inspection instead of overwriting it on the next save.
      renameSync(this.path, `${this.path}.corrupt-${Date.now()}`)
      return parseSettings({})
    }
  }

  private save(): void {
    mkdirSync(dirname(this.path), { recursive: true })
    const temporary = `${this.path}.tmp`
    writeFileSync(temporary, JSON.stringify(this.settings, null, 2), 'utf8')
    renameSync(temporary, this.path)
  }
}
