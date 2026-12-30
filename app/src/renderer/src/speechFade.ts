// The highlight on what is being read aloud, fading in and out. It uses the CSS Custom
// Highlight API, which leaves the page's own markup alone, so it works the same in editors,
// tables and rendered text. Highlights can't be animated, so there is one for each of a few
// strengths (`name-1` to `name-8`, in styles.css) and a range moves through them.

export const STEPS = 8
/** Milliseconds. */
const FADE_IN = 90
const FADE_OUT = 420

/** Finds the range on the page as it is now, or null while it isn't drawn. */
export type FindRange = () => Range | null

interface Mark {
  find: FindRange
  since: number
  /** Its strength, 0 to 1, when `since` began. */
  from: number
  leaving: boolean
}

const still = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false

/** A mark's strength at `now`, 0 to 1. */
export function strength(mark: Pick<Mark, 'since' | 'from' | 'leaving'>, now: number, instant = false): number {
  if (instant) return mark.leaving ? 0 : 1
  const time = Math.max(0, now - mark.since)
  return mark.leaving ? Math.max(0, mark.from - time / FADE_OUT) : Math.min(1, mark.from + time / FADE_IN)
}

export class FadingHighlight {
  private marks: Mark[] = []
  private frame = 0

  private readonly name: string
  private readonly priority: number

  constructor(name: string, priority = 0) {
    this.name = name
    this.priority = priority
  }

  /** Highlights a range, or nothing (null); what was highlighted fades out. */
  show(find: FindRange | null): void {
    const now = performance.now()
    this.leave(now)
    if (find) this.marks.push({ find, since: now, from: 0, leaving: false })
    this.paint()
  }

  /** Fades out a range whose highlight was drawn some other way until now. */
  fadeFrom(find: FindRange): void {
    this.marks.push({ find, since: performance.now(), from: 1, leaving: true })
    this.paint()
  }

  private leave(now: number) {
    this.marks = this.marks.filter((mark) => strength(mark, now) > 0 || !mark.leaving)
      .map((mark) => (mark.leaving ? mark : { ...mark, from: strength(mark, now), since: now, leaving: true }))
  }

  private paint = (): void => {
    cancelAnimationFrame(this.frame)
    const highlights = typeof CSS !== 'undefined' ? CSS.highlights : undefined
    if (!highlights || typeof Highlight === 'undefined') return
    const now = performance.now()
    const instant = still()
    this.marks = this.marks.filter((mark) => !mark.leaving || strength(mark, now, instant) > 0)
    const ranges: Range[][] = Array.from({ length: STEPS }, () => [])
    for (const mark of this.marks) {
      const step = Math.ceil(strength(mark, now, instant) * STEPS)
      const range = step > 0 ? mark.find() : null
      if (range) ranges[step - 1].push(range)
    }
    ranges.forEach((list, index) => {
      const name = `${this.name}-${index + 1}`
      if (list.length === 0) {
        highlights.delete(name)
        return
      }
      const highlight = new Highlight(...list)
      highlight.priority = this.priority
      highlights.set(name, highlight)
    })
    if (this.marks.some((mark) => mark.leaving || strength(mark, now, instant) < 1)) this.frame = requestAnimationFrame(this.paint)
  }
}

/** The sentence, in rendered text and where an editor's own mark has just left. */
export const sentenceHighlight = new FadingHighlight('verdandi-speech')
/** The word, over its sentence. */
export const wordHighlight = new FadingHighlight('verdandi-speech-word', 1)
