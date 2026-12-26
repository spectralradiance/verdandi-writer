import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

import { splitSections } from '../shared/document'
import { sectionId } from '../shared/layerFiles'
import { sectionMarkerLine } from '../shared/text'
import { BackupStore, PathGuard } from './fileService'
import {
  changeLayers, convertFileToFolder, createLayerDocument, isFolderDocument, ORIGINAL_DIR, readLayerDocument, readViews, renameLayerDocument, saveViews, setLayerLocked, setSectionFields,
  undoConversion, writeLayerDocument,
} from './layerDocument'
import { readFolder } from './workspaceService'

const trash = (target: string) => rm(target, { recursive: true, force: true })
const backups = async () => new BackupStore(await mkdtemp(path.join(tmpdir(), 'verdandi-backups-')), new PathGuard(() => [tmpdir()]))

const MAIN = `---
verdandi: document
layers:
  - {name: notes, kind: prose}
  - {name: outline, kind: list}
sections:
  One: {status: draft}
---
# Eras

## One

First.

## Two

Second.
`

/** A document folder written by hand, as docs/FORMAT.md describes. */
async function document(files: Record<string, string> = {}) {
  const parent = await mkdtemp(path.join(tmpdir(), 'verdandi-layers-'))
  const folder = path.join(parent, 'Eras')
  await mkdir(folder)
  const all = { 'Eras.md': MAIN, 'Eras - Notes.md': 'About the book.\n\n## Two\n\nA note on two.\n', ...files }
  for (const [name, text] of Object.entries(all)) await writeFile(path.join(folder, name), text)
  return folder
}

const read = (folder: string, name: string) => readFile(path.join(folder, name), 'utf8')
const mtime = async (folder: string, name: string) => (await stat(path.join(folder, name))).mtimeMs

async function save(folder: string, edit: (text: string) => string) {
  const before = await readLayerDocument(folder)
  const result = await writeLayerDocument(folder, { path: folder, text: edit(before.text), format: before.format, expectedMtimeMs: before.mtimeMs }, await backups())
  if (!result.ok) throw new Error('conflict')
  return result
}

describe('reading a document folder', () => {
  it('shows the main file and its layer files as one text', async () => {
    const folder = await document()
    expect(await isFolderDocument(folder)).toBe(true)
    const doc = await readLayerDocument(folder)
    expect(doc.folder).toBe(true)
    expect(doc.layers?.map((layer) => layer.name)).toEqual(['notes', 'outline'])
    const sections = splitSections(doc.text, ['notes', 'outline'])
    expect(sections.map((section) => section.title)).toEqual([null, 'One', 'Two'])
    expect(sections[0].output).toBe('# Eras')
    expect(sections[0].notes).toBe('About the book.')
    expect(sections[2].layers.notes).toBe('A note on two.')
    expect(doc.fields?.[sectionId('One', 1)]).toEqual({ status: 'draft' })
    expect(doc.strays).toEqual([])
  })

  it('reads layers named with spaces, and layer files the main file does not declare', async () => {
    const main = MAIN.replace('  - {name: outline, kind: list}\n', '  - {name: outline, kind: list}\n  - {name: draft 11-21, kind: prose, file: Eras - Draft 11-21.md}\n')
    const folder = await document({ 'Eras.md': main, 'Eras - Draft 11-21.md': '## One\n\nAn old one.\n', 'Eras - Draft 10-18.md': '## Two\n\nOlder two.\n', 'Elsewhere.md': 'Not a layer.\n' })
    const doc = await readLayerDocument(folder)
    expect(doc.layers?.map((layer) => [layer.name, layer.label])).toEqual([
      ['notes', undefined], ['outline', undefined], ['draft-11-21', 'draft 11-21'], ['draft-10-18', 'Draft 10-18'],
    ])
    const names = doc.layers!.map((layer) => layer.name)
    const sections = splitSections(doc.text, names)
    expect(sections[1].layers['draft-11-21']).toBe('An old one.')
    expect(sections[2].layers['draft-10-18']).toBe('Older two.')
    // Saving the text leaves the main file's layers as written.
    await save(folder, (text) => text.replace('First.', 'First, edited.'))
    expect(await read(folder, 'Eras.md')).toContain('{name: draft 11-21, kind: prose, file: Eras - Draft 11-21.md}')
    expect(await read(folder, 'Eras.md')).not.toContain('10-18')
    expect(await read(folder, 'Eras - Draft 10-18.md')).toBe('## Two\n\nOlder two.\n')
  })

  it('reads a document whose layer files are missing', async () => {
    const parent = await mkdtemp(path.join(tmpdir(), 'verdandi-layers-'))
    const folder = path.join(parent, 'Eras')
    await mkdir(folder)
    await writeFile(path.join(folder, 'Eras.md'), MAIN)
    const doc = await readLayerDocument(folder)
    expect(splitSections(doc.text, ['notes', 'outline']).map((section) => section.title)).toEqual([null, 'One', 'Two'])
  })
})

