/**
 * Splits Wiktionary etymology text into its parts. Many entries begin with an
 * "Etymology tree" block — one "Language term" line per ancestor, oldest first,
 * ending at the word itself — followed by prose and sometimes "Cognates".
 */

export interface EtymologyStep {
  language: string
  term: string
}

export interface Etymology {
  tree: EtymologyStep[]
  prose: string
  cognates: string | null
}

// Template labels that leak into the tree lines, e.g. "Latin nucleuslbor." (learned borrowing).
const TREE_LABEL = /(?:lbor|ubor|obor|bor|inh|der|nom|calque)\.\??$/

// Brackets belong to a reconstructed form (*(s)ker-) or its transcription (*ᚨᚢᚷᚨ (*auga)); in prose they follow a space.
function isTreeLine(line: string): boolean {
  return line.length > 0 && line.length <= 70 && !/[,;“”]|\s\((?!\*)/.test(line) && !/\.\s/.test(line) && / /.test(line)
}

export function parseTreeLine(line: string): EtymologyStep {
  const cleaned = line.trim().replace(TREE_LABEL, '')
  const space = cleaned.replace(/ \(\*[^)]*\)$/, '').lastIndexOf(' ')
  return space < 0
    ? { language: '', term: cleaned }
    : { language: cleaned.slice(0, space), term: cleaned.slice(space + 1) }
}

export function parseEtymology(text: string | null, word = ''): Etymology {
  if (!text) return { tree: [], prose: '', cognates: null }
  let lines = text.split('\n')
  const tree: EtymologyStep[] = []

  if (lines[0]?.trim() === 'Etymology tree') {
    let index = 1
    const target = `english ${word}`.toLocaleLowerCase()
    while (index < lines.length && isTreeLine(lines[index])) {
      const line = lines[index]
      tree.push(parseTreeLine(line))
      index += 1
      if (word && line.replace(TREE_LABEL, '').trim().toLocaleLowerCase() === target) break
    }
    lines = lines.slice(index)
  }

  const cognatesAt = lines.findIndex((line) => line.trim() === 'Cognates')
  const prose = (cognatesAt < 0 ? lines : lines.slice(0, cognatesAt)).join('\n').trim()
  const cognates = cognatesAt < 0 ? null : lines.slice(cognatesAt + 1).join('\n').trim() || null
  return { tree, prose, cognates }
}

const LANGUAGE = String.raw`\p{Lu}[\p{L}-]*(?: \p{Lu}[\p{L}-]*)*`
const ANCESTOR = new RegExp(String.raw`\b(?:[Ff]rom|[Oo]f) (?:the )?(${LANGUAGE}) (\*?(?:\(\p{L}+\))?[\p{L}\p{M}\p{N}₀-₉ʰʷ'’-]+)(?: [mfn]\b)?(?: \((?:[^()“”]*, )?“([^”]+)”)?`, 'gu')

/**
 * The line of descent an etymology's prose gives, newest first. Only its opening
 * sentence and one starting "Ultimately" count: the rest is where entries discuss
 * rejected theories and cognates. The tree isn't used, since it lists the branches
 * of a compound one after another as if each came from the last.
 */
export function etymologyChain(prose: string): (EtymologyStep & { gloss: string | null })[] {
  // A bracketed "(from …)" traces one part of a compound.
  const sentences = prose.replace(/ \(from (?:[^()]|\([^()]*\))*\)/g, '').split(/(?<=[.)])\s+(?=\p{Lu})/u)
  const used = sentences.filter((sentence, index) => index === 0 || /^Ultimately\b/.test(sentence))
  const steps = used.flatMap((sentence) => [...sentence.matchAll(ANCESTOR)])
    .map(([, language, word, gloss]) => ({ language, term: word, gloss: gloss ?? null }))
    .filter((step) => !/^(?:and|or|with|of|from|in|for)$/.test(step.term))
  return steps.filter((step, index) => steps.findIndex((other) => other.language === step.language && other.term === step.term) === index)
}

/** English words an entry is built on or sends the reader to: "true + -th", "More at true, tree", "Doublet of troth". */
export function etymologyPointers({ tree, prose }: Etymology, cognates = ''): string[] {
  const text = `${prose}\n${cognates}`
  const listed = [...text.matchAll(/\b(?:[Mm]ore at|[Dd]oublets? of|[Rr]elated to) ([a-z][a-z' -]*(?:, [a-z][a-z' -]*)*)/g)].flatMap((match) => match[1].split(/, | and /))
  const built = [...text.matchAll(/(?<![\p{L}*-])([a-z]+) \+ (?=-?[a-z])/gu)].map((match) => match[1])
  const inTree = tree.filter((step) => step.language === 'English').map((step) => step.term)
  return [...new Set([...listed, ...built, ...inTree].map((word) => word.trim()))].filter((word) => /^[a-z][a-z' ]*$/.test(word))
}
