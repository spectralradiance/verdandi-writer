import { ArrowLeft, BookOpen, Check, Plus, Search } from 'lucide-react'
import { useCallback, useEffect, useMemo, useState } from 'react'

import type { DictionaryEntry, DictionarySearchResult, LexiconEntry } from '../../shared/ipc'
import { matchesLexiconQuery } from '../../shared/lexicon'
import { LexiconForm } from './LexiconForm'

/** A word to open in the Lexicon, from the Words panel: to edit if it is saved, else to save. */
export interface LexiconRequest {
  word: string
  /** The sentence the word came from, and the file. */
  context: string
  source: string | null
}

interface LexiconPanelProps {
  request: LexiconRequest | null
  /** Opens a word in the Words panel. */
  onLookup: (word: string) => void
}

type Order = 'alphabet' | 'newest' | 'oldest'

/** What the right side shows: a saved word, or a new one being added (with what was typed). */
type Selection = { kind: 'saved'; word: string } | { kind: 'new'; word: string; definition: string; key: number } | null

const same = (a: string, b: string) => a.toLocaleLowerCase() === b.toLocaleLowerCase()

/** A search result's first sense (its senses are joined by `|`), or nothing if cut short (the dictionary's own is used then). */
const firstSense = (gloss: string) => {
  const sense = gloss.split(' | ')[0].trim()
  return sense.includes('…') ? '' : sense
}

/** The Lexicon tab, once the saved words are read. */
export function LexiconPanel(props: LexiconPanelProps) {
  const [lexicon, setLexicon] = useState<LexiconEntry[] | null>(null)
  const refresh = useCallback(() => window.verdandi.lexicon.list().then(setLexicon, () => setLexicon([])), [])
  useEffect(() => void refresh(), [refresh])
  return (
    <div className="lexicon-panel" aria-label="Lexicon">
      {lexicon && <LexiconBrowser {...props} lexicon={lexicon} onChanged={() => void refresh()} />}
    </div>
  )
}

/**
 * The saved words: search them (with the `tag:`, `syn:`,
 * `word:` and `def:` prefixes), narrow them by tag, sort them, and read, edit or
 * add a word: beside the list when the panel is wide enough, else in its place.
 */