describe('saving a document folder', () => {
  it('writes only the files whose content changed', async () => {
    const folder = await document({ 'Eras - Notes.md': 'About the book.\n\n\n## Two\nA note on two.\n' })
    const notes = await mtime(folder, 'Eras - Notes.md')
    await save(folder, (text) => text.replace('First.', 'First, and more.'))
    expect(await read(folder, 'Eras.md')).toBe(MAIN.replace('First.', 'First, and more.'))
    // Spaced differently, but with the same content: left alone.
    expect(await mtime(folder, 'Eras - Notes.md')).toBe(notes)
    expect(await readdir(folder)).not.toContain('Eras - Outline.md')
  })

  it('writes a layer file when a layer first has content, in the main file’s order', async () => {
    const folder = await document()
    await save(folder, (text) => text.replace('Second.', 'Second.\n\n::: outline\n- the second\n:::').replace('First.', 'First.\n\n::: notes\nA note on one.\n:::'))
    expect(await read(folder, 'Eras - Outline.md')).toBe('## Two\n\n- the second\n')
    expect(await read(folder, 'Eras - Notes.md')).toBe('About the book.\n\n## One\n\nA note on one.\n\n## Two\n\nA note on two.\n')
    expect(await read(folder, 'Eras.md')).toBe(MAIN)
  })

  it('refuses to save over changes made on disk', async () => {
    const folder = await document()
    const doc = await readLayerDocument(folder)
    await writeFile(path.join(folder, 'Eras - Notes.md'), 'Changed in Obsidian.\n')
    const result = await writeLayerDocument(folder, { path: folder, text: doc.text, format: doc.format, expectedMtimeMs: doc.mtimeMs }, await backups())
    expect(result.ok).toBe(false)
  })

  it('renames a section in every file, its fields following it, and gives the editor its new id', async () => {
    const folder = await document({ 'Eras - Notes.md': '## One\n\nOn one.\n\n## Two\n\nOn two.\n' })
    const result = await save(folder, (text) => text.replace(/<!-- section: One \{[^}]*\} -->/, sectionMarkerLine('Uno', { id: sectionId('One', 1), heading: true })))
    expect(await read(folder, 'Eras.md')).toContain('sections:\n  Uno: {status: draft}\n---\n# Eras\n\n## Uno\n\nFirst.')
    expect(await read(folder, 'Eras - Notes.md')).toBe('## Uno\n\nOn one.\n\n## Two\n\nOn two.\n')
    expect(result.text).toContain(sectionMarkerLine('Uno', { id: sectionId('Uno', 1), heading: true }))
  })

  it('moves, deletes and adds sections, a repeated new name getting a suffix', async () => {
    const folder = await document()
    const result = await save(folder, (text) => {
      const [lead, one, two] = text.split(/\n(?=<!-- section)/)
      return [lead, two, '<!-- section: Two {.heading} -->\nAnother two.', '<!-- section: Three -->\nThird.'].join('\n').replace(one, '')
    })
    const main = await read(folder, 'Eras.md')
    expect(main).not.toContain('One')
    expect(main).toContain('## Two\n\nSecond.\n\n## Two (2)\n\nAnother two.\n\n## Three\n\nThird.\n')
    expect(main).toContain('sections:\n  Three: {heading: false}\n')
    expect(result.text).toContain('<!-- section: Two (2) {')
  })

  it('keeps headings that match no section, and pairs a heading renamed in one file only', async () => {
    const folder = await document({ 'Eras - Notes.md': '## One\n\nOn one.\n\n## Deux\n\nOn two.\n\n## Elsewhere\n\nKept.\n' })
    let doc = await readLayerDocument(folder)
    // Two strays: neither is paired.
    expect(doc.strays).toEqual([{ layer: 'notes', name: 'Deux' }, { layer: 'notes', name: 'Elsewhere' }])
    await save(folder, (text) => text.replace('First.', 'First!'))
    expect(await read(folder, 'Eras - Notes.md')).toBe('## One\n\nOn one.\n\n## Deux\n\nOn two.\n\n## Elsewhere\n\nKept.\n')

    await writeFile(path.join(folder, 'Eras - Notes.md'), '## One\n\nOn one.\n\n## Deux\n\nOn two.\n')
    doc = await readLayerDocument(folder)
    expect(doc.strays).toEqual([])
    expect(splitSections(doc.text, ['notes'])[2].notes).toBe('On two.')
    await save(folder, (text) => text.replace('First!', 'First.'))
    expect(await read(folder, 'Eras - Notes.md')).toBe('## One\n\nOn one.\n\n## Two\n\nOn two.\n')
  })
})

