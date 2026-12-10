import { useEffect, useState } from 'react'

import type { SpellingState } from '../../shared/ipc'
import { MAX_SPELLING_LANGUAGES, type SpellingPreferences } from '../../shared/preferences'

/** "English (United Kingdom)" for en-GB, in the app's own language; the tag itself if the name is unknown. */
function languageName(tag: string): string {
  try {
    return new Intl.DisplayNames([navigator.language], { type: 'language' }).of(tag) ?? tag
  } catch {
    return tag
  }
}

/** The system's name, for "Same as …". */
const SYSTEM_NAME: Record<string, string> = { win32: 'Windows', darwin: 'macOS' }

/** Settings › Spelling: the checker on or off, its languages, and the personal dictionary. */
export function SpellingSettings({ spelling, onChange }: { spelling: SpellingPreferences; onChange: (spelling: SpellingPreferences) => void }) {
  const [state, setState] = useState<SpellingState | null>(null)
  const [newWord, setNewWord] = useState('')
  const platform = window.verdandi.window.platform
  const system = SYSTEM_NAME[platform] ?? 'the system'

  useEffect(() => {
    void window.verdandi.spelling.state().then(setState)
  }, [])

  const setWords = (words: string[]) => setState((current) => current && { ...current, words })
  const addWord = () => {
    const word = newWord.trim()
    if (!word || /\s/.test(word)) return
    void window.verdandi.spelling.addWord(word).then(setWords)
    setNewWord('')
  }
  const languages = spelling.languages
  const choices = (state?.available ?? []).filter((tag) => !languages.includes(tag))

  return (
    <div className="settings-section">
      <label className="settings-row">
        <span className="settings-label">Check spelling</span>
        <span>
          <input type="checkbox" checked={spelling.enabled} onChange={(event) => onChange({ ...spelling, enabled: event.target.checked })} />
          {' '}Underline misspelled words as you type
        </span>
      </label>
      <div className="settings-row spelling-languages">
        <span className="settings-label">Languages</span>
        {platform === 'darwin' ? (
          <span className="lexical-hint">macOS picks the language from what you write.</span>
        ) : (
          <div className="chips spelling-chips">
            {languages.length === 0 && (
              <span className="lexical-hint">
                Same as {system}{state?.systemLanguage ? ` (${languageName(state.systemLanguage)})` : ''}
              </span>
            )}
            {languages.map((tag) => (
              <span key={tag} className="chip" title={tag}>
                <span className="chip-text">{languageName(tag)}</span>
                <button type="button" className="chip-replace" aria-label={`Remove ${languageName(tag)}`} disabled={!spelling.enabled}
                  onClick={() => onChange({ ...spelling, languages: languages.filter((other) => other !== tag) })}>×</button>
              </span>
            ))}
            <select
              value=""
              aria-label="Add a language"
              disabled={!spelling.enabled || !state || languages.length >= MAX_SPELLING_LANGUAGES}
              onChange={(event) => event.target.value && onChange({ ...spelling, languages: [...languages, event.target.value] })}
            >
              <option value="">{languages.length >= MAX_SPELLING_LANGUAGES ? `Up to ${MAX_SPELLING_LANGUAGES} languages` : 'Add a language…'}</option>
              {choices
                .map((tag) => ({ tag, name: languageName(tag) }))
                .sort((a, b) => a.name.localeCompare(b.name))
                .map(({ tag, name }) => <option key={tag} value={tag}>{name === tag ? tag : `${name} — ${tag}`}</option>)}
            </select>
          </div>
        )}
      </div>
      <div className="settings-row spelling-dictionary">
        <span className="settings-label">Your dictionary</span>
        <div className="spelling-dictionary-body">
          <form className="spelling-add" onSubmit={(event) => { event.preventDefault(); addWord() }}>
            <input value={newWord} placeholder="Add a word" aria-label="Word to add" spellCheck={false} onChange={(event) => setNewWord(event.target.value)} />
            <button type="submit" disabled={!newWord.trim() || /\s/.test(newWord.trim())}>Add</button>
          </form>
          {state && state.words.length === 0 && (
            <span className="lexical-hint">No words yet. Right-click an underlined word and choose Add to dictionary.</span>
          )}
          {state && state.words.length > 0 && (
            <div className="chips spelling-chips spelling-words">
              {state.words.map((word) => (
                <span key={word} className="chip">
                  <span className="chip-text">{word}</span>
                  <button type="button" className="chip-replace" aria-label={`Remove “${word}” from the dictionary`}
                    onClick={() => void window.verdandi.spelling.removeWord(word).then(setWords)}>×</button>
                </span>
              ))}
            </div>
          )}
        </div>
      </div>
      <p className="lexical-hint">
        Spelling is checked in documents and other text boxes, and a flagged word&rsquo;s right-click menu offers corrections.
        {platform === 'win32' && ' A language Windows has no dictionary for is downloaded the first time it is used.'}
      </p>
    </div>
  )
}
