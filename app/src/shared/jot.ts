// Jot: one line kept in the notes of a section, in any document, without going there.

import { splitSections } from './document'
import { classifyBlocks } from './notes'

/** The text with `line` added as an item at the end of section `id`'s notes; null when there is no such section or nothing to add. */
export function jotInto(text: string, id: string, line: string, layers: readonly string[]): string | null {
  const clean = line.replace(/\s+/g, ' ').trim()
  const section = splitSections(text, layers).find((candidate) => candidate.id === id)
  if (!clean || !section || !layers.includes('notes')) return null
  const item = `- ${clean}`
  const lines = text.split('\n')
  const roles = classifyBlocks(lines, layers)
  for (let index = Math.min(section.endLine, lines.length) - 1; index >= Math.max(section.line - 1, 0); index -= 1) {
    if (roles[index].role !== 'close' || roles[index].layer !== 'notes') continue
    let last = index - 1
    while (roles[last].role === 'notes' && !lines[last].trim()) last -= 1
    // Straight after another item it joins the list; after prose, or a list's own blank line, it starts one.
    const gap = roles[last].role === 'open' || /^\s{0,3}[-*+] /.test(lines[last]) ? [] : ['']
    return [...lines.slice(0, last + 1), ...gap, item, ...lines.slice(index)].join('\n')
  }
  let end = Math.min(section.endLine, lines.length)
  while (end > section.line && !lines[end - 1].trim()) end -= 1
  const rest = lines.slice(end)
  return [...lines.slice(0, end), '', '::: notes', item, ':::', ...(rest.length && rest[0].trim() ? [''] : []), ...rest].join('\n')
}
