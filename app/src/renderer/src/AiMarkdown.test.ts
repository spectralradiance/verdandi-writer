import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'

import { AiMarkdown } from './AiMarkdown'

const render = (text: string) => renderToStaticMarkup(createElement(AiMarkdown, { text }))

describe('AiMarkdown', () => {
  it('renders headings, emphasis, lists and code', () => {
    const html = render('## Notes\n\nSome **bold** and `code`.\n\n- one\n- two\n\n```\nx = 1\n```')
    expect(html).toContain('<h2>Notes</h2>')
    expect(html).toContain('<strong>bold</strong>')
    expect(html).toContain('<code>code</code>')
    expect(html).toContain('<li>one</li>')
    expect(html).toContain('<pre><code>x = 1\n</code></pre>')
  })

  it('renders GitHub-flavoured tables', () => {
    const html = render('| a | b |\n|---|---|\n| 1 | 2 |')
    expect(html).toContain('<table>')
    expect(html).toContain('<td>2</td>')
  })

  it('keeps raw HTML escaped', () => {
    const html = render('<script>alert(1)</script> <b onclick="x()">hi</b>')
    expect(html).not.toContain('<script>')
    expect(html).not.toContain('<b onclick')
  })

  it('shows images as links instead of loading them', () => {
    const html = render('![chart](https://example.com/c.png?q=secret) ![local](file:///c:/x.png)')
    expect(html).not.toContain('<img')
    expect(html).toContain('<a href="https://example.com/c.png?q=secret" target="_blank" rel="noreferrer noopener">chart</a>')
    expect(html).not.toContain('file:')
  })

  it('opens links in a new window, which the main process sends to the browser', () => {
    expect(render('[site](https://example.com)')).toContain('target="_blank"')
  })

  it('drops unsafe link protocols', () => {
    expect(render('[x](javascript:alert(1))')).not.toContain('javascript:')
  })
})
