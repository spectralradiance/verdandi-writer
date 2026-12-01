import { memo } from 'react'
import Markdown, { type Components } from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { READ_TEXT } from './readingSources'

/**
 * A model's reply rendered as Markdown (GitHub-flavoured: tables, task lists, strikethrough).
 *
 * The reply is untrusted text, so raw HTML in it stays escaped (react-markdown's default),
 * and images are shown as links rather than fetched: a remote image URL could carry the
 * text it was asked about off to another server. Links open in the system browser
 * (the main process routes new windows to shell.openExternal).
 */
export const AiMarkdown = memo(function AiMarkdown({ text }: { text: string }) {
  return (
    <div className="ai-text ai-markdown" {...{ [READ_TEXT]: '' }}>
      <Markdown remarkPlugins={[remarkGfm]} components={COMPONENTS}>{text}</Markdown>
    </div>
  )
})

const COMPONENTS: Components = {
  a: ({ href, children }) => <a href={href} target="_blank" rel="noreferrer noopener">{children}</a>,
  img: ({ src, alt }) => (typeof src === 'string' && /^https?:\/\//.test(src)
    ? <a href={src} target="_blank" rel="noreferrer noopener">{alt || src}</a>
    : <span>{alt}</span>),
}
