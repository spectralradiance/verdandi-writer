import { type ReactNode, useMemo, useState } from 'react'

import { comparedTexts, compareLayers, compareSentences, WHOLE_TEXT } from '../../shared/compareLayers'
import { PHRASE_WORDS, type SectionPhrases, sharedPhrases } from '../../shared/sharedPhrases'
import { kindLabel } from './editor/SectionGrid'

interface StatsCompareProps {
  text: string
  layerNames: string[] | null
  /** The layer looked at (the newer one, as a rule): what was added is what it has. */
  layer: string
  /** The layers it can be compared with. */
  others: readonly string[]
  onOpenSection: (line: number) => void
}

type Order = 'document' | 'changed'

const DRAFT_LIKE = /draft|version|revision|edit|old|previous|\bv\d/i

const signed = (value: number) => (value > 0 ? `+${value.toLocaleString()}` : value < 0 ? `−${Math.abs(value).toLocaleString()}` : '0')

/** A section's text with the phrases it shares with the draft marked where they stand. */
function PhraseText({ section, other, whole }: { section: SectionPhrases; other: string; whole: boolean }) {
  const parts: ReactNode[] = []
  let at = 0
  for (const phrase of section.phrases) {
    parts.push(section.text.slice(at, phrase.from))
    const where = whole || phrase.source === section.title ? kindLabel(other) : `${kindLabel(other)}, in ${phrase.source ?? 'the text before the first section'}`
    parts.push(<mark key={phrase.from} className="shared-phrase" title={`${phrase.words} words, also in ${where}`}>{section.text.slice(phrase.from, phrase.to)}</mark>)
    at = phrase.to
  }
  parts.push(section.text.slice(at))
  return <div className="shared-text">{parts}</div>
}

/**
 * One layer against another, section by section: words added, cut and kept, how
 * alike each section is, and, for the section chosen, its sentences side by side.
 */
