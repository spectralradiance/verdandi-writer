import { readdir, readFile, stat } from 'node:fs/promises'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'

import { type NotesMode, type NotesPassage, type NotesResults, normalizeText } from '../shared/notesAsk'
import { STOPWORDS } from '../shared/readability'
import { isInside, isTextFileName } from './fileService'
import { type Chunk, matchQuery } from './searchIndex'
import { sensitiveReason } from './sensitive'
import { BinaryFileError, decodeText } from './textFile'

const SKIPPED_DIRECTORIES = new Set(['node_modules', '__pycache__'])
const MAX_FILE_BYTES = 20 * 1024 * 1024
/** Short paragraphs are kept with the ones after them until a passage is about this long. */
const PASSAGE_CHARS = 500
const MAX_PASSAGE_CHARS = 3000
const COUNTED = 2000
/** Raise when passages or the sensitive-file rules change, so the index is built afresh. */
const INDEX_VERSION = 1

const QUESTION_WORDS = new Set((
  'what when where which who whom whose why how did does do is are was were have has had can could would should will my me mine '
  + 'about say said says tell show find search look note notes write wrote written writing think thought anything something everything mention mentioned idea ideas summarize summarise summary quote quotes'
).split(' '))

/** Cuts a paragraph too long for one passage, at a line or sentence end where there is one. */
function cutLong(chunk: Chunk): Chunk[] {
  const parts: Chunk[] = []
  let { line, text } = chunk
  while (text.length > MAX_PASSAGE_CHARS) {
    const window = text.slice(0, MAX_PASSAGE_CHARS)
    const half = MAX_PASSAGE_CHARS / 2
    const at = [window.lastIndexOf('\n') + 1, window.lastIndexOf('. ') + 2, window.lastIndexOf(' ') + 1].find((end) => end > half) ?? MAX_PASSAGE_CHARS
    const part = text.slice(0, at)
    parts.push({ line, text: part.trimEnd() })
    line += part.split('\n').length - 1
    text = text.slice(at)
  }
  if (text.trim()) parts.push({ line, text: text.trimEnd() })
  return parts
}

