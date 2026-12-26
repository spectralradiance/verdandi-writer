import { stripComments } from '../../shared/comments'
import { layerLabel } from '../../shared/layers'
import type { WorkingPlace } from './editor/MarkdownEditor'

// What "Attach" sends with a chat message, and how the panel describes it.

/** What is attached when nothing is selected: the section's part of the layer worked in, all the section's layers, or that whole layer. */
export type AttachScope = 'section' | 'layers' | 'layer'
export const ATTACH_SCOPES: readonly AttachScope[] = ['section', 'layers', 'layer']

/** Text attached to a chat message, capped to keep prompts reasonable. */
export const CHAT_CONTEXT_CHARS = 24_000

/** How much of a selection the composer quotes before cutting it with "…". */
const EXCERPT_CHARS = 120

export interface ActiveText {
  place: WorkingPlace | null
  selection: string
}

export interface ChatAttachment {
  kind: 'selection' | 'scope' | 'none'
  /** Shown under the message box: which layer and section, with a quote of the selection. */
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

const sectionName = (place: WorkingPlace) => (place.entire && place.title === null ? 'the document' : place.title === null ? 'the text before the first section' : `“${place.title}”`)

/** What each scope is called in the picker, for the layer being worked in. */
export function scopeLabel(scope: AttachScope, place: WorkingPlace | null): string {
  const layer = place ? layerLabel(place.kind) : 'layer'
  // A document that is one text has no sections to choose between.
  if (place?.entire) return scope === 'layers' ? 'every layer' : `the whole ${layer}`
  if (scope === 'section') return `this section’s ${layer}`
  if (scope === 'layers') return 'this section, every layer'
  return `the whole ${layer}, every section`
}

/** The scopes there are to choose from, and the one `scope` stands for there. */
export function scopesFor(place: WorkingPlace | null): readonly AttachScope[] {
  return place?.entire ? ['layer', 'layers'] : ATTACH_SCOPES
}
export const scopeIn = (scope: AttachScope, place: WorkingPlace | null): AttachScope => (place?.entire && scope === 'section' ? 'layer' : scope)

/** What `scope` covers: its text, its name on screen, and its heading in the prompt. */
function scoped(place: WorkingPlace, scope: AttachScope, documentLabel: string): { text: string; label: string } {
  const layer = layerLabel(place.kind)
  if (scope === 'section') return { text: place.cells.find((cell) => cell.kind === place.kind)?.text ?? '', label: `${layer} of ${sectionName(place)}` }
  if (scope === 'layers') {
    const names = place.cells.map((cell) => layerLabel(cell.kind))
    return {
      text: place.cells.map((cell) => `### ${layerLabel(cell.kind)}\n${cell.text}`).join('\n\n'),
      label: `Every layer of ${sectionName(place)}${names.length ? ` (${names.join(', ')})` : ''}`,
    }
  }
  return { text: place.whole, label: `Whole ${layer} of ${documentLabel}` }
}

/** The selection if there is one, else what `scope` covers; capped at CHAT_CONTEXT_CHARS. */
export function chatAttachment(active: ActiveText | null, scope: AttachScope, documentLabel: string | null): ChatAttachment {
  if (!active?.place) return NOTHING
  const { place } = active
  const selected = active.selection.trim()
  const from = scoped(place, scopeIn(scope, place), documentLabel ?? 'the document')
  const text = stripComments(selected || from.text)
  if (!text.trim()) return { ...NOTHING, label: `Nothing to attach: ${from.label} is empty` }
  const cut = text.length > CHAT_CONTEXT_CHARS
  const capped = cut ? `${text.slice(0, CHAT_CONTEXT_CHARS)}\n[…cut for length]` : text
  const words = countWords(text).toLocaleString()
  const detail = `${words} ${words === '1' ? 'word' : 'words'}${cut ? ` · only the first ${CHAT_CONTEXT_CHARS.toLocaleString()} characters are sent` : ''}`
  if (selected) {
    const where = `${layerLabel(place.kind)} of ${sectionName(place)}`
    return {
      kind: 'selection', label: `Selection in ${where}: “${excerpt(selected)}”`, detail,
      context: `## Selected passage, from ${where}\n${capped}`, sentLabel: `with “${excerpt(selected, 60)}”`,
    }
  }
  return { kind: 'scope', label: from.label, detail, context: `## ${from.label}\n${capped}`, sentLabel: `with ${from.label}` }
}
