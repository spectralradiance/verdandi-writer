import { mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'

import { type ChatSummary, type SavedChat, shortTitle, summarize, validChatId } from '../shared/chat'
import { isWithin, movedPath } from '../shared/paths'

/**
 * The AI panel's chats, kept in <userData>/chats/: one <id>.json per chat plus
 * index.json with their summaries for the history list. The index is rebuilt from
 * the chat files when it is missing or unreadable. Writes go to a temporary file
 * first and are queued, so a chat saved while it streams is never half written.
 */
export class ChatHistory {
  private readonly directory: string
  private queue: Promise<unknown> = Promise.resolve()

  constructor(directory: string) {
    this.directory = directory
  }

  /** Newest first. */
  async list(): Promise<ChatSummary[]> {
    // After any save or rename still being written.
    await this.queue
    // A chat listed before chats were named has its whole first message as its title.
    return (await this.index()).map((chat) => (chat.name ? chat : { ...chat, title: shortTitle(chat.title) })).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
  }

  async load(id: string): Promise<SavedChat | null> {
    if (!validChatId(id)) throw new Error('Invalid chat id.')
    try {
      return JSON.parse(await readFile(this.file(id), 'utf8')) as SavedChat
    } catch {
      return null
    }
  }

  /** Saves the chat and returns its summary. A chat with no messages isn't kept. */
  save(chat: Pick<SavedChat, 'id' | 'name' | 'createdAt' | 'document' | 'profileId' | 'turns' | 'transcript'>): Promise<ChatSummary | null> {
    if (!validChatId(chat.id)) return Promise.reject(new Error('Invalid chat id.'))
    return this.serial(async () => {
      if (!chat.turns.some((turn) => turn.role === 'user')) return null
      const saved: SavedChat = {
        ...summarize({ ...chat, updatedAt: new Date().toISOString() }), profileId: chat.profileId ?? null, turns: chat.turns, transcript: chat.transcript,
      }
      await mkdir(this.directory, { recursive: true })
      await this.write(this.file(chat.id), JSON.stringify(saved))
      const summary = summarize(saved)
      const index = (await this.index()).filter((entry) => entry.id !== chat.id)
      await this.writeIndex([...index, summary])
      return summary
    })
  }

  /** Points the chats about a document at its new path after it, or a folder around it, was renamed. Their dates stay. */
  moved(from: string, to: string): Promise<void> {
    return this.serial(async () => {
      const index = await this.index()
      const affected = (document: string | null | undefined): document is string => Boolean(document && isWithin(document, from))
      if (!index.some((entry) => affected(entry.document))) return
      for (const entry of index) {
        if (!affected(entry.document)) continue
        entry.document = movedPath(entry.document, from, to)
        const chat = await this.load(entry.id)
        if (chat) await this.write(this.file(entry.id), JSON.stringify({ ...chat, document: entry.document }))
      }
      await this.writeIndex(index)
    })
  }

  remove(id: string): Promise<void> {
    if (!validChatId(id)) return Promise.reject(new Error('Invalid chat id.'))
    return this.serial(async () => {
      await rm(this.file(id), { force: true })
      await this.writeIndex((await this.index()).filter((entry) => entry.id !== id))
    })
  }

  private serial<T>(work: () => Promise<T>): Promise<T> {
    const next = this.queue.then(work, work)
    this.queue = next.catch(() => {})
    return next
  }

  private file(id: string): string {
    return path.join(this.directory, `${id}.json`)
  }

  private async write(file: string, contents: string): Promise<void> {
    const temporary = `${file}.tmp`
    await writeFile(temporary, contents, 'utf8')
    await rename(temporary, file)
  }

  private async writeIndex(entries: ChatSummary[]): Promise<void> {
    await mkdir(this.directory, { recursive: true })
    await this.write(path.join(this.directory, 'index.json'), JSON.stringify(entries))
  }

  private async index(): Promise<ChatSummary[]> {
    try {
      const parsed: unknown = JSON.parse(await readFile(path.join(this.directory, 'index.json'), 'utf8'))
      if (Array.isArray(parsed)) return parsed as ChatSummary[]
    } catch {
      // Missing or unreadable: rebuilt below.
    }
    let names: string[]
    try {
      names = await readdir(this.directory)
    } catch {
      return []
    }
    const entries: ChatSummary[] = []
    for (const name of names) {
      const id = name.replace(/\.json$/, '')
      if (!name.endsWith('.json') || !validChatId(id)) continue
      const chat = await this.load(id)
      if (chat && Array.isArray(chat.turns)) entries.push(summarize(chat))
    }
    return entries
  }
}
