import { beforeEach, describe, expect, it } from 'vitest'

import * as fs from './fs'

beforeEach(async () => {
  await fs.clearStore()
  await fs.mkdir('/Stories/Lighthouse', { recursive: true })
  await fs.mkdir('/Stories/Drafts')
  await fs.writeFile('/Stories/Lighthouse/Lighthouse.md', 'text')
})

describe('a folder on the phone', () => {
  it('moves with what is in it, and is gone from its old place', async () => {
    await fs.rename('/Stories/Lighthouse', '/Stories/Drafts/Lighthouse')
    expect((await fs.stat('/Stories/Drafts/Lighthouse')).isDirectory()).toBe(true)
    expect(await fs.readFile('/Stories/Drafts/Lighthouse/Lighthouse.md', 'utf8')).toBe('text')
    expect(await fs.readdir('/Stories')).toEqual(['Drafts'])
  })

  it('is deleted with what is in it', async () => {
    await fs.rm('/Stories/Lighthouse', { recursive: true })
    expect(await fs.readdir('/Stories')).toEqual(['Drafts'])
    await expect(fs.stat('/Stories/Lighthouse')).rejects.toMatchObject({ code: 'ENOENT' })
  })
})