/** The text as passages: whole paragraphs, short ones together, a new one at each heading. Nothing is reworded. */
export function passagesOf(text: string): Chunk[] {
  const passages: Chunk[] = []
  const lines = text.split('\n')
  let start = -1
  let end = -1
  let size = 0
  const flush = () => {
    if (start >= 0) passages.push(...cutLong({ line: start + 1, text: lines.slice(start, end + 1).join('\n').trimEnd() }))
    start = -1
    size = 0
  }
  lines.forEach((line, index) => {
    const blank = !line.trim()
    if (blank ? size >= PASSAGE_CHARS : /^#{1,6}\s/.test(line)) flush()
    if (blank) return
    if (start < 0) start = index
    end = index
    size += line.length
  })
  flush()
  return passages
}

/** The words of a question worth searching for; all of them when nothing else is left. */
export function questionWords(question: string): string[] {
  const words = question.normalize('NFKC').toLowerCase().match(/[\p{L}\p{N}_]+/gu) ?? []
  const kept = words.filter((word) => word.length > 1 && !STOPWORDS.has(word) && !QUESTION_WORDS.has(word))
  return [...new Set(kept.length ? kept : words)]
}

interface Row { id: number; path: string; line: number; text: string }

/**
 * The index behind "Ask my notes", in its own file (<userData>/notes.db), apart
 * from the workspace's search.db: the chat's agent, which may run on a cloud
 * model, never sees these folders. Files that look like they hold passwords are
 * listed but none of their text is stored.
 */
export class NotesIndex {
  private readonly db: DatabaseSync
  private syncing: Promise<void> = Promise.resolve()
  progress: { done: number; total: number } | null = null

  constructor(file: string) {
    this.db = new DatabaseSync(file)
    const version = (this.db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version
    if (version !== INDEX_VERSION) {
      this.db.exec(`DROP TABLE IF EXISTS files; DROP TABLE IF EXISTS passages; DROP TABLE IF EXISTS words; PRAGMA user_version = ${INDEX_VERSION};`)
    }
    // secure_delete: text taken out of the index is overwritten, not left in the file.
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA secure_delete = ON;
      CREATE TABLE IF NOT EXISTS files (path TEXT PRIMARY KEY, mtime REAL NOT NULL, size INTEGER NOT NULL, skipped TEXT, sensitive INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE IF NOT EXISTS passages (id INTEGER PRIMARY KEY, path TEXT NOT NULL, line INTEGER NOT NULL, text TEXT NOT NULL, plain TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS passages_path ON passages (path);
      CREATE VIRTUAL TABLE IF NOT EXISTS words USING fts5(text, tokenize = 'porter unicode61 remove_diacritics 2');
    `)
  }

  counts(): { files: number; skipped: { path: string; reason: string; sensitive: boolean }[] } {
    const files = (this.db.prepare('SELECT count(*) AS n FROM files WHERE skipped IS NULL').get() as { n: number }).n
    const skipped = this.db.prepare('SELECT path, skipped AS reason, sensitive FROM files WHERE skipped IS NOT NULL ORDER BY path')
      .all() as { path: string; reason: string; sensitive: number }[]
    return { files, skipped: skipped.map((file) => ({ ...file, sensitive: file.sensitive === 1 })) }
  }

  /** Every file with its passages here, and every one left out because of what it seems to hold. */
  listed(): { files: string[]; leftOut: string[] } {
    const paths = (where: string) => (this.db.prepare(`SELECT path FROM files WHERE ${where} ORDER BY path`).all() as { path: string }[]).map((file) => file.path)
    return { files: paths('skipped IS NULL'), leftOut: paths('skipped IS NOT NULL AND sensitive = 1') }
  }

  /** Brings the index in line with the folders: only new and changed files are read, and what is gone is dropped. */
  sync(folders: string[], allowed: string[], onProgress?: () => void): Promise<void> {
    this.syncing = this.syncing.catch(() => {}).then(() => this.runSync(folders, new Set(allowed), onProgress))
    return this.syncing
  }

  private async runSync(folders: string[], allowed: Set<string>, onProgress?: () => void): Promise<void> {
    const found = new Map<string, { mtime: number; size: number }>()
    const unreadable: string[] = []
    for (const folder of folders) await walk(folder, found, unreadable)
    const known = new Map((this.db.prepare('SELECT path, mtime, size, sensitive, skipped FROM files').all() as
      { path: string; mtime: number; size: number; sensitive: number; skipped: string | null }[]).map((file) => [file.path, file]))
    for (const file of known.keys()) {
      // A folder that can't be read just now (Drive still starting, say) keeps what is indexed.
      const kept = folders.some((folder) => isInside(folder, file)) && unreadable.some((folder) => isInside(folder, file))
      if (!found.has(file) && !kept) this.remove(file)
    }
    const stale = [...found].filter(([file, info]) => {
      const row = known.get(file)
      return !row || row.mtime !== info.mtime || row.size !== info.size
        || (row.sensitive === 1 && (row.skipped === null) !== allowed.has(file))
    })
    try {
      for (const [index, [file, info]] of stale.entries()) {
        if (index % 20 === 0) {
          this.progress = { done: index, total: stale.length }
          onProgress?.()
          await new Promise((resolve) => setImmediate(resolve))
        }
        await this.add(file, info, allowed.has(file))
      }
    } finally {
      this.progress = null
      onProgress?.()
    }
  }

  private async add(file: string, info: { mtime: number; size: number }, allowed: boolean): Promise<void> {
    let passages: Chunk[] = []
    let skipped: string | null = null
    let sensitive = false
    if (info.size > MAX_FILE_BYTES) skipped = 'too large'
    else {
      try {
        const { text } = decodeText(await readFile(file))
        const reason = sensitiveReason(text)
        sensitive = reason !== null
        if (reason && !allowed) skipped = reason
        else passages = passagesOf(text)
      } catch (error) {
        skipped = error instanceof BinaryFileError ? 'not a text file' : 'could not be read'
        if (skipped === 'could not be read') info = { ...info, mtime: -1 } // tried again next time
      }
    }
    this.db.exec('BEGIN')
    try {
      this.remove(file)
      const passage = this.db.prepare('INSERT INTO passages (path, line, text, plain) VALUES (?, ?, ?, ?)')
      const words = this.db.prepare('INSERT INTO words (rowid, text) VALUES (?, ?)')
      for (const { line, text } of passages) words.run(passage.run(file, line, text, normalizeText(text)).lastInsertRowid, text)
      this.db.prepare('INSERT INTO files (path, mtime, size, skipped, sensitive) VALUES (?, ?, ?, ?, ?)')
        .run(file, info.mtime, info.size, skipped, sensitive ? 1 : 0)
      this.db.exec('COMMIT')
    } catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    }
  }

  private remove(file: string): void {
    this.db.prepare('DELETE FROM words WHERE rowid IN (SELECT id FROM passages WHERE path = ?)').run(file)
    this.db.prepare('DELETE FROM passages WHERE path = ?').run(file)
    this.db.prepare('DELETE FROM files WHERE path = ?').run(file)
  }

  search(query: string, mode: NotesMode, folders: string[], limit = 60): NotesResults {
    const rows = mode === 'exact' ? this.exact(query) : this.words(query)
    const seen = new Set<string>()
    const passages: NotesPassage[] = []
    let total = 0
    for (const row of rows) {
      if (!folders.some((folder) => isInside(folder, row.path))) continue
      // The same passage kept in several files is one passage.
      const same = normalizeText(row.text)
      if (seen.has(same)) continue
      seen.add(same)
      total += 1
      if (passages.length < limit) passages.push({ id: row.id, path: row.path, line: row.line, text: row.text })
    }
    return { passages, total, capped: mode === 'words' && rows.length >= COUNTED }
  }

  /** The string as typed, anywhere, even inside a word; only case, spacing and the shape of quotes and dashes are ignored. */
  private exact(query: string): Row[] {
    const wanted = normalizeText(query)
    if (!wanted) return []
    const rows = this.db.prepare('SELECT id, path, line, text, plain FROM passages WHERE instr(plain, ?) > 0 ORDER BY path, line')
      .all(wanted) as unknown as (Row & { plain: string })[]
    const weight = (plain: string) => (plain.split(wanted).length - 1) / Math.sqrt(plain.length + 200)
    return rows.map((row) => ({ row, weight: weight(row.plain) })).sort((a, b) => b.weight - a.weight).map(({ row }) => row)
  }

  /** Passages with every word first, then those with some of them, best match first in each. */
  private words(query: string): Row[] {
    const words = questionWords(query)
    if (!words.length) return []
    const find = this.db.prepare(`
      SELECT p.id, p.path, p.line, p.text FROM words JOIN passages p ON p.id = words.rowid
      WHERE words MATCH ? ORDER BY bm25(words) LIMIT ${COUNTED}
    `)
    const quoted = words.map((word) => matchQuery(word).replace(/\*$/, ''))
    const every = find.all(quoted.join(' AND ')) as unknown as Row[]
    if (words.length === 1) return every
    const ids = new Set(every.map((row) => row.id))
    const some = (find.all(quoted.join(' OR ')) as unknown as Row[]).filter((row) => !ids.has(row.id))
    return [...every, ...some].slice(0, COUNTED)
  }

  passages(ids: number[]): NotesPassage[] {
    const get = this.db.prepare('SELECT id, path, line, text FROM passages WHERE id = ?')
    return ids.map((id) => get.get(id) as unknown as NotesPassage | undefined).filter((passage) => passage !== undefined)
  }

  /** The passages just before and after one, from the same file. */
  around(id: number, reach = 2): NotesPassage[] {
    return this.db.prepare(`
      SELECT id, path, line, text FROM passages
      WHERE path = (SELECT path FROM passages WHERE id = ?1) AND id BETWEEN ?1 - ?2 AND ?1 + ?2 ORDER BY id
    `).all(id, reach) as unknown as NotesPassage[]
  }

  close(): void {
    this.db.close()
  }
}

async function walk(directory: string, found: Map<string, { mtime: number; size: number }>, unreadable: string[]): Promise<void> {
  let entries
  try {
    entries = await readdir(directory, { withFileTypes: true })
  } catch {
    unreadable.push(directory)
    return
  }
  await Promise.all(entries.map(async (entry) => {
    if (entry.name.startsWith('.') || SKIPPED_DIRECTORIES.has(entry.name)) return
    const full = path.join(directory, entry.name)
    if (entry.isDirectory()) await walk(full, found, unreadable)
    else if (entry.isFile() && isTextFileName(entry.name)) {
      const info = await stat(full).catch(() => null)
      if (info) found.set(full, { mtime: info.mtimeMs, size: info.size })
      else unreadable.push(full)
    }
  }))
}