describe('layers, views and names', () => {
  it('adds, renames and deletes layers with their files', async () => {
    const folder = await document()
    const store = await backups()
    await changeLayers(folder, { add: { name: 'research', kind: 'prose', anchored: true } }, store, trash)
    expect(await read(folder, 'Eras.md')).toContain('  - {name: research, kind: prose}\n')
    await changeLayers(folder, { rename: 'notes', to: 'asides' }, store, trash)
    expect(await readdir(folder)).toContain('Eras - Asides.md')
    expect(await read(folder, 'Eras.md')).toContain('  - {name: asides, kind: prose}\n')
    const doc = await readLayerDocument(folder)
    expect(splitSections(doc.text, ['asides'])[0].layers.asides).toBe('About the book.')
    await changeLayers(folder, { remove: 'asides' }, store, trash)
    expect(await readdir(folder)).not.toContain('Eras - Asides.md')
    expect(await read(folder, 'Eras.md')).not.toContain('asides')
  })

  it('locks and unlocks layers in the main file, following a rename and refusing to delete one', async () => {
    const folder = await document({ 'Eras - Draft 10-18.md': '## Two\n\nOlder two.\n' })
    const store = await backups()
    const before = await readLayerDocument(folder)
    expect(before.locked).toEqual([])
    const first = await setLayerLocked(folder, 'output', true, before.mtimeMs, store)
    expect(first.locked).toEqual(['output'])
    const second = await setLayerLocked(folder, 'draft-10-18', true, first.mtimeMs, store)
    expect(await read(folder, 'Eras.md')).toContain('locked-layers: [text, draft-10-18]')
    // Locking a layer found in the folder doesn't declare it, and nothing else in the file changes.
    expect((await read(folder, 'Eras.md')).replace('locked-layers: [text, draft-10-18]\n', '')).toBe(MAIN)
    await expect(setLayerLocked(folder, 'notes', true, before.mtimeMs, store)).rejects.toThrow(/changed on disk/)
    await expect(setLayerLocked(folder, 'missing', true, null, store)).rejects.toThrow(/no layer/)

    await setLayerLocked(folder, 'notes', true, second.mtimeMs, store)
    await expect(changeLayers(folder, { remove: 'notes' }, store, trash)).rejects.toThrow(/locked/)
    await changeLayers(folder, { rename: 'notes', to: 'remarks' }, store, trash)
    expect((await readLayerDocument(folder)).locked).toEqual(['output', 'draft-10-18', 'remarks'])
    // Saving the text keeps the locks.
    await save(folder, (text) => text.replace('A note on two.', 'Another.'))
    expect((await readLayerDocument(folder)).locked).toEqual(['output', 'draft-10-18', 'remarks'])
    for (const layer of ['output', 'draft-10-18', 'remarks']) await setLayerLocked(folder, layer, false, null, store)
    expect(await read(folder, 'Eras.md')).not.toContain('locked-layers')
  })

  it('keeps saved views in .verdandi', async () => {
    const folder = await document()
    expect(await readViews(folder)).toEqual([])
    await saveViews(folder, [{ name: 'Notes', primary: 'notes' }])
    expect((await readViews(folder)).map((view) => [view.name, view.primary])).toEqual([['Notes', 'notes']])
  })

  it('renames the folder, its main file and its layer files together', async () => {
    const folder = await document({ 'Plan.md': '## One\n\n- a\n' })
    await writeFile(path.join(folder, 'Eras.md'), MAIN.replace('kind: list}', 'kind: list, file: Plan.md}'))
    const renamed = await renameLayerDocument(folder, 'Ages')
    expect((await readdir(renamed)).sort()).toEqual(['Ages - Notes.md', 'Ages.md', 'Plan.md'])
  })

  it('creates a document with one section', async () => {
    const parent = await mkdtemp(path.join(tmpdir(), 'verdandi-new-'))
    const folder = await createLayerDocument(parent, 'Book')
    expect(await read(folder, 'Book.md')).toBe('---\nverdandi: document\nlayers:\n  - {name: notes, kind: prose}\nsections:\n  Introduction: {heading: false}\n---\n## Introduction\n')
    const doc = await readLayerDocument(folder)
    expect(doc.text).toBe(sectionMarkerLine('Introduction', { id: sectionId('Introduction', 1), heading: false }))
  })
})

