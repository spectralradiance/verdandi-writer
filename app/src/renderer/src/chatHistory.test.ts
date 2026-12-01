import { describe, expect, it } from 'vitest'

import { chatDate } from './ChatHistoryList'
import { reopen } from './chatStore'

describe('reopen', () => {
  it('marks a reply cut off by closing the window, and keeps what it said for the model', () => {
    const chat = reopen({
      turns: [
        { role: 'user', text: 'Hello', parts: [] },
        { role: 'assistant', text: '', parts: [{ type: 'text', text: 'Hi, I was saying' }], status: 'running', notice: 'Loading…' },
      ],
      transcript: [{ role: 'user', content: 'Hello' }],
    })
    expect(chat.turns[1]).toMatchObject({ status: 'error', error: 'Interrupted: the window closed before this reply finished.', notice: undefined })
    expect(chat.transcript).toEqual([{ role: 'user', content: 'Hello' }, { role: 'assistant', content: 'Hi, I was saying' }])
  })

  it('leaves a finished chat as it was', () => {
    const saved = {
      turns: [
        { role: 'user' as const, text: 'Hello', parts: [] },
        { role: 'assistant' as const, text: '', parts: [{ type: 'text' as const, text: 'Hi' }], status: 'done' as const },
      ],
      transcript: [{ role: 'user' as const, content: 'Hello' }, { role: 'assistant' as const, content: 'Hi' }],
    }
    expect(reopen(saved)).toEqual(saved)
  })
})

describe('chatDate', () => {
  it('shows the time today, Yesterday, then dates', () => {
    const now = new Date(2026, 10, 30, 15, 0)
    expect(chatDate(new Date(2026, 10, 30, 9, 5).toISOString(), now)).toMatch(/9:05/)
    expect(chatDate(new Date(2026, 10, 29, 23, 0).toISOString(), now)).toBe('Yesterday')
    expect(chatDate(new Date(2026, 10, 2).toISOString(), now)).not.toMatch(/2026/)
    expect(chatDate(new Date(2025, 10, 2).toISOString(), now)).toMatch(/2025/)
  })
})