export function StatsCompare({ text, layerNames, layer, others, onOpenSection }: StatsCompareProps) {
  // Another draft first, if there is one: a layer named like a draft or version, else one named like this one.
  const [other, setOther] = useState(() => others.find((name) => DRAFT_LIKE.test(name))
    ?? others.find((name) => name.startsWith(layer.split(/[\s-]/)[0])) ?? others[0] ?? '')
  const [order, setOrder] = useState<Order>('document')
  const [open, setOpen] = useState<string | null>(null)
  const result = useMemo(() => (other ? compareLayers(text, layerNames, other, layer) : null), [text, layerNames, other, layer])
  // Shared phrases are for the text itself: two drafts of it are mostly the same words.
  const whole = result?.sections[0]?.line === WHOLE_TEXT.line
  const phrases = useMemo(() => {
    const byRow = new Map<string, SectionPhrases[]>()
    for (const section of layer === 'output' && other ? sharedPhrases(text, layerNames, other, layer) : []) {
      const key = whole ? `${WHOLE_TEXT.line}:${WHOLE_TEXT.title}` : `${section.line}:${section.title}`
      byRow.set(key, [...(byRow.get(key) ?? []), section])
    }
    return byRow
  }, [text, layerNames, other, layer, whole])
  const sharedWords = (key: string) => (phrases.get(key) ?? []).reduce((sum, section) => sum + section.words, 0)
  const openPhrases = open ? phrases.get(open) : undefined
  const phraseCount = (openPhrases ?? []).reduce((sum, section) => sum + section.phrases.length, 0)
  const detail = useMemo(() => {
    if (!open) return null
    const section = comparedTexts(text, layerNames, other, layer).find((candidate) => `${candidate.line}:${candidate.title}` === open)
    return section ? compareSentences(section.before, section.after) : null
  }, [open, text, layerNames, other, layer])

  if (others.length === 0) return <p className="lexical-hint">This document has no other layer to compare with.</p>
  const rows = result ? [...result.sections] : []
  if (order === 'changed') rows.sort((a, b) => (b.added + b.removed) - (a.added + a.removed))
  const peak = Math.max(1, ...rows.map((row) => Math.max(row.added, row.removed)))

  return (
    <div className="settings-section">
      <div className="stats-compare-head">
        <span>{kindLabel(layer)} against</span>
        <select value={other} onChange={(event) => { setOther(event.target.value); setOpen(null) }} aria-label="Layer to compare with">
          {others.map((name) => <option key={name} value={name}>{kindLabel(name)}</option>)}
        </select>
        <span className="stats-compare-order">
          Order
          <select value={order} onChange={(event) => setOrder(event.target.value as Order)} aria-label="Order of the sections">
            <option value="document">as in the document</option>
            <option value="changed">most changed first</option>
          </select>
        </span>
      </div>
      {result && (
        <>
          <div className="stats-summary">
            <div><strong>{signed(result.after - result.before)}</strong><span>words ({result.before.toLocaleString()} → {result.after.toLocaleString()})</span></div>
            <div><strong className="compare-added">+{result.added.toLocaleString()}</strong><span>words added</span></div>
            <div><strong className="compare-removed">−{result.removed.toLocaleString()}</strong><span>words cut</span></div>
            <div><strong>{result.before + result.after ? Math.round((result.kept * 200) / (result.before + result.after)) : 100}%</strong><span>alike</span></div>
            {!whole && <div><strong>{result.changedSections}/{result.sections.length}</strong><span>sections changed</span></div>}
            {!whole && result.newSections > 0 && <div><strong>{result.newSections}</strong><span>new in {kindLabel(layer).toLowerCase()}</span></div>}
            {!whole && result.emptiedSections > 0 && <div><strong>{result.emptiedSections}</strong><span>empty in {kindLabel(layer).toLowerCase()}</span></div>}
          </div>
          <p className="lexical-hint">
            {layer === 'output' && `Shared counts the words in phrases of ${PHRASE_WORDS} or more that are also somewhere in ${kindLabel(other)}, wherever they first came from. `}
            Compared sentence by sentence: a sentence changed at all counts as cut from {kindLabel(other)} and added in {kindLabel(layer)}. {whole ? 'One of the two isn’t in sections, so they are compared whole. Choose the row to see the sentences.' : 'Choose a section to see its sentences.'}
          </p>
          <table className="settings-table stats-table compare-table">
            <thead>
              <tr>
                <th>Section</th><th>{kindLabel(other)}</th><th>{kindLabel(layer)}</th><th>Added</th><th>Cut</th>
                {layer === 'output' && <th title={`Words in phrases of ${PHRASE_WORDS} or more that are also in ${kindLabel(other)}`}>Shared</th>}
                <th className="stats-bar-head">Change</th><th>Alike</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => {
                const key = `${row.line}:${row.title}`
                return (
                  <tr key={key} className={key === open ? 'selected' : undefined}>
                    <td>
                      <button type="button" className="link-button" aria-pressed={key === open} onClick={() => setOpen(key === open ? null : key)}>{row.title}</button>
                    </td>
                    <td>{row.before ? row.before.toLocaleString() : ''}</td>
                    <td>{row.after ? row.after.toLocaleString() : ''}</td>
                    <td className="compare-added">{row.added ? `+${row.added.toLocaleString()}` : ''}</td>
                    <td className="compare-removed">{row.removed ? `−${row.removed.toLocaleString()}` : ''}</td>
                    {layer === 'output' && <td>{sharedWords(key) ? sharedWords(key).toLocaleString() : ''}</td>}
                    <td className="stats-bar-cell">
                      <span className="compare-bars">
                        <span className="compare-bar-removed" style={{ width: `${(row.removed / peak) * 50}%` }} />
                        <span className="compare-bar-added" style={{ width: `${(row.added / peak) * 50}%` }} />
                      </span>
                    </td>
                    <td>{row.before || row.after ? `${row.similarity}%` : ''}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </>
      )}
      {openPhrases && open && (
        <section className="compare-detail" aria-label="Phrases of the section chosen that are also in the other layer">
          <h3 className="stats-heading">
            Phrases shared with {kindLabel(other)}
            {!whole && <button type="button" className="link-button style-open" onClick={() => onOpenSection(openPhrases[0].line)}>Go to section</button>}
          </h3>
          <p className="lexical-hint">
            {phraseCount === 0
              ? `No phrase of ${PHRASE_WORDS} words or more is in both.`
              : `${phraseCount} ${phraseCount === 1 ? 'phrase' : 'phrases'}, ${sharedWords(open).toLocaleString()} words, underlined below. Point at one to see where it is in ${kindLabel(other)}.`}
          </p>
          {openPhrases.map((section) => <PhraseText key={section.line} section={section} other={other} whole={whole} />)}
        </section>
      )}
      {detail && open && (
        <section className="compare-detail" aria-label="Sentences of the section chosen">
          <h3 className="stats-heading">
            {open.slice(open.indexOf(':') + 1)}
            {!whole && <button type="button" className="link-button style-open" onClick={() => onOpenSection(Number(open.split(':')[0]))}>Go to section</button>}
          </h3>
          {detail.length === 0 && <p className="lexical-hint">Nothing in either layer.</p>}
          {detail.map((change, index) => (
            <p key={index} className={`compare-sentence compare-${change.kind}`}>
              <span className="compare-sign" aria-label={change.kind}>{change.kind === 'added' ? '+' : change.kind === 'removed' ? '−' : ''}</span>
              {change.text}
            </p>
          ))}
        </section>
      )}
    </div>
  )
}