describe('converting a one-file document', () => {
  const SOURCE = '# One\r\nFirst.\r\n\r\n::: notes\r\nA note.\r\n:::\r\n\r\n# Two\r\nSecond.\r\n'

  async function file(name: string, text: string) {
    const parent = await mkdtemp(path.join(tmpdir(), 'verdandi-convert-'))
    const target = path.join(parent, name)
    await writeFile(target, text)
    return { parent, target }
  }

  it('writes the main file and a notes file, keeping the original and its line endings', async () => {
    const { parent, target } = await file('Eras.md', SOURCE)
    const converted = await convertFileToFolder(target)
    expect(converted.folder).toBe(path.join(parent, 'Eras'))
    expect(await readdir(parent)).toEqual(['Eras'])
    expect((await readdir(converted.folder)).sort()).toEqual(['.verdandi', 'Eras - Notes.md', 'Eras.md'])
    expect(await read(converted.folder, 'Eras.md')).toBe('---\r\nverdandi: document\r\nsection-level: 1\r\nlayers:\r\n  - {name: notes, kind: prose}\r\n---\r\n# One\r\n\r\nFirst.\r\n\r\n# Two\r\n\r\nSecond.\r\n')
    expect(await read(converted.folder, 'Eras - Notes.md')).toBe('# One\r\n\r\nA note.\r\n')
    expect(await readFile(converted.original, 'utf8')).toBe(SOURCE)
    expect(splitSections((await readLayerDocument(converted.folder)).text, ['notes'])[0].notes).toBe('A note.')
  })

  it('reads a single title above the chapters as the title', async () => {
    const { target } = await file('Book.md', '# Book\n\nFor M.\n\n## A\ntext\n### Deep\n## B\nmore\n')
    const converted = await convertFileToFolder(target)
    expect(await read(converted.folder, 'Book.md')).toBe('---\nverdandi: document\nlayers:\n  - {name: notes, kind: prose}\n---\n# Book\n\nFor M.\n\n## A\n\ntext\n### Deep\n\n## B\n\nmore\n')
  })

  it('keeps sections named by markers, their headings left out of exports', async () => {
    const { target } = await file('Book.md', '# A\ntext\n\n<!-- section: Scene -->\nmore\n')
    const converted = await convertFileToFolder(target)
    expect(await read(converted.folder, 'Book.md')).toContain('sections:\n  Scene: {heading: false}\n---\n## A\n\ntext\n\n## Scene\n\nmore\n')
  })

  it('picks a free folder name, and undoes the conversion', async () => {
    const { parent, target } = await file('outline', '# A\ntext\n')
    await writeFile(path.join(parent, 'outline 2'), 'taken')
    const converted = await convertFileToFolder(target)
    expect(converted.folder).toBe(path.join(parent, 'outline'))
    expect(await readdir(path.join(converted.folder, ORIGINAL_DIR))).toEqual(['outline'])
    expect(await undoConversion(converted.folder, trash)).toBe(target)
    expect(await readFile(target, 'utf8')).toBe('# A\ntext\n')
  })
})

