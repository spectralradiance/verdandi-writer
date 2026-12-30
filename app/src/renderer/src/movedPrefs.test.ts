// @vitest-environment happy-dom
import { beforeEach, expect, it } from 'vitest'

import { movePrefs } from './movedPrefs'
import { readPref, writePref } from './prefs'

beforeEach(() => window.localStorage.clear())

it('moves what is kept for a document, and nothing else', () => {
  writePref('view:c:\\w\\river', 'v')
  writePref('terms:c:\\w\\river', 't')
  writePref('view:c:\\w\\riverside', 'other')
  writePref('live', 'false')
  movePrefs('C:\\w\\River', 'C:\\w\\Lore\\River')
  expect([readPref('view:c:\\w\\lore\\river'), readPref('terms:c:\\w\\lore\\river'), readPref('view:c:\\w\\river')]).toEqual(['v', 't', null])
  expect([readPref('view:c:\\w\\riverside'), readPref('live')]).toEqual(['other', 'false'])
})
