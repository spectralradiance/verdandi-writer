import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, it } from 'vitest'

import { APP_ORIGIN, appPage } from './appPage'

let root: string
beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'verdandi-page-'))
  await writeFile(join(root, 'index.html'), '<p>page</p>')
  await writeFile(join(root, 'a b.wasm'), 'x')
})
afterAll(() => rm(root, { recursive: true }))

it('hands over the page and its files, as what they are', async () => {
  const page = await appPage(root, `${APP_ORIGIN}/`)
  expect(await page?.text()).toBe('<p>page</p>')
  expect(page?.headers.get('content-type')).toContain('text/html')
  const wasm = await appPage(root, `${APP_ORIGIN}/a%20b.wasm?v=1`)
  expect(wasm?.headers.get('content-type')).toBe('application/wasm')
})

it('gives nothing from outside the page, and leaves other addresses alone', async () => {
  for (const path of ['/gone.js', '/..%2f..%2fsecret.txt', '/%E0%A4%A', '/%2e%2e%5csecret.txt'])
    expect((await appPage(root, APP_ORIGIN + path))?.status).toBe(404)
  expect(await appPage(root, 'http://localhost:11434/')).toBeNull()
})
