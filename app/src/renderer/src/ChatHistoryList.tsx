import { useEffect, useState } from 'react'

import type { ChatSummary } from '../../shared/chat'
import { folderName } from '../../shared/format'
import { samePath } from '../../shared/paths'
import { chatStore } from './chatStore'
import { errorMessage } from './target'

interface ChatHistoryListProps {
  /** The open document, whose chats are listed first; null when none is open. */
  document: string | null
  /** The open chat, marked in the list. */
  currentId: string
  /** Goes up when a chat is saved, so the list refreshes. */
  saves: number
  /** A reply is running: other chats can't be opened until it ends. */
  busy: boolean
  onOpened: () => void
}

/** A document's name, from its path. */
export const documentName = (path: string) => folderName(path).replace(/\.[^.\s]+$/, '')

const sameDay = (a: Date, b: Date) => a.toDateString() === b.toDateString()

/** "14:02" today, "Yesterday", "Nov 24" this year, else "Nov 24, 2025". */
export function chatDate(iso: string, now = new Date()): string {
  const date = new Date(iso)
  if (sameDay(date, now)) return date.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
  const yesterday = new Date(now)
  yesterday.setDate(now.getDate() - 1)
  if (sameDay(date, yesterday)) return 'Yesterday'
  return date.toLocaleDateString(undefined, date.getFullYear() === now.getFullYear()
    ? { month: 'short', day: 'numeric' }
    : { month: 'short', day: 'numeric', year: 'numeric' })
}

/** Saved chats, newest first, the open document's or all of them: open one to read or continue it, or delete it. */
export function ChatHistoryList({ document, currentId, saves, busy, onOpened }: ChatHistoryListProps) {
  const [chats, setChats] = useState<ChatSummary[] | null>(null)
  const [everything, setEverything] = useState(false)
  const [filter, setFilter] = useState('')
  const [message, setMessage] = useState<string | null>(null)

  useEffect(() => {
    void window.verdandi.chats.list().then(setChats, (error: unknown) => setMessage(errorMessage(error)))
  }, [saves])

  const open = (id: string) => {
    setMessage(null)
    chatStore.open(id).then(onOpened, (error: unknown) => setMessage(errorMessage(error)))
  }

  const remove = (chat: ChatSummary) => {
    if (!window.confirm(`Delete the chat “${chat.title}”? This can't be undone.`)) return
    chatStore.remove(chat.id).catch((error: unknown) => setMessage(errorMessage(error)))
  }

  const words = filter.trim().toLowerCase()
  const all = everything || !document
  const listed = (chats ?? []).filter((chat) => all || (chat.document && samePath(chat.document, document)))
  const shown = listed.filter((chat) => !words || `${chat.title} ${all && chat.document ? documentName(chat.document) : ''}`.toLowerCase().includes(words))

  return (
    <div className="chat-history">
      {document && (
        <div className="lexical-tabs chat-history-tabs" role="tablist" aria-label="Which chats">
          <button type="button" role="tab" aria-selected={!all} onClick={() => setEverything(false)} title={`Chats about “${documentName(document)}”`}>This document</button>
          <button type="button" role="tab" aria-selected={all} onClick={() => setEverything(true)}>All chats</button>
        </div>
      )}
      {listed.length > 8 && (
        <input className="chat-history-filter" value={filter} placeholder={all ? 'Filter by title or document' : 'Filter by title'} aria-label="Filter chats"
          onChange={(event) => setFilter(event.target.value)} />
      )}
      {message && <p className="lexical-message status-error">{message}</p>}
      {chats === null ? <p className="lexical-hint">Loading…</p>
        : chats.length === 0 ? <p className="lexical-hint">No saved chats yet. Each chat is saved as you go.</p>
          : listed.length === 0 ? <p className="lexical-hint">No chats about this document yet. The rest are under All chats.</p>
          : shown.length === 0 ? <p className="lexical-hint">No chat matches those words.</p>
            : (
              <ul>
                {shown.map((chat) => (
                  <li key={chat.id} className={chat.id === currentId ? 'chat-history-current' : undefined}>
                    <button type="button" className="chat-history-open" onClick={() => open(chat.id)}
                      disabled={busy || chat.id === currentId} title={busy ? 'Wait for the reply to finish, or stop it' : chat.title}>
                      <span className="chat-history-title">{chat.title}</span>
                      <span className="chat-history-meta">
                        {all ? `${chat.document ? documentName(chat.document) : 'No document'} · ` : ''}{chatDate(chat.updatedAt)} · {chat.messages} {chat.messages === 1 ? 'message' : 'messages'}
                        {chat.model ? ` · ${chat.model}` : ''}
                        {chat.id === currentId ? ' · open' : ''}
                      </span>
                    </button>
                    <button type="button" className="icon-button chat-history-delete" onClick={() => remove(chat)}
                      disabled={busy && chat.id === currentId} title="Delete this chat" aria-label={`Delete the chat “${chat.title}”`}>×</button>
                  </li>
                ))}
              </ul>
            )}
    </div>
  )
}
