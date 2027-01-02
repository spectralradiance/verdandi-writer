import { stat } from 'node:fs/promises'
import path from 'node:path'

import type { Schema, Tool } from '@norn-apps/ai-core'

import { layerNamesOf } from '../shared/layers'
import { countWords, extractHeadings } from '../shared/text'
import { isInside } from './fileService'
import { isFolderDocument, readDocument } from './layerDocument'
import { NotesIndex } from './notesIndex'
import { sensitiveReason } from './sensitive'
import type { Settings } from './settings'

/** Letters to a part, so that one doesn't take up all a model can hold. */
const PART = 12_000
const PASSAGES = 12
const PASSAGE_CHARS = 700

const text = (description: string) => ({ type: 'string', description }) as const
const input = (properties: Schema['properties'], ...required: string[]): Schema => ({ type: 'object', properties, required })
const json = (value: unknown) => JSON.stringify(value, null, 1)
/** Verdandi opens it from this, if it's in the workspace; see launchPaths.ts. */
const linkTo = (file: string) => `norn://verdandi/${encodeURIComponent(file)}`
const nameOf = (file: string) => path.basename(file).replace(/\.(?:md|markdown|txt)$/i, '')

/**
 * What an assistant outside Verdandi can look up in the workspace. Nothing here changes anything.
 * Files that look like they hold passwords or card numbers are as if they weren't there. That goes for
 * those let in to "Ask my notes" too, which is always answered on this computer; this may not be. The
 * folders chosen for that aren't looked in either, unless they're in the workspace.
 */
export function verdandiTools(settings: () => Pick<Settings, 'workspaceRoots'>): Tool[] {
  // In memory, so that no second copy of what the user writes is left on the disk.
  const index = new NotesIndex(':memory:')

  const open = async () => {
    const { workspaceRoots: roots } = settings()
    await index.sync(roots, [])
    const { files, leftOut } = index.listed()
    /** A file of a document folder stands for the document. */
    const documents = new Map<string, string>()
    await Promise.all(files.map(async (file) => {
      const folder = path.dirname(file)
      documents.set(file, await isFolderDocument(folder) ? folder : file)
    }))
    // One file with a password in it keeps the whole document back, as it's read as one.
    const kept = new Set<string>()
    await Promise.all(leftOut.map(async (file) => {
      kept.add(file)
      if (await isFolderDocument(path.dirname(file))) kept.add(path.dirname(file))
    }))
    const all = [...new Set(documents.values())].filter((document) => !kept.has(document))
    return { roots, documents, all }
  }
  const folderOf = (roots: readonly string[], file: string) => {
    const root = roots.find((candidate) => isInside(candidate, file))
    return root ? [path.basename(root), ...path.relative(root, path.dirname(file)).split(path.sep)].filter(Boolean).join('/') : undefined
  }

  return [
    {
      name: 'search',
      description: 'Finds passages in the user’s own drafts and notes with these words in them, best first.',
      input: input({ words: text('One or a few words') }, 'words'),
      run: async ({ words }) => {
        const { roots, documents, all } = await open()
        const shown = new Set(all)
        const { passages, total } = index.search(String(words), 'words', [...roots], 60)
        const found = passages.flatMap((passage) => {
          const document = documents.get(passage.path)
          return document && shown.has(document) ? [{ ...passage, document }] : []
        })
        return {
          summary: `Looked in Verdandi for “${words}”`,
          content: json({
            found: total - (passages.length - found.length),
            passages: found.slice(0, PASSAGES).map(({ document, text: passage }) => ({
              link: linkTo(document),
              document: nameOf(document),
              folder: folderOf(roots, document),
              passage: passage.length > PASSAGE_CHARS ? `${passage.slice(0, PASSAGE_CHARS)}…` : passage,
            })),
          }),
        }
      },
    },
    {
      name: 'list_documents',
      description: 'The documents in the user’s workspace, the latest changed first: where they left off writing. For where the user left off, read the newest one next, and say what it stops at.',
      input: input({
        folder: text('Only those in a folder with this name'),
        limit: { type: 'integer', minimum: 1, maximum: 200, description: '40 unless given' },
      }),
      run: async ({ folder, limit = 40 }) => {
        const { roots, all } = await open()
        const wanted = folder === undefined ? null : String(folder).trim().toLowerCase()
        const dated = await Promise.all(all.map(async (document) => {
          const main = path.join(document, `${path.basename(document)}.md`)
          const info = await stat(main).catch(() => stat(document)).catch(() => null)
          return { document, changed: info?.mtimeMs ?? 0, folder: folderOf(roots, document) }
        }))
        const found = dated
          .filter((one) => !wanted || one.folder?.toLowerCase().split('/').includes(wanted))
          .sort((a, b) => b.changed - a.changed)
        return {
          summary: 'Looked through the documents in Verdandi',
          content: json({
            found: found.length,
            documents: found.slice(0, limit as number).map(({ document, changed, folder: inside }) => ({
              link: linkTo(document),
              document: nameOf(document),
              folder: inside,
              changed: new Date(changed).toLocaleDateString('sv'),
            })),
          }),
        }
      },
    },
    {
      name: 'read_document',
      description: 'A document of the user’s: its headings, and its text with the notes kept in it, a part at a time.',
      input: input({
        document: text('Its name'),
        folder: text('The folder it’s in, if there are several with the name'),
        part: { type: 'integer', minimum: 1, description: '1 unless given' },
      }, 'document'),
      run: async ({ document, folder, part = 1 }) => {
        const { roots, all } = await open()
        const name = nameOf(String(document).trim()).toLowerCase()
        const same = all.filter((file) => nameOf(file).toLowerCase() === name)
        const near = same.length ? same : all.filter((file) => name && nameOf(file).toLowerCase().includes(name))
        const inside = folder === undefined ? near : near.filter((file) => folderOf(roots, file)?.toLowerCase() === String(folder).trim().toLowerCase())
        if (inside.length !== 1) {
          throw new Error(near.length
            ? `There are ${near.length} documents like that. Say which folder: ${near.slice(0, 10).map((file) => `“${nameOf(file)}” in “${folderOf(roots, file)}”`).join(', ')}.`
            : `There’s no document “${document}” in Verdandi. Look for it with search first.`)
        }
        const [file] = inside
        const read = await readDocument(file)
        if (sensitiveReason(read.text)) throw new Error('This one is kept private.')
        const layers = layerNamesOf(read) ?? undefined
        const parts = Math.max(1, Math.ceil(read.text.length / PART))
        if ((part as number) > parts) throw new Error(`It has only ${parts} parts.`)
        const from = ((part as number) - 1) * PART
        return {
          summary: `Read “${nameOf(file)}”`,
          content: json({
            link: linkTo(file),
            document: nameOf(file),
            folder: folderOf(roots, file),
            words: countWords(read.text),
            headings: extractHeadings(read.text, layers).slice(0, 80).map((heading) => heading.text),
            part,
            parts,
            text: read.text.slice(from, from + PART),
          }),
        }
      },
    },
  ]
}
