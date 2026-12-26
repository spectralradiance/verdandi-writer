import { describe, expect, it } from 'vitest'

import {
  addTime, cleanRecord, grownBy, nextLine, parseSessions, pauseSession, readActive, resumeSession, type SessionRecord, sessionView, startSession, suggestedMinutes, timeSpent, unitSize, withSession, writeSessions,
} from './sessions'
import { defaultView } from './views'

const start = () => startSession('u1', 'One', '2027-01-25T07:10', { words: 100, lines: 10 }, 'some', 45)
const layers = ['draft', 'notes', 'outline'].map((name) => ({ name, kind: 'prose' as const, anchored: false }))
const day = (minutes: number, capacity: SessionRecord['capacity'] = 'some'): SessionRecord => ({ date: '2027-01-25', unit: 'One', minutes, capacity })

describe('a writing session', () => {
  it('shows what each step needs, and leaves the view as it was', () => {
    const view = { ...defaultView(['draft', 'notes', 'outline']), primary: 'outline' }
    const shown = (change: object) => {
      const { primary, side, page, session } = sessionView(view, { ...start(), ...change }, layers)
      return [session, page, primary, side]
    }
    expect(shown({})).toEqual(['read', 'u1', 'draft', ['notes']])
    expect(shown({ step: 'write' })).toEqual(['write', 'u1', 'output', ['notes']])
    expect(shown({ step: 'write', notes: false })).toEqual(['write', 'u1', 'output', []])
    expect(shown({ step: 'write', draft: true })).toEqual(['write', 'u1', 'output', ['draft', 'notes']])
    expect(shown({ step: 'compare' })).toEqual(['compare', 'u1', 'output', ['draft']])
    expect(view.primary).toBe('outline')
    // With no draft to read, the text and the notes.
    expect(sessionView(view, start(), layers.slice(1))).toMatchObject({ primary: 'output', side: ['notes'] })
  })

  it('counts only what is written in it, however often it is left', () => {
    const left = pauseSession(start(), { words: 130, lines: 14 })
    expect(left.added).toEqual({ words: 30, lines: 4 })
    // Fifty words came while it was away.
    const back = resumeSession(left, { words: 180, lines: 20 })
    expect(grownBy(back, { words: 185, lines: 21 })).toEqual({ words: 35, lines: 5 })
  })

  it('counts time with its page open, not time asleep or away', () => {
    expect(addTime(start(), 15).seconds).toBe(15)
    expect(addTime(start(), 8 * 3600).seconds).toBe(0)
    expect(addTime({ ...start(), open: false }, 15).seconds).toBe(0)
  })

  it('comes back after a restart, and is none when unreadable', () => {
    expect(readActive(JSON.stringify(start()))).toEqual(start())
    for (const stored of [null, '', 'null', '{"unit": 3}']) expect(readActive(stored)).toBeNull()
  })

  it('measures a unit in words and in lines of verse', () => {
    const text = '<!-- section: One {#u1 .heading} -->\nA line of verse,\nand another.\n\nA third.\n\n::: draft\nnot this\n:::\n'
    expect(unitSize(text, ['draft'], 'u1')).toEqual({ words: 8, lines: 3 })
    expect(unitSize(text, ['draft'], 'gone')).toEqual({ words: 0, lines: 0 })
  })
})

describe('what a session suggests', () => {
  it('starts gently, and follows shorter sessions down but never longer ones up', () => {
    expect(suggestedMinutes('a little', [])).toBe(20)
    expect(suggestedMinutes('some', [day(10), day(10)])).toBe(45)
    expect(suggestedMinutes('some', [day(25), day(20), day(32)])).toBe(25)
    expect(suggestedMinutes('some', [day(120), day(150), day(90)])).toBe(45)
    expect(suggestedMinutes('some', [day(1), day(2), day(1)])).toBe(5)
  })

  it('goes by the latest sessions of the same kind only', () => {
    expect(suggestedMinutes('some', [day(5), day(5), day(5), day(40), day(40), day(40), day(40), day(40)])).toBe(40)
    expect(suggestedMinutes('plenty', [day(10), day(10), day(10)])).toBe(75)
  })
})

describe('the session record', () => {
  it('reads back what it writes, and leaves out what is not known', () => {
    const record = cleanRecord({ date: '2027-01-25', time: '07:10', unit: ' One ', minutes: 41.6, words: 0, paper: true, capacity: 'a little', next: ' the  stars,\nseen late ', other: 1 })
    expect(record).toEqual({ date: '2027-01-25', time: '07:10', unit: 'One', minutes: 42, paper: true, capacity: 'a little', next: 'the stars, seen late' })
    expect(parseSessions(writeSessions([record]))).toEqual([{ ...record, at: 0 }])
    expect(() => cleanRecord({ date: 'today', unit: 'One' })).toThrow()
  })

  it('keeps entries it does not understand, and refuses a file it cannot read', () => {
    const file = 'sessions:\n  - {date: 2027-01-25, unit: One, mood: calm}\n  - a note by hand\n  - {date: 2027-01-26, unit: Two}\n'
    expect(parseSessions(file).map((record) => [record.unit, record.at])).toEqual([['One', 0], ['Two', 2]])
    expect(parseSessions('')).toEqual([])
    expect(() => parseSessions('sessions: many')).toThrow()
  })

  it('puts a session logged later in its place', () => {
    const list = [{ date: '2027-01-25', time: '07:10', unit: 'a' }, { date: '2027-01-27', unit: 'c' }]
    expect(withSession(list, { date: '2027-01-26', unit: 'b' }).map((item) => (item as SessionRecord).unit)).toEqual(['a', 'b', 'c'])
    expect(withSession(list, { date: '2027-01-25', unit: 'b' }).map((item) => (item as SessionRecord).unit)).toEqual(['a', 'b', 'c'])
  })

  it('gives a unit’s line about what comes next until a later session there', () => {
    const list: SessionRecord[] = [{ date: '2027-01-25', unit: 'One', next: 'the stars' }, { date: '2027-01-26', unit: 'Two' }]
    expect(nextLine(list, 'One')).toBe('the stars')
    expect(nextLine([...list, { date: '2027-01-27', unit: 'One' }], 'One')).toBeNull()
  })

  it('says time plainly', () => {
    expect([0, 40, 60, 125].map(timeSpent)).toEqual(['0 min', '40 min', '1 h', '2 h 5 min'])
  })
})