describe('a layer that is a text of its own', () => {
  const DRAFT = 'Before it all.\n\n## A rough start\n\nOne.\n\n## Two\n\nTwo, roughly.\n\n## Two\n\nAgain.\n'
  const main = MAIN.replace('  - {name: outline, kind: list}\n', '  - {name: outline, kind: list}\n  - {name: draft, kind: prose}\n')
  const files = { 'Eras.md': main, 'Eras - Draft.md': DRAFT }
  const names = ['notes', 'outline', 'draft']
  const unlinked = async () => {
    const folder = await document(files)
    await changeLayers(folder, { change: 'draft', whole: true }, await backups(), trash)
    return folder
  }

  it('is unlinked and linked by the main file alone', async () => {
    const folder = await document(files)
    expect((await readLayerDocument(folder)).strays?.length).toBeGreaterThan(0)
    await changeLayers(folder, { change: 'draft', whole: true }, await backups(), trash)
    expect(await read(folder, 'Eras.md')).toBe(main.replace('{name: draft, kind: prose}', '{name: draft, kind: prose, structure: whole}'))
    expect(await read(folder, 'Eras - Draft.md')).toBe(DRAFT)
    const opened = await readLayerDocument(folder)
    expect(opened.strays).toEqual([])
    expect(opened.layers?.map((layer) => layer.whole)).toEqual([undefined, undefined, true])
    // Changing its kind keeps it unlinked.
    await changeLayers(folder, { change: 'draft', kind: 'list' }, await backups(), trash)
    expect((await readLayerDocument(folder)).layers?.[2]).toMatchObject({ kind: 'list', whole: true })
    await changeLayers(folder, { change: 'draft', kind: 'prose' }, await backups(), trash)
    await changeLayers(folder, { change: 'draft', whole: false }, await backups(), trash)
    expect(await read(folder, 'Eras.md')).toBe(main)
  })

  it('is read in one piece, and the other layers still by section', async () => {
    const sections = splitSections((await readLayerDocument(await unlinked())).text, names)
    expect(sections.map((section) => section.title)).toEqual([null, 'One', 'Two'])
    expect(sections[0].layers.draft).toBe(DRAFT.trim())
    expect(sections[2].layers).toEqual({ notes: 'A note on two.' })
  })

  it('keeps its headings and order through edits, and through changes to the sections', async () => {
    const folder = await unlinked()
    await save(folder, (text) => text.replace('Two, roughly.', 'Two, better.').replace('section: Two ', 'section: Zwei '))
    expect(await read(folder, 'Eras - Draft.md')).toBe(DRAFT.replace('Two, roughly.', 'Two, better.'))
    expect(await read(folder, 'Eras.md')).toContain('## Zwei')
    expect(await read(folder, 'Eras - Notes.md')).toContain('## Zwei')
    const before = await mtime(folder, 'Eras - Draft.md')
    await save(folder, (text) => text.replace('First.', 'First, changed.'))
    expect(await mtime(folder, 'Eras - Draft.md')).toBe(before)
  })

  it('has a place when nothing comes before the first section, and can start empty', async () => {
    const folder = await document({ 'Eras.md': main.replace('# Eras\n\n', '').replace('kind: prose}\nsections', 'kind: prose, structure: whole}\nsections'), 'Eras - Notes.md': '' })
    const opened = await readLayerDocument(folder)
    expect(opened.text.startsWith('\n<!-- section: One')).toBe(true)
    await save(folder, (text) => `::: draft\n## Mine\n\nNew.\n:::${text}`)
    expect(await read(folder, 'Eras - Draft.md')).toBe('## Mine\n\nNew.\n')
  })

  it('takes in a restored version from when it was in sections, losing nothing', async () => {
    const folder = await unlinked()
    const result = await save(folder, (text) => text.replace(/::: draft[\s\S]*?\n:::/, '').replace('First.', 'First.\n\n::: draft\nRough.\n:::'))
    expect(await read(folder, 'Eras - Draft.md')).toBe('## One\n\nRough.\n')
    expect(splitSections(result.text ?? '', names)[0].layers.draft).toBe('## One\n\nRough.')
  })
})

