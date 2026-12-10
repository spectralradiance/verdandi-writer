import { describeMetrics, measureText } from '../../shared/readability'
import { layerMarkdown } from '../../shared/layerStats'
import { AiMarkdown } from './AiMarkdown'
import { useAiRun } from './aiRun'

interface StatsReviewProps {
  title: string
  text: string
  layerNames: string[] | null
  layer: string
  /** The layer's name as the dialog shows it. */
  label: string
  /** The document's outline (sections, sizes, opening lines) as Markdown, when it has sections. */
  outline: string | null
}

/**
 * The Statistics dialog's AI review: editorial feedback on the chosen layer as a whole,
 * and a structural read of the document from its outline. The reply streams in here.
 */
export function StatsReview({ title, text, layerNames, layer, label, outline }: StatsReviewProps) {
  const { run, start, cancel } = useAiRun()
  const running = run?.status === 'running'
  const lower = label.toLowerCase()

  const feedback = () => {
    const markdown = layerMarkdown(text, layerNames, layer)
    void start('analyze', {
      document: title,
      section: `The whole ${lower}, section by section`,
      text: markdown,
      metrics: describeMetrics(measureText(markdown)),
    })
  }

  return (
    <div className="settings-section stats-review">
      <p className="lexical-hint">
        Ask the AI to read the document. It uses the first available model in Settings → AI → Routing; the numbers on the other tabs go with it.
      </p>
      <div className="stats-review-actions">
        <button type="button" onClick={feedback} disabled={running}
          title={`Tone, clarity, readability and style across the whole ${lower}`}>
          Feedback on the {lower}
        </button>
        <button type="button" onClick={() => outline && void start('structure', { document: title, outline })} disabled={running || !outline}
          title={outline ? 'Order, balance and gaps across every section, from the outline, sizes and opening lines' : 'The document has no sections'}>
          Structure
        </button>
        {running && <button type="button" className="link-button" onClick={cancel}>Cancel</button>}
      </div>

      {run && (
        <section className="ai-result">
          <div className="ai-provenance">{run.provenance ?? (running ? 'Starting…' : '')}</div>
          {run.notices.map((notice, index) => <p key={index} className="lexical-hint">{notice}</p>)}
          {run.text && <AiMarkdown text={run.text} />}
          {run.status === 'cancelled' && <p className="lexical-hint">Stopped.</p>}
          {run.status === 'error' && run.error && <p className="lexical-message status-error">{run.error}</p>}
          {run.usage && (run.usage.input !== null || run.usage.output !== null) && (
            <p className="lexical-hint">{run.usage.input ?? '?'} tokens in · {run.usage.output ?? '?'} out</p>
          )}
        </section>
      )}
    </div>
  )
}
