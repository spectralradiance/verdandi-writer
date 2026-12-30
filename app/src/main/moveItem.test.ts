import { mkdir, mkdtemp, readdir, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { beforeEach, describe, expect, it } from 'vitest'

import { SnapshotStore } from './snapshots'
import { WritingStats } from './stats'
import { moveEntry } from './workspaceService'

describe('moving a document or folder', () => {
  let root: string
  const at = (...parts: string[]) => path.join(root, ...parts)

  beforeEach(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'verdandi-move-'))
    await mkdir(at('Lore'))
    await mkdir(at('River', 'attachments'), { recursive: true })
    await writeFile(at('River', 'River.md'), '---\nverdandi: document\nlayers: []\n---\n# River\n')
    await writeFile(at('River', 'attachments', 'a.txt'), 'a')
  })

  it('takes everything in it along', async () => {
    expect(await moveEntry(at('River'), at('Lore'))).toBe(at('Lore', 'River'))
    expect(await readdir(root)).toEqual(['Lore'])
    expect(await readFile(at('Lore', 'River', 'attachments', 'a.txt'), 'utf8')).toBe('a')
  })

  it('refuses to replace something, to go into itself, or into a document', async () => {
    await mkdir(at('Lore', 'River'))
    await mkdir(at('Lore', 'Inner'))
    await expect(moveEntry(at('River'), at('Lore'))).rejects.toThrow('already has')
    await expect(moveEntry(at('Lore'), at('Lore', 'Inner'))).rejects.toThrow('into itself')
    await expect(moveEntry(at('Lore'), at('River'))).rejects.toThrow('is a document')
    expect((await readdir(root)).sort()).toEqual(['Lore', 'River'])
    expect(await moveEntry(at('River'), root)).toBe(at('River'))
  })

  it('keeps versions and goals with a document when a folder around it moves', async () => {
    const snapshots = new SnapshotStore(at('snapshots'))
    const [from, to] = [at('Lore', 'River'), at('Old', 'Lore', 'River')]
    await snapshots.manual(from, 'first', 'one')
    await snapshots.manual(to, 'there before', 'two')
    await snapshots.manual(at('Lorelei'), 'another', 'three')
    await snapshots.moved(at('Lore'), at('Old', 'Lore'))
    const list = await snapshots.list(to)
    expect(list.map((entry) => entry.label).sort()).toEqual(['one', 'two'])
    expect(await snapshots.read(to, list.find((entry) => entry.label === 'one')!.id)).toBe('first')
    expect(await snapshots.list(from)).toEqual([])
    expect(await snapshots.list(at('Lorelei'))).toHaveLength(1)

    const stats = new WritingStats(at('stats.json'))
    stats.setGoal(from, 900)
    stats.moved(at('Lore'), at('Old', 'Lore'))
    expect([stats.goal(from), new WritingStats(at('stats.json')).goal(to)]).toEqual([null, 900])
  })
})
