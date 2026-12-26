import { describe, expect, it } from 'vitest'

import { exportMarkdown } from './exporter'
import { compareLayers } from '../shared/compareLayers'
import { layerOverview, layerStyleReport, layerTable } from '../shared/layerStats'

// A layer that is a text of its own is kept before the first section in the working text.
const TEXT = [
  '::: draft', '## Rough', '', 'Kept as it was. Then cut away.', ':::',
  '<!-- section: One {#aaaaaaaa} -->', 'Kept as it was.', '', '::: notes', 'A note.', ':::',
  '<!-- section: Two {#bbbbbbbb} -->', 'Something new.',
].join('\n')
const NAMES = ['notes', 'draft']

describe('a layer that is one text', () => {
  it('is compared whole with the text, not section by section', () => {
    const result = compareLayers(TEXT, NAMES, 'draft', 'output')
    expect(result.sections).toHaveLength(1)
    expect(result.sections[0]).toMatchObject({ title: 'The whole text', kept: 0 + 4 })
    expect(compareLayers(TEXT, NAMES, 'notes', 'output').sections.map((section) => section.title)).toEqual(['One', 'Two'])
  })

  it('is counted and measured', () => {
    expect(layerOverview(TEXT, NAMES, 'draft')).toMatchObject({ sections: 0, words: 8 })
    expect(layerOverview(TEXT, NAMES, 'draft').rows).toHaveLength(1)
    expect(layerStyleReport(TEXT, NAMES, 'draft').document.metrics.words).toBeGreaterThan(0)
    expect(layerTable(TEXT, NAMES, ['output', 'draft'])[0].words.draft).toBe(8)
  })

  it('is exported as it is', () => {
    expect(exportMarkdown(TEXT, 'Eras', { content: 'layer:draft', includeTitle: false }, NAMES)).toEqual({ markdown: '## Rough\n\nKept as it was. Then cut away.\n', sections: 1, skipped: [] })
  })
})