describe('a whole document', () => {
  const WHOLE = '---\nverdandi: document\nstructure: whole\nlayers:\n  - {name: draft, kind: prose}\nsections:\n  Old: {status: draft}\n---\n# Eras\n\n## Finished heading\n\nText.\n'
  const DRAFT = '## A rough start\n\nOne.\n\n## Another\n\nTwo.\n'
  const files = { 'Eras.md': WHOLE, 'Eras - Notes.md': '', 'Eras - Draft.md': DRAFT }

  it('shows each file in full, whatever its headings, and leaves untouched files alone', async () => {
    const folder = await document(files)
    const opened = await readLayerDocument(folder)
    expect(opened.structure).toBe('whole')
    expect(opened.strays).toEqual([])
    expect(opened.orphanFields).toEqual([])
    const sections = splitSections(opened.text, ['draft', 'notes'])
    expect(sections).toHaveLength(1)
    expect(sections[0]).toMatchObject({ title: 'Eras', id: 'whole', output: '# Eras\n\n## Finished heading\n\nText.' })
    expect(sections[0].layers.draft).toBe(DRAFT.trim())
    const result = await save(folder, (text) => text.replace('Text.', 'Text, changed.'))
    expect(result.text).toBeUndefined()
    expect(await read(folder, 'Eras.md')).toBe(WHOLE.replace('Text.', 'Text, changed.'))
    expect(await read(folder, 'Eras - Draft.md')).toBe(DRAFT)
  })

  it('saves a change that only reorders a layer', async () => {
    const folder = await document(files)
    const turned = '## Another\n\nTwo.\n\n## A rough start\n\nOne.'
    await save(folder, (text) => text.replace(DRAFT.trim(), turned))
    expect(await read(folder, 'Eras - Draft.md')).toBe(`${turned}\n`)
  })

  it('switches type by its frontmatter alone, and back', async () => {
    const folder = await document({ 'Eras - Notes.md': '## Two\n\nA note.\n\n## Elsewhere\n\nKept.\n' })
    await changeLayers(folder, { structure: 'whole' }, await backups(), trash)
    expect(await read(folder, 'Eras.md')).toBe(MAIN.replace('verdandi: document\n', 'verdandi: document\n').replace('---\n# Eras', 'structure: whole\n---\n# Eras'))
    expect((await readLayerDocument(folder)).text).toContain('## Elsewhere')
    await changeLayers(folder, { structure: 'sections' }, await backups(), trash)
    expect(await read(folder, 'Eras.md')).toBe(MAIN)
    expect((await readLayerDocument(folder)).strays).toEqual([{ layer: 'notes', name: 'Elsewhere' }])
  })

  it('becomes one article in one step, with its marks at the top, and its files untouched until then', async () => {
    const folder = await document({ 'Eras - Notes.md': '## Two\n\nA note.\n' })
    const store = await backups()
    const before = await readLayerDocument(folder)
    expect(before.trackUnits).toBeUndefined()
    await changeLayers(folder, { article: { lock: 'notes' } }, store, trash)
    const article = MAIN.replace('---\n# Eras', 'structure: whole\nlocked-layers: [notes]\ntrack-units: true\n---\n# Eras')
    expect(await read(folder, 'Eras.md')).toBe(article)
    expect(await read(folder, 'Eras - Notes.md')).toBe('## Two\n\nA note.\n')
    const opened = await readLayerDocument(folder)
    expect(opened).toMatchObject({ trackUnits: true, structure: 'whole', locked: ['notes'], fields: { whole: {} } })

    const marked = await setSectionFields(folder, 'whole', { set: { reading: 'reduce', status: 'done', done: '2027-02-03' }, remove: [] }, opened.mtimeMs, store)
    expect(marked.fields).toEqual({ reading: 'reduce', status: 'done', done: '2027-02-03' })
    expect(await read(folder, 'Eras.md')).toBe(article.replace('track-units: true\n', 'track-units: true\nreading: reduce\nstatus: done\ndone: 2027-02-03\n'))
    // Text saved afterwards keeps the marks.
    await save(folder, (text) => text.replace('First.', 'First, mine.'))
    expect((await readLayerDocument(folder)).fields).toEqual({ whole: { reading: 'reduce', status: 'done', done: '2027-02-03' } })
    // The sidebar's listing has them, and says which of its files are documents.
    await writeFile(path.join(path.dirname(folder), 'Loose.md'), 'A plain file.\n')
    expect(await readFolder(path.dirname(folder))).toEqual({
      folders: [], files: ['Eras', 'Loose.md'], documents: ['Eras'], articles: { Eras: { reading: 'reduce', status: 'done', done: '2027-02-03' } },
    })

    const cleared = await setSectionFields(folder, 'whole', { set: {}, remove: ['reading', 'status', 'done'] }, null, store)
    expect(cleared.fields).toEqual({})
    expect(await read(folder, 'Eras.md')).toBe(article.replace('First.', 'First, mine.'))
  })

  it('changes only an article’s marks, and shows a status of the writer’s own only when tracked', async () => {
    const main = WHOLE.replace('structure: whole\n', 'structure: whole\ntitle: Eras\nstatus: published\n')
    const folder = await document({ ...files, 'Eras.md': main })
    const store = await backups()
    expect((await readLayerDocument(folder)).fields).toEqual({})
    expect((await readFolder(path.dirname(folder))).articles).toBeUndefined()
    await expect(setSectionFields(folder, 'whole', { set: { tags: ['x'] }, remove: [] }, null, store)).rejects.toThrow(/Only an article’s marks/)
    expect(await read(folder, 'Eras.md')).toBe(main)
    await changeLayers(folder, { article: { lock: null } }, store, trash)
    expect(await readLayerDocument(folder)).toMatchObject({ fields: { whole: { status: 'published' } }, locked: [] })
    await expect(changeLayers(folder, { article: { lock: 'nope' } }, store, trash)).rejects.toThrow(/no layer called/)
  })

  it('takes a restored version that had sections as one text, headings and all', async () => {
    const folder = await document(files)
    const result = await save(folder, () => `${sectionMarkerLine('One', { id: 'a1', heading: true })}\nFirst.\n\n::: draft\nRough.\n:::\n${sectionMarkerLine('Two', { id: 'a2', heading: true })}\nSecond.`)
    expect(await read(folder, 'Eras.md')).toContain('---\n## One\n\nFirst.\n\n## Two\n\nSecond.\n')
    expect(await read(folder, 'Eras - Draft.md')).toBe('## One\n\nRough.\n')
    expect(splitSections(result.text ?? '', ['draft', 'notes'])).toHaveLength(1)
  })

  it('takes a restored version from when it was whole back into sections', async () => {
    const folder = await document()
    const result = await save(folder, () => `${sectionMarkerLine('Eras', { id: 'whole' })}\n# Eras\n\n## One\n\nFirst, whole.\n\n## Three\n\nNew.`)
    expect(await read(folder, 'Eras.md')).toContain('---\n# Eras\n\n## One\n\nFirst, whole.\n\n## Three\n\nNew.\n')
    expect(splitSections(result.text ?? '', ['notes']).map((section) => section.title)).toEqual(expect.arrayContaining(['One', 'Three']))
    expect(result.text).not.toContain('{#whole}')
  })
})