function LexiconBrowser({ lexicon, request, onChanged, onLookup }: LexiconPanelProps & { lexicon: LexiconEntry[]; onChanged: () => void }) {
  const [query, setQuery] = useState('')
  const [tag, setTag] = useState<string | null>(null)
  const [order, setOrder] = useState<Order>('alphabet')
  const [selected, select] = useState<Selection>(() => {
    if (!request) return null
    const found = lexicon.find((entry) => same(entry.word, request.word))
    return found ? { kind: 'saved', word: found.word } : { kind: 'new', word: request.word, definition: '', key: 0 }
  })
  const [message, setMessage] = useState<string | null>(null)
  const setSelected = (next: Selection) => {
    select(next)
    setMessage(null)
  }
  /** Where a word sent from the Words panel was found, for its form. */
  const origin = (word: string) => (request && same(request.word, word) ? { context: request.context, source: request.source } : { context: '', source: null })
  const [dictionary, setDictionary] = useState<{ word: string; entries: DictionaryEntry[] } | null>(null)
  const [available, setAvailable] = useState(false)
  const [found, setFound] = useState<{ query: string; results: DictionarySearchResult[] } | null>(null)

  useEffect(() => {
    void window.verdandi.dictionary.status().then((status) => setAvailable(status.available), () => {})
  }, [])

  const tags = useMemo(() => {
    const counts = new Map<string, number>()
    for (const entry of lexicon) for (const name of entry.tags) counts.set(name, (counts.get(name) ?? 0) + 1)
    return [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
  }, [lexicon])

  const shown = useMemo(() => {
    const list = lexicon.filter((entry) => matchesLexiconQuery(entry, query) && (tag === null || entry.tags.includes(tag)))
    if (order !== 'alphabet') list.sort((a, b) => (order === 'newest' ? -1 : 1) * a.added.localeCompare(b.added) || a.word.localeCompare(b.word))
    return list
  }, [lexicon, query, tag, order])

  const entry = selected?.kind === 'saved' ? lexicon.find((item) => same(item.word, selected.word)) ?? null : null
  const plainQuery = query.trim() && !query.includes(':') ? query.trim() : ''
  const exact = plainQuery ? lexicon.find((item) => same(item.word, plainQuery)) : undefined

  // The dictionary's entry for the word shown (saved, or being added), beside it.
  const lookupWord = entry?.word ?? (selected?.kind === 'new' && selected.word.trim() ? selected.word.trim() : null)
  useEffect(() => {
    if (!lookupWord || !available) return
    let active = true
    window.verdandi.dictionary.lookup(lookupWord).then(
      (entries) => { if (active) setDictionary({ word: lookupWord, entries }) },
      () => { if (active) setDictionary(null) },
    )
    return () => {
      active = false
    }
  }, [lookupWord, available])
  const dictionaryEntries = dictionary && lookupWord && same(dictionary.word, lookupWord) ? dictionary.entries : []

  // Words in the dictionary that start with what is typed, to add to the saved words.
  useEffect(() => {
    if (!plainQuery || !available) return
    let active = true
    const timer = window.setTimeout(() => {
      window.verdandi.dictionary.search(plainQuery, 30).then((results) => { if (active) setFound({ query: plainQuery, results }) }, () => {})
    }, 200)
    return () => {
      active = false
      window.clearTimeout(timer)
    }
  }, [plainQuery, available])
  const dictionaryResults = found && plainQuery && found.query === plainQuery ? found.results : []
  const savedWords = useMemo(() => new Map(lexicon.map((item) => [item.word.toLocaleLowerCase(), item.word])), [lexicon])

  const addNew = (word: string, definition = '') => setSelected({ kind: 'new', word, definition, key: Date.now() })

  return (
    <div className="lexicon-panel-body" data-entry={selected !== null}>
      <aside className="lexicon-panel-list">
        <div className="lexicon-panel-search">
          <Search size={14} aria-hidden="true" />
          <input value={query} placeholder="Search or add a word" title="Searches saved words and the dictionary. tag:, syn:, word: and def: narrow it." aria-label="Search saved words and the dictionary"
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key !== 'Enter') return
              // Else the same key press would go on to submit the new word's form, which takes the focus.
              event.preventDefault()
              if (exact) setSelected({ kind: 'saved', word: exact.word })
              else if (plainQuery) addNew(plainQuery)
            }} />
        </div>
        <div className="lexicon-panel-tools">
          <select value={order} onChange={(event) => setOrder(event.target.value as Order)} aria-label="Order">
            <option value="alphabet">A to Z</option>
            <option value="newest">Newest first</option>
            <option value="oldest">Oldest first</option>
          </select>
          <span className="lexical-hint">{shown.length.toLocaleString()} shown</span>
          <button type="button" className="find-text-button" onClick={() => addNew(plainQuery && !exact ? plainQuery : '')}>
            <Plus size={13} aria-hidden="true" /> New word
          </button>
        </div>
        {tags.length > 0 && (
          <div className="lexicon-panel-tags">
            {tags.map(([name, count]) => (
              <button key={name} type="button" className="term-chip" aria-pressed={tag === name} onClick={() => setTag(tag === name ? null : name)}>
                {name} <span className="lexical-hint">{count}</span>
              </button>
            ))}
          </div>
        )}
        {!selected && message && <p className="lexical-message" role="status">{message}</p>}
        <div className="lexicon-panel-scroll">
          <ul className="lexicon-list">
            {plainQuery && !exact && (
              <li>
                <button type="button" className="lexicon-add" onClick={() => addNew(plainQuery)}><Plus size={13} aria-hidden="true" /> Add “{plainQuery}”</button>
              </li>
            )}
            {shown.map((item) => (
              <li key={item.word}>
                <button type="button" aria-current={selected?.kind === 'saved' && same(selected.word, item.word) ? 'true' : undefined}
                  onClick={() => setSelected({ kind: 'saved', word: item.word })}>
                  <strong>{item.word}</strong>
                  {item.tags.length > 0 && <em>{item.tags.join(', ')}</em>}
                  <span>{item.definition}</span>
                </button>
              </li>
            ))}
            {lexicon.length === 0 && <li className="lexical-message">No saved words yet. Type one above to add it.</li>}
          </ul>
          {dictionaryResults.length > 0 && (
            <>
              <h3 className="lexical-section-title lexicon-found-title"><BookOpen size={13} aria-hidden="true" /> In the dictionary</h3>
              <ul className="lexicon-list lexicon-found">
                {dictionaryResults.map((result, index) => {
                  const saved = savedWords.get(result.word.toLocaleLowerCase())
                  return (
                    <li key={`${result.word}|${result.pos ?? ''}|${index}`}>
                      <button type="button" title={saved ? 'Already saved: show it' : `Add “${result.word}” to your saved words`}
                        aria-current={selected?.kind === 'new' && same(selected.word, result.word) ? 'true' : undefined}
                        onClick={() => (saved ? setSelected({ kind: 'saved', word: saved }) : addNew(result.word, firstSense(result.gloss)))}>
                        <strong>{result.word} {saved ? <Check size={12} aria-label="saved" /> : <Plus size={12} aria-label="add" />}</strong>
                        {result.pos && <em>{result.pos}</em>}
                        <span>{result.gloss}</span>
                      </button>
                    </li>
                  )
                })}
              </ul>
            </>
          )}
        </div>
      </aside>
      <section className="lexicon-panel-entry">
        <button type="button" className="link-button lexicon-panel-back" onClick={() => setSelected(null)}><ArrowLeft size={13} aria-hidden="true" /> All saved words</button>
        {message && <p className="lexical-message" role="status">{message}</p>}
        {selected?.kind === 'new' && (
          <LexiconForm key={selected.key} word={selected.word} definition={selected.definition} {...origin(selected.word)} entries={null} saved={null} editableWord
            onSaved={(text, word) => {
              onChanged()
              if (word) setSelected({ kind: 'saved', word })
              setMessage(text)
            }} />
        )}
        {entry && (
          <>
            <LexiconForm key={`${entry.word}|${entry.added}`} word={entry.word} {...origin(entry.word)} entries={null} saved={entry}
              onSaved={(text, word) => {
                onChanged()
                if (!word) setSelected(null)
                setMessage(text)
              }} />
            <button type="button" className="link-button" onClick={() => onLookup(entry.word)}>Open in the Words panel</button>
            {entry.source && <p className="lexical-hint" title={entry.source}>From {entry.source}{entry.added ? ` · saved ${entry.added}` : ''}</p>}
          </>
        )}
        {dictionaryEntries.length > 0 && (
          <div className="lexicon-panel-dictionary">
            <h3 className="lexical-section-title">In the dictionary</h3>
            {dictionaryEntries.slice(0, 4).map((item) => (
              <section key={item.id} className="lexical-entry">
                <h3>{item.pos ?? 'unclassified'}</h3>
                <ol>
                  {item.senses.filter((sense) => sense.glosses.length > 0).slice(0, 6).map((sense, index) => <li key={index}>{sense.glosses.join('; ')}</li>)}
                </ol>
              </section>
            ))}
          </div>
        )}
        {!selected && <p className="lexical-message">Choose a word, or add a new one.</p>}
      </section>
    </div>
  )
}
