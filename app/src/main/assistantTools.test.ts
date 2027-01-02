import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { runTool } from '@norn-apps/ai-core'
import { afterEach, beforeEach, expect, it } from 'vitest'

import { verdandiTools } from './assistantTools'

let dir: string
let ask: (name: string, input?: object) => Promise<{ content: string; isError: boolean }>
const put = async (file: string, text: string) => {
  const full = path.join(dir, file)
  await mkdir(path.dirname(full), { recursive: true })
  await writeFile(full, text)
}

beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'verdandi-assistant-'))
  await put('Work/Tidewater/Tidewater.md', '---\nverdandi: document\nlayers:\n  - name: notes\n---\n\n## The Ford\n\nThe river ran high that spring.\n\n## The Mill\n\nNobody had ground corn there since.\n')
  await put('Work/Tidewater/Tidewater - Notes.md', '## The Mill\n\nCheck when the last miller died.\n')
  await put('Work/Essays/On rivers.md', `# On rivers\n\n${'A river is never the same twice. '.repeat(500)}`)
  await put('Work/Accounts.md', 'River bank login\npassword: Example9x!\n')
  await put('Work/Secret/Secret.md', '---\nverdandi: document\n---\n\n## River\n\nA river of words.\n')
  await put('Work/Secret/Secret - Notes.md', '## River\n\npassword: Example9x!\n')
  await put('Elsewhere/Diary.md', 'The river again.')
  const tools = verdandiTools(() => ({ workspaceRoots: [path.join(dir, 'Work')] }))
  ask = (name, input = {}) => runTool(tools, name, input, { app: 'test', by: 'Test' })
})
afterEach(() => rm(dir, { recursive: true, force: true }))

it('finds passages in the workspace, and names the document they are in', async () => {
  const { content } = await ask('search', { words: 'rivers' })
  const { passages } = JSON.parse(content)
  expect(new Set(passages.map((one: { document: string }) => one.document))).toEqual(new Set(['Tidewater', 'On rivers']))
  expect(passages.find((one: { document: string }) => one.document === 'Tidewater')).toMatchObject({
    folder: 'Work',
    link: `norn://verdandi/${encodeURIComponent(path.join(dir, 'Work', 'Tidewater'))}`,
  })
  // A document's notes lead to the document.
  expect(JSON.parse((await ask('search', { words: 'miller' })).content).passages[0]).toMatchObject({ document: 'Tidewater' })
})

it('says nothing of files with passwords in them, or of other folders', async () => {
  for (const content of [
    (await ask('search', { words: 'river' })).content, (await ask('search', { words: 'password' })).content, (await ask('list_documents')).content,
  ]) {
    expect(content).not.toMatch(/Accounts|Secret|Example9x|Diary|again/)
  }
  for (const document of ['Accounts', 'Secret', 'Diary', path.join(dir, 'Elsewhere', 'Diary.md')]) {
    expect(await ask('read_document', { document })).toMatchObject({ isError: true })
  }
})

it('reads a document with its notes, and a long one in parts', async () => {
  const tidewater = JSON.parse((await ask('read_document', { document: 'tidewater' })).content)
  expect(tidewater).toMatchObject({ document: 'Tidewater', parts: 1 })
  expect(tidewater.text).toContain('The river ran high')
  expect(tidewater.text).toContain('last miller')
  const long = JSON.parse((await ask('read_document', { document: 'On rivers', part: 2 })).content)
  expect(long).toMatchObject({ part: 2, parts: 2, headings: ['On rivers'] })
  expect(await ask('read_document', { document: 'On rivers', part: 3 })).toMatchObject({ isError: true })
})

it('changes nothing, converts nothing and leaves no copies', async () => {
  const before = (await readdir(dir, { recursive: true })).sort()
  await ask('search', { words: 'river' })
  await ask('read_document', { document: 'On rivers' })
  expect(JSON.stringify(await ask('list_documents', { folder: 'essays' }))).toContain('Work/Essays')
  expect((await readdir(dir, { recursive: true })).sort()).toEqual(before)
})
