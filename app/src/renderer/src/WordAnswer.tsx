import { useEffect, useMemo, useState } from 'react'

import { describeAnswer, parseWordQuestion, type WordAnswer as Answer, type WordGroup } from '../../shared/wordQuestion'
import { AiMarkdown } from './AiMarkdown'
import { useAiRun } from './aiRun'
import { errorMessage } from './target'

export const EXAMPLE_QUESTIONS = ['other words for summer', 'adjectives that start with t and describe a color', 'etymology of truth and trust']

/** Words to look up; the replaceable ones also have a button that puts them in the text. */
export function WordChips({ words, onLookup, onReplace }: {
  words: { word: string; title?: string }[]
  onLookup: (word: string) => void
  onReplace?: (word: string) => void
}) {
  return (
    <div className="chips">
      {words.map(({ word, title }) => (
        <span key={word} className="chip">
          <button type="button" title={title} onClick={(event) => (event.altKey && onReplace ? onReplace(word) : onLookup(word))}>{word}</button>
          {onReplace && (
            <button type="button" className="chip-replace" title={`Replace with “${word}”`} onClick={() => onReplace(word)}>↵</button>
          )}
        </span>
      ))}
    </div>
  )
}

interface WordAnswerProps {
  question: string
  /** The dictionary can be searched; without it only the AI can answer. */
  available: boolean
  onLookup: (word: string) => void
  onReplace: (word: string) => boolean
}

/**
 * The answer to a question typed in the search box. The dictionary answers at once, on this
 * computer; the AI adds to that only when asked, working from what the dictionary found.
 */
export function WordAnswer({ question, available, onLookup, onReplace }: WordAnswerProps) {
  const understood = useMemo(() => parseWordQuestion(question) !== null, [question])
  const searching = understood && available
  const [answer, setAnswer] = useState<Answer | null>(null)
  const [failure, setFailure] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const { run, start, cancel } = useAiRun()
  const running = run?.status === 'running'

  useEffect(() => {
    if (!searching) return
    let active = true
    window.verdandi.dictionary.ask(question).then(
      (result) => { if (active) setAnswer(result) },
      (reason: unknown) => { if (active) setFailure(errorMessage(reason)) },
    )
    return () => {
      active = false
    }
  }, [question, searching])

  const replace = (word: string) => setNotice(onReplace(word) ? null : 'Put the cursor on a word in the text first.')
  const waiting = searching && !answer && !failure

  return (
    <div className="word-answer" aria-label="Answer">
      <h2 className="word-answer-question">{question}</h2>
      {waiting && <p className="lexical-message">Looking through the dictionary…</p>}
      {failure && <p className="lexical-message status-error">{failure}</p>}
      {answer && <p className="word-answer-summary">{answer.summary}</p>}
      {!understood && <p className="lexical-message">There is no entry for this, and it isn’t a question the dictionary can answer by itself. The AI can try.</p>}

      <div className="word-answer-ai">
        <button type="button" disabled={running || waiting} onClick={() => void start('ask', { question, findings: describeAnswer(answer) })}
          title="Sends the question and what the dictionary found, nothing from your documents, to the model Word choice uses">
          {understood ? 'Summarize with AI' : 'Ask the AI'}
        </button>
        {running && <button type="button" className="link-button" onClick={cancel}>Cancel</button>}
      </div>
      {run && (
        <section className="ai-result">
          <div className="ai-provenance">{run.provenance ?? (running ? 'Starting…' : '')}</div>
          {run.notices.map((text, index) => <p key={index} className="lexical-hint">{text}</p>)}
          {run.text && <AiMarkdown text={run.text} />}
          {run.status === 'cancelled' && <p className="lexical-hint">Stopped.</p>}
          {run.status === 'error' && run.error && <p className="lexical-message status-error">{run.error}</p>}
        </section>
      )}

      {notice && <p className="lexical-message status-error">{notice}</p>}
      {answer?.origins.map((origin) => (
        <section key={origin.word} className="lexical-entry">
          <h3>{origin.word}</h3>
          {origin.steps.length > 0 && (
            <ol className="etymology-tree">
              {origin.steps.map((step, index) => (
                <li key={index}>
                  <span className="etymology-language">{step.language}</span>
                  <span className="word-answer-term">{step.term}{step.gloss && <em> “{step.gloss}”</em>}</span>
                </li>
              ))}
            </ol>
          )}
          {origin.prose && <p className="etymology-prose">{origin.prose}</p>}
          <button type="button" className="link-button" onClick={() => onLookup(origin.word)}>
            {origin.others ? `Full entry, with ${origin.others} other ${origin.others === 1 ? 'etymology' : 'etymologies'}` : 'Full entry'}
          </button>
        </section>
      ))}
      {answer?.groups.map((group, index) => (
        <AnswerGroup key={index} group={group} onLookup={onLookup} onReplace={group.replaceable ? replace : undefined} />
      ))}
    </div>
  )
}

function AnswerGroup({ group, onLookup, onReplace }: { group: WordGroup; onLookup: (word: string) => void; onReplace?: (word: string) => void }) {
  return (
    <section className="lexical-entry">
      <h3>{group.label}</h3>
      {group.note && <p className="lexical-hint">{group.note}</p>}
      <WordChips words={group.words.map(({ word, gloss }) => ({ word, title: gloss || undefined }))} onLookup={onLookup} onReplace={onReplace} />
      {group.total > group.words.length && (
        <p className="lexical-hint word-answer-more">The first {group.words.length} of {group.total.toLocaleString()}. Add to the question to narrow it, such as “that start with s”.</p>
      )}
    </section>
  )
}
