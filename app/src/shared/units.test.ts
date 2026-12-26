import { describe, expect, it } from 'vitest'

import type { Layer } from './layers'
import { dayOf, draftLayer, sameUnit, shownView, unitFieldChange, unitKeys, unitProgress, unitState } from './units'
import { defaultView, normalizeView, parseViews, writeViews } from './views'

const sections = (...levels: number[]) => levels.map((level, index) => ({ key: `s${index}`, level }))
const layer = (name: string, kind: Layer['kind'] = 'prose'): Layer => ({ name, kind, anchored: false })

describe('units', () => {
  it('are the sections with no deeper section under them', () => {
    // Introduction; Chapter > Introduction, Part > a, b; Apodosis
    expect(unitKeys(sections(1, 1, 2, 2, 3, 3, 1))).toEqual(['s0', 's2', 's4', 's5', 's6'])
    expect(unitKeys(sections(1, 3, 2))).toEqual(['s1', 's2'])
    expect(unitKeys(sections(2, 2, 2))).toHaveLength(3)
    expect(unitKeys([])).toEqual([])
  })

  it('start to be written, and keep a status they do not know', () => {
    expect(unitState(undefined)).toEqual({ status: 'to write', reading: null, done: null })
    expect(unitState({ status: 'Written', reading: 'Keep' })).toEqual({ status: 'written', reading: 'keep', done: null })
    expect(unitState({ status: 'revised', reading: 'maybe', done: '2027-02-03' })).toEqual({ status: 'revised', reading: null, done: '2027-02-03' })
    expect(unitState({ status: 3, reading: ['keep'] })).toEqual({ status: 'to write', reading: null, done: null })
  })

  it('record the day they are done, and drop it when taken up again', () => {
    expect(unitFieldChange({ status: 'done' }, '2027-02-03')).toEqual({ set: { status: 'done', done: '2027-02-03' }, remove: [] })
    expect(unitFieldChange({ status: 'compared' }, '2027-02-03')).toEqual({ set: { status: 'compared' }, remove: ['done'] })
    expect(unitFieldChange({ status: 'to write' }, '2027-02-03')).toEqual({ set: {}, remove: ['status', 'done'] })
    expect(unitFieldChange({ reading: 'rethink' }, '')).toEqual({ set: { reading: 'rethink' }, remove: [] })
    expect(unitFieldChange({ reading: null }, '')).toEqual({ set: {}, remove: ['reading'] })
    expect(sameUnit({ status: 'done', done: '2027-02-03' }, { status: 'done' })).toBe(true)
    expect(sameUnit({}, { reading: 'keep' })).toBe(false)
    expect(dayOf(new Date(2027, 1, 3, 23, 59))).toBe('2027-02-03')
  })

  it('count toward the whole', () => {
    expect(unitProgress(['a', 'b', 'c'], { a: { reading: 'keep', status: 'done' }, b: { reading: 'reduce' }, chapter: { status: 'done' } }))
      .toEqual({ units: 3, read: 2, done: 1 })
  })
})

describe('reading a draft', () => {
  const layers = [layer('notes'), layer('draft 11-21'), layer('draft')]
  it('finds the draft layer', () => {
    expect(draftLayer(layers)).toBe('draft')
    expect(draftLayer([layer('notes'), layer('draft-10-18')])).toBe('draft-10-18')
    expect(draftLayer([layer('notes'), layer('draft', 'list')])).toBeNull()
  })

  it('shows the draft first without changing the view gone back to', () => {
    const view = { ...defaultView(['notes', 'draft']), page: 'a', readDraft: true }
    expect(shownView(view, layers, true)).toMatchObject({ primary: 'draft', page: 'a', readDraft: true })
    expect(view.primary).toBe('output')
    expect(shownView(view, layers, false).readDraft).toBe(false)
    expect(shownView({ ...view, page: null }, layers, true).readDraft).toBe(false)
    const plain = defaultView(['notes'])
    expect(shownView(plain, layers, true)).toBe(plain)
  })

  it('is remembered over a restart, but is no part of a saved view', () => {
    const view = { ...defaultView(['notes', 'draft']), page: 'a', readDraft: true }
    expect(normalizeView(JSON.parse(JSON.stringify(view)), ['notes', 'draft']).readDraft).toBe(true)
    expect(normalizeView({ ...view, page: null }, ['notes', 'draft']).readDraft).toBeUndefined()
    const saved = parseViews(writeViews([{ ...view, name: 'Mine' }]), ['notes', 'draft'])
    expect(saved[0].readDraft).toBeUndefined()
  })
})
