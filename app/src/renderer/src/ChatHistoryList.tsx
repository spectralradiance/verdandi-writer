import { useEffect, useState } from 'react'

import type { ChatSummary } from '../../shared/chat'
import { chatStore } from './chatStore'
import { errorMessage } from './target'

interface ChatHistoryListProps {
  /** The open chat, marked in the list. */
  currentId: string
  /** Goes up when a chat is saved, so the list refreshes. */
  saves: number
  /** A reply is running: other chats can't be opened until it ends. */
  busy: boolean
  onOpened: () => void
}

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

/** Saved chats, newest first: open one to read or continue it, or delete it. */
export function ChatHistoryList({ currentId, saves, busy, onOpened }: ChatHistoryListProps) {
  const [chats, setChats] = useState<ChatSummary[] | null>(null)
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
  const shown = (chats ?? []).filter((chat) => !words || chat.title.toLowerCase().includes(words))

  return (
    <div className="chat-history">
      {(chats?.length ?? 0) > 8 && (
        <input className="chat-history-filter" value={filter} placeholder="Filter by first message" aria-label="Filter chats"
          onChange={(event) => setFilter(event.target.value)} />
      )}
      {message && <p className="lexical-message status-error">{message}</p>}
      {chats === null ? <p className="lexical-hint">Loading…</p>
        : chats.length === 0 ? <p className="lexical-hint">No saved chats yet. Each chat is saved as you go.</p>
          : shown.length === 0 ? <p className="lexical-hint">No chat starts with those words.</p>
            : (
              <ul>
                {shown.map((chat) => (
                  <li key={chat.id} className={chat.id === currentId ? 'chat-history-current' : undefined}>
                    <button type="button" className="chat-history-open" onClick={() => open(chat.id)}
                      disabled={busy || chat.id === currentId} title={busy ? 'Wait for the reply to finish, or stop it' : chat.title}>
                      <span className="chat-history-title">{chat.title}</span>
                      <span className="chat-history-meta">
                        {chatDate(chat.updatedAt)} · {chat.messages} {chat.messages === 1 ? 'message' : 'messages'}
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
