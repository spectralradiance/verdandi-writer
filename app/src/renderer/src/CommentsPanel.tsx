import { MessageSquarePlus, Trash2, X } from 'lucide-react'
import { useEffect, useRef } from 'react'

import { type DocComment, type LayerComments, stripComments } from '../../shared/comments'
import { layerLabel } from '../../shared/layers'

/** A comment by its layer and id; `at` changes each time it is asked for, so it shows again. */
export interface OpenComment {
  layer: string
  id: string
  at: number
}

function CommentCard({ layer, comment, open, locked, onText, onRemove, onGo }: {
  layer: string
  comment: DocComment
  open: OpenComment | null
  locked: boolean
  onText: (text: string) => void
  onRemove: () => void
  onGo: () => void
}) {
  const box = useRef<HTMLTextAreaElement>(null)
  const isOpen = open?.layer === layer && open.id === comment.id
  const at = isOpen ? open.at : null
  useEffect(() => {
    if (at === null) return
    box.current?.scrollIntoView({ block: 'nearest' })
    box.current?.focus()
  }, [at])
  const quote = stripComments(comment.quote)
  return (
    <li className={`comment-card${isOpen ? ' open' : ''}`}>
      <div className="comment-head">
        <span className="comment-number">{comment.id.slice(1)}</span>
        <button type="button" className="comment-quote" onClick={onGo} disabled={comment.gone}
          title={comment.gone ? 'These words are no longer in the text' : 'Go to these words in the text'}>
          {quote}
        </button>
        {!locked && (
          <button type="button" className="icon-button" onClick={onRemove} aria-label={`Delete the comment on “${quote}”`} title="Delete this comment">
            <Trash2 size={13} aria-hidden="true" />
          </button>
        )}
      </div>
      {comment.gone && <p className="comment-gone">These words are no longer in the text.</p>}
      <textarea ref={box} value={comment.text} readOnly={locked} placeholder="Comment…" aria-label={`Comment on “${quote}”`}
        onChange={(event) => onText(event.target.value)} />
    </li>
  )
}

/** The document's comments beside its text, by layer, in the order of the words they are about. */
export function CommentsPanel({ comments, first, locked, open, onText, onRemove, onGo, onAdd, onClose }: {
  comments: LayerComments
  /** The layer whose comments come first: the one on screen. */
  first: string
  locked: readonly string[]
  open: OpenComment | null
  onText: (layer: string, id: string, text: string) => void
  onRemove: (layer: string, id: string) => void
  onGo: (layer: string, id: string) => void
  /** Comments on the selection; none when the document can't be edited. */
  onAdd?: () => void
  onClose: () => void
}) {
  const layers = Object.keys(comments).sort((a, b) => Number(b === first) - Number(a === first))
  return (
    <aside className="comments-panel" aria-label="Comments">
      <header className="comments-head">
        <span>Comments</span>
        {onAdd && (
          <button type="button" className="icon-button" onMouseDown={(event) => event.preventDefault()} onClick={onAdd}
            aria-label="Add a comment" title="Comment on the selected words, or on the cursor’s paragraph (Ctrl+Alt+M)">
            <MessageSquarePlus size={15} aria-hidden="true" />
          </button>
        )}
        <button type="button" className="icon-button" onClick={onClose} aria-label="Close comments" title="Close"><X size={14} aria-hidden="true" /></button>
      </header>
      <div className="comments-list">
        {layers.length === 0 && <p className="lexical-hint">No comments yet. Select some words and press Ctrl+Alt+M.</p>}
        {layers.map((layer) => (
          <section key={layer}>
            {(layers.length > 1 || layer !== first) && <h3>{layerLabel(layer)}{locked.includes(layer) ? ' · locked' : ''}</h3>}
            <ul>
              {comments[layer].map((comment) => (
                <CommentCard key={comment.id} layer={layer} comment={comment} open={open} locked={!onAdd || locked.includes(layer)}
                  onText={(text) => onText(layer, comment.id, text)} onRemove={() => onRemove(layer, comment.id)} onGo={() => onGo(layer, comment.id)} />
              ))}
            </ul>
          </section>
        ))}
      </div>
    </aside>
  )
}
