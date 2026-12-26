import { existsSync } from 'node:fs'
import { DatabaseSync, type StatementSync } from 'node:sqlite'

import type { DictionaryEntry, DictionarySearchResult, DictionarySense } from '../shared/ipc'
import type { WordFilters } from '../shared/wordQuestion'

/**
 * Read-only access to the Wiktionary database built by the prototype's
 * setup-wiktionary script (entries + entries_fts). Uses Node's built-in
 * SQLite, so there is no native module to rebuild for Electron.
 */

interface EntryRow {
  id: number
  word: string
  pos: string | null
  etymology: string | null
  data: string
}

interface EntryData {
  senses?: DictionarySense[]
  ipa?: string[]
  synonyms?: string[]
  antonyms?: string[]
  derived?: string[]
  related?: string[]
}

/** Spellings to try, exactly, so the lookup can use the case-sensitive word index. */
export function lookupVariants(word: string): string[] {
  const trimmed = word.normalize('NFC').trim().replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '')
  if (!trimmed) return []
  const lower = trimmed.toLocaleLowerCase()
  const capitalized = lower.charAt(0).toLocaleUpperCase() + lower.slice(1)
  return [...new Set([trimmed, lower, capitalized])]
}

/** FTS5 prefix query from free text: every token must prefix-match. */
export function prefixQuery(text: string): string {
  return text.normalize('NFKC').match(/[\p{L}\p{N}_]+/gu)?.map((token) => `"${token}"*`).join(' ') ?? ''
}

const unique = (values: string[] | undefined) =>
  [...new Set((values ?? []).filter((value) => value && !value.startsWith(':') && !value.includes('Category:')))]

export function toEntry(row: EntryRow): DictionaryEntry {
  let data: EntryData = {}
  try {
    data = JSON.parse(row.data) as EntryData
  } catch {
    // keep the empty entry rather than failing the whole lookup
  }
  const self = (value: string) => value.toLocaleLowerCase() !== row.word.toLocaleLowerCase()
  return {
    id: row.id,
    word: row.word,
    pos: row.pos,
    etymology: row.etymology,
    senses: data.senses ?? [],
    ipa: data.ipa ?? [],
    synonyms: unique(data.synonyms).filter(self),
    antonyms: unique(data.antonyms).filter(self),
    derived: unique(data.derived).filter(self),
    related: unique(data.related).filter(self),
  }
}

export interface GlossRow {
  id: number
  word: string
  pos: string | null
  /** The first few senses, separated by " | ". */
  gloss: string
}

/** The most entries one question reads, so a broad one can't hold up the app. */
const GLOSS_LIMIT = 3000

export class Dictionary {
  private readonly db: DatabaseSync
  private readonly lookupStatement: StatementSync
  private readonly searchStatement: StatementSync
  /** Columns of entries_fts, whose third is the senses' text: databases from the prototype's script name them differently and have no pos. */
  private readonly ftsColumns: string[]

  constructor(path: string) {
    if (!existsSync(path)) throw new Error(`Dictionary not found at ${path}`)
    this.db = new DatabaseSync(path, { readOnly: true })
    this.lookupStatement = this.db.prepare(
      'SELECT id, word, pos, etymology, data FROM entries WHERE word IN (?, ?, ?) ORDER BY id',
    )
    this.searchStatement = this.db.prepare(`
      SELECT entries.word AS word, entries.pos AS pos, snippet(entries_fts, 2, '', '', ' … ', 14) AS gloss
      FROM entries_fts JOIN entries ON entries.id = entries_fts.rowid
      WHERE entries_fts MATCH ?
      ORDER BY CASE WHEN entries.word LIKE ? ESCAPE '\\' THEN length(entries.word) ELSE 1000 END, bm25(entries_fts), length(entries.word)
      LIMIT ?
    `)
    this.ftsColumns = (this.db.prepare('PRAGMA table_info(entries_fts)').all() as unknown as { name: string }[]).map((column) => column.name)
  }