describe('comments', () => {
  const table = (row: string) => `\n## Comments\n\n| # | Text | Comment |\n|---|---|---|\n${row}\n`

  it('are read from each file, are not a section, and survive a save that does not mention them', async () => {
    const main = MAIN.replace('First.', '==First==[c1].') + table('| c1 | First | Why first? |')
    const folder = await document({ 'Eras.md': main })
    const opened = await readLayerDocument(folder)
    expect(opened.text).not.toContain('Comments')
    expect(opened.comments?.output).toEqual([{ id: 'c1', quote: 'First', text: 'Why first?' }])
    await save(folder, (text) => text)
    expect(await read(folder, 'Eras.md')).toBe(main)
    await save(folder, (text) => text.replace('Second.', 'Second, now.'))
    expect(await read(folder, 'Eras.md')).toBe(main.replace('Second.', 'Second, now.'))
  })

  it('are written to the file of the layer they are in, in either type', async () => {
    for (const structure of ['sections', 'whole'] as const) {
      const folder = await document()
      await changeLayers(folder, { structure }, await backups(), trash)
      const before = await readLayerDocument(folder)
      const mainBefore = await read(folder, 'Eras.md')
      const write = async (text: string, comments: NonNullable<typeof before.comments>) => {
        const { mtimeMs } = await readLayerDocument(folder)
        expect((await writeLayerDocument(folder, { path: folder, text, format: before.format, expectedMtimeMs: mtimeMs, comments }, await backups())).ok).toBe(true)
      }
      const marked = before.text.replace('A note on two.', 'A ==note==[c1] on two.')
      await write(marked, { notes: [{ id: 'c1', quote: 'note', text: 'Expand' }] })
      expect(await read(folder, 'Eras - Notes.md')).toBe(`About the book.\n\n## Two\n\nA ==note==[c1] on two.\n${table('| c1 | note | Expand |')}`)
      expect(await read(folder, 'Eras.md')).toBe(mainBefore)
      // Only the comment changes; then it goes, table and all.
      await write(marked, { notes: [{ id: 'c1', quote: 'note', text: 'Cut' }] })
      expect(await read(folder, 'Eras - Notes.md')).toContain('| c1 | note | Cut |')
      await write(before.text, {})
      expect(await read(folder, 'Eras - Notes.md')).toBe('About the book.\n\n## Two\n\nA note on two.\n')
    }
  })
})
