// Development only (web/main.ts loads it under `vite dev`): puts a folder's files into the
// page's store, to try the phone build on real documents without a repository.
import * as fs from './fs'
import path from './path'

/** Writes { "Folder/file.md": text } into the store, replacing what was there, and reloads. */
export async function seed(url: string): Promise<number> {
  const files = (await (await fetch(url)).json()) as Record<string, string>
  await fs.clearStore()
  for (const [relative, text] of Object.entries(files)) {
    const target = `/${relative}`
    await fs.mkdir(path.dirname(target), { recursive: true })
    await fs.writeFile(target, text)
  }
  await fs.flush()
  return Object.keys(files).length
}

export { fs }
