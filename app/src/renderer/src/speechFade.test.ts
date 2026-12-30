import { describe, expect, it } from 'vitest'

import { strength } from './speechFade'

describe('strength', () => {
  it('rises when a mark comes, falls when it leaves, and goes at once without motion', () => {
    const coming = { since: 0, from: 0, leaving: false }
    const leaving = { since: 0, from: 1, leaving: true }
    expect([0, 45, 1000].map((now) => strength(coming, now))).toEqual([0, 0.5, 1])
    expect([0, 210, 1000].map((now) => strength(leaving, now))).toEqual([1, 0.5, 0])
    expect([strength(coming, 0, true), strength(leaving, 0, true)]).toEqual([1, 0])
    // One cut short fades from where it had got to.
    expect(strength({ ...leaving, from: 0.5 }, 105)).toBe(0.25)
  })
})
