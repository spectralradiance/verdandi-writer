// What "Attach focused text" sends with a chat message, and how the panel describes it.

/** Focused text attached to a chat message, capped to keep prompts reasonable. */
export const CHAT_CONTEXT_CHARS = 24_000

/** How much of a selection the composer quotes before cutting it with "…". */
const EXCERPT_CHARS = 120

export interface ActiveText {
  text: string
  selection: string
}

export interface ChatAttachment {
  kind: 'selection' | 'file' | 'none'
  /** Shown beside the checkbox: a quote of the selection, or the file's name. */
  label: string
  /** Size and whether it is cut, e.g. "212 words" or "85,410 words · only the first 24,000 characters are sent". */
  detail: string
  /** The prompt's context block; empty when nothing is attached. */
  context: string
  /** Shown under the sent message. */
  sentLabel: string | undefined
}

const NOTHING: ChatAttachment = { kind: 'none', label: 'Nothing to attach: click into a document', detail: '', context: '', sentLabel: undefined }

function countWords(text: string): number {
  // Runs of non-space with a letter or digit, so Markdown marks (#, -, >) aren't counted.
  return text.match(/\S+/g)?.filter((token) => /[\p{L}\p{N}]/u.test(token)).length ?? 0
}

/** One line, cut at a word with "…" when it is longer than `max` characters. */
export function excerpt(text: string, max = EXCERPT_CHARS): string {
  const line = text.replace(/\s+/g, ' ').trim()
  if (line.length <= max) return line
  const cut = line.slice(0, max)
  const space = cut.lastIndexOf(' ')
  return `${(space > max * 0.6 ? cut.slice(0, space) : cut).replace(/[\s.,;:!?—–-]+$/, '')}…`
}

/** The selection if there is one, else the whole focused file; capped at CHAT_CONTEXT_CHARS. */
export function chatAttachment(active: ActiveText | null, fileLabel: string | null): ChatAttachment {
  if (!active) return NOTHING
  const selected = active.selection.trim()
  const text = selected || active.text
  if (!text.trim()) return { ...NOTHING, label: `${fileLabel ?? 'The focused file'} is empty` }
  const cut = text.length > CHAT_CONTEXT_CHARS
  const capped = cut ? `${text.slice(0, CHAT_CONTEXT_CHARS)}\n[…cut for length]` : text
  const words = countWords(text).toLocaleString()
  const detail = `${words} ${words === '1' ? 'word' : 'words'}${cut ? ` · only the first ${CHAT_CONTEXT_CHARS.toLocaleString()} characters are sent` : ''}`
  if (selected) {
    const quote = `“${excerpt(selected)}”`
    return { kind: 'selection', label: quote, detail, context: `## Selected passage\n${capped}`, sentLabel: `with “${excerpt(selected, 60)}”` }
  }
  const name = fileLabel ?? 'the focused file'
  return { kind: 'file', label: name, detail, context: `## Focused text\n${capped}`, sentLabel: `with ${name}` }
}