  lookup(word: string): DictionaryEntry[] {
    const variants = lookupVariants(word)
    if (variants.length === 0) return []
    const [first, second = first, third = first] = variants
    return (this.lookupStatement.all(first, second, third) as unknown as EntryRow[]).map(toEntry)
  }

  search(text: string, limit = 20): DictionarySearchResult[] {
    const query = prefixQuery(text)
    if (!query) return []
    const like = `${text.trim().replace(/[\\%_]/g, '\\$&')}%`
    const bounded = Math.min(Math.max(Math.trunc(limit), 1), 100)
    const rows = this.searchStatement.all(query, like, bounded) as unknown as DictionarySearchResult[]
    // One row per word/part of speech; FTS returns every sense row.
    const seen = new Set<string>()
    return rows.filter((row) => {
      const key = `${row.word}|${row.pos}`
      if (seen.has(key)) return false
      seen.add(key)
      return true
    })
  }

  /**
   * Entries by part of speech, words in their definitions (any of `forms`) and spelling, in the
   * order they were added to Wiktionary, which puts common words early. The index narrows them
   * down; callers still check each row. `cut` means there were more than were read.
   */
  findGlosses({ pos, forms, filters }: { pos: string | null; forms: string[]; filters: WordFilters }): { rows: GlossRow[]; cut: boolean } {
    const gloss = this.ftsColumns[2]
    const quote = (text: string) => `"${text.replace(/"/g, '""')}"`
    const inPos = pos && this.ftsColumns.includes('pos') ? `pos : ${quote(pos)}` : null
    const values: (string | number)[] = []
    // Ids first, from the indexes alone, then the few rows they lead to: reading each entry to test it takes seconds.
    let ids: string
    if (forms.length > 0) {
      const starts = filters.starts && /^[\p{L}\p{N}]+$/u.test(filters.starts) ? `word : ^ ${quote(filters.starts)} *` : null
      ids = 'SELECT rowid AS id FROM entries_fts WHERE entries_fts MATCH ?'
      values.push([starts, `${gloss} : (${forms.map(quote).join(' OR ')})`, inPos].filter(Boolean).join(' AND '))
    } else {
      const like = (text: string) => text.replace(/[\\%_]/g, '\\$&')
      const spelling: string[] = []
      if (filters.starts) spelling.push(`${like(filters.starts)}%`)
      if (filters.ends) spelling.push(`%${like(filters.ends)}`)
      if (filters.contains) spelling.push(`%${like(filters.contains)}%`)
      const tests = spelling.map(() => "word LIKE ? ESCAPE '\\'")
      if (filters.letters) tests.push('length(word) = ?')
      ids = `SELECT id FROM entries WHERE ${tests.join(' AND ') || '1'}`
      values.push(...spelling, ...(filters.letters ? [filters.letters] : []))
      if (inPos) {
        ids += ' AND id IN (SELECT rowid FROM entries_fts WHERE entries_fts MATCH ?)'
        values.push(inPos)
      }
    }
    if (pos && !inPos) {
      ids = `SELECT id FROM entries WHERE pos = ? AND id IN (${ids})`
      values.unshift(pos)
    }
    const rows = this.db.prepare(`
      WITH found AS MATERIALIZED (SELECT id FROM (${ids}) ORDER BY id LIMIT ${GLOSS_LIMIT})
      SELECT found.id AS id, entries.word AS word, entries.pos AS pos, entries_fts.${gloss} AS gloss
      FROM found CROSS JOIN entries ON entries.id = found.id CROSS JOIN entries_fts ON entries_fts.rowid = found.id
      ORDER BY found.id
    `).all(...values) as unknown as GlossRow[]
    return { rows, cut: rows.length === GLOSS_LIMIT }
  }

  close(): void {
    this.db.close()
  }
}
