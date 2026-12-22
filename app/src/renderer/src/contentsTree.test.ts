import { describe, expect, it } from 'vitest'

import { contentsTree, parentKeys, pathTo } from './contentsTree'

const entry = (key: string, level: number) => ({ key, title: key, level })
const shape = (nodes: ReturnType<typeof contentsTree>): unknown[] => nodes.map((node) => (node.children.length ? [node.key, shape(node.children)] : node.key))

describe('reading mode’s table of contents', () => {
  it('nests sections by level, in order', () => {
    const tree = contentsTree([entry('1', 1), entry('1.1', 2), entry('1.1.1', 3), entry('1.2', 2), entry('2', 1)])
    expect(shape(tree)).toEqual([['1', [['1.1', ['1.1.1']], '1.2']], '2'])
  })

  it('keeps every section when levels are skipped or start deep', () => {
    expect(shape(contentsTree([entry('a', 3), entry('b', 1), entry('c', 4), entry('d', 2)]))).toEqual(['a', ['b', ['c', 'd']]])
  })

  it('finds the way down to a section, and the sections that fold', () => {
    const tree = contentsTree([entry('1', 1), entry('1.1', 2), entry('1.1.1', 3), entry('2', 1)])
    expect(pathTo(tree, '1.1.1')).toEqual(['1', '1.1', '1.1.1'])
    expect(pathTo(tree, null)).toEqual([])
    expect(parentKeys(tree)).toEqual(['1', '1.1'])
  })
})
