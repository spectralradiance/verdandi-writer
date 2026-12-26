import { describe, expect, it } from 'vitest'

import { deleteSection, mergeIntoPrevious, moveSection, renameSection } from '../renderer/src/editor/sectionModel'
import { changedLocked } from './layers'

const LAYERS = ['notes', 'draft']
const TEXT = [
  '<!-- section: One {#aaaaaaaa} -->', 'First.', '', '::: draft', 'Draft one.', ':::',
  '<!-- section: Two {#bbbbbbbb} -->', 'Second.', '', '::: draft', 'Draft two.', ':::',
  '<!-- section: Three {#cccccccc} -->', 'Third.', '', '::: notes', 'A note.', ':::',
].join('\n')
const changed = (after: string | null, locked: string[]) => changedLocked(TEXT, after ?? TEXT, LAYERS, locked)

describe('changedLocked', () => {
  it('names the locked layers an edit changes, and no others', () => {
    const edited = TEXT.replace('Draft one.', 'Draft 1.').replace('Second.', '2.')
    expect(changed(edited, ['draft', 'notes'])).toEqual(['draft'])
    expect(changed(edited, ['output', 'draft'])).toEqual(['output', 'draft'])
    expect(changed(edited, [])).toEqual([])
  })

  it('lets sections move and be renamed', () => {
    const moved = moveSection(TEXT, 0, 1, LAYERS)
    const renamed = renameSection(TEXT, 1, 'Zwei', LAYERS)
    expect(moved).not.toBe(TEXT)
    expect(renamed).toContain('Zwei')
    expect(changed(moved, ['output', 'draft', 'notes'])).toEqual([])
    expect(changed(renamed, ['output', 'draft', 'notes'])).toEqual([])
  })

  it('refuses to delete or merge what a locked layer holds', () => {
    expect(changed(deleteSection(TEXT, 1, LAYERS), ['draft', 'notes'])).toEqual(['draft'])
    expect(changed(deleteSection(TEXT, 2, LAYERS), ['draft'])).toEqual([])
    expect(changed(mergeIntoPrevious(TEXT, 1, LAYERS), ['draft'])).toEqual(['draft'])
    expect(changed(mergeIntoPrevious(TEXT, 2, LAYERS), ['draft', 'notes'])).toEqual([])
  })
})
