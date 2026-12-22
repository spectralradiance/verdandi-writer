// Text as a voice should be given it. English voices spell Greek out by the names of its letters,
// and letters such as ḗ by their code ("letter one E one seven"), so words in other scripts are
// said by their transliteration, spelled in letters the voices read as sounds.

/** Scripts an English voice can't read. */
const FOREIGN = '\\p{Script=Greek}\\p{Script=Hebrew}\\p{Script=Arabic}\\p{Script=Devanagari}\\p{Script=Cyrillic}\\p{Script=Han}\\p{Script=Hiragana}\\p{Script=Katakana}'
const FOREIGN_WORD = `-?[${FOREIGN}][${FOREIGN}\\p{M}]*(?:[-’'][${FOREIGN}][${FOREIGN}\\p{M}]*)*-?`
const FOREIGN_RUN = `${FOREIGN_WORD}(?: ${FOREIGN_WORD})*`

/** Foreign words with their transliteration after them: δαίμων (daímōn, "spirit"). */
const GLOSSED = new RegExp(`(${FOREIGN_RUN}) ?\\( ?([^\\s"“”(),;][^"“”(),;]*)([^()]*)(\\)?)(?=(.?.?))`, 'gu')
const ALONE = new RegExp(FOREIGN_RUN, 'gu')

const GREEK = /\p{Script=Greek}/u
const LETTERS: Record<string, string> = {
  α: 'a', β: 'b', γ: 'g', δ: 'd', ε: 'e', ζ: 'z', η: 'ē', θ: 'th', ι: 'i', κ: 'k', λ: 'l', μ: 'm', ν: 'n', ξ: 'x',
  ο: 'o', π: 'p', ρ: 'r', σ: 's', ς: 's', τ: 't', υ: 'y', φ: 'ph', χ: 'kh', ψ: 'ps', ω: 'ō',
}

/** Greek in Latin letters, without its accents. */
function transliterate(greek: string): string {
  return greek.normalize('NFD').toLowerCase()
    // A rough breathing is an h before the word (after a first rho).
    .replace(/(^|[ -])(\p{Script=Greek}{1,2})\u0314/gu, (_match, before: string, start: string) => (start === 'ρ' ? `${before}rh` : `${before}h${start}`))
    .replace(/\p{M}/gu, '')
    .replace(/([αεο])υ/g, '$1u')
    .replace(/γ(?=[γκξχ])/g, 'n')
    .replace(/\p{Script=Greek}/gu, (letter) => LETTERS[letter] ?? '')
}

/** A transliterated Greek word, respelled where an English voice would misread it. */
function sayGreek(word: string): string {
  const plain = word.normalize('NFD')
    .replace(/[eE][\u0304\u0302]/g, (letter) => (letter[0] === 'E' ? 'Ee' : 'ee'))
    .replace(/([oO])[\u0304\u0302]/g, '$1\u0304')
    .replace(/[\u0300\u0302\u0308\u0313\u0314\u0342]/g, '')
    // Accents help the voice place the stress, except on a diphthong's second letter.
    .replace(/([aeoAEO][iu])\u0301/g, '$1')
    .replace(/ee\u0301/g, 'ee')
    .replace(/\u0304\u0301/g, '\u0304')
    .normalize('NFC')
    .replace(/kh/g, 'k').replace(/Kh/g, 'K')
    .replace(/sch/g, 'sk').replace(/ch(?=ai|ei|ee)/g, 'k')
    // Greek -is is "iss", not "iz"; -ōē keeps both its vowels.
    .replace(/is$/, 'iss').replace(/ōee$/, 'oey')
  return plain === 'eu' ? 'yoo' : plain === 'a-' ? 'ah' : plain
}

const POWER_DIGITS = '⁰¹²³⁴⁵⁶⁷⁸⁹'

/** Signs and letters voices skip or spell out: ḗ keeps its length, others their base letter; 10⁻⁴³ is said as a power. */
function plainLetters(text: string): string {
  return text
    .replace(/(?<=\d)(⁻?)([⁰¹²³⁴⁵⁶⁷⁸⁹]+)/g, (match, minus: string, digits: string) => (
      minus || digits.length > 1 ? ` to the ${minus ? 'minus ' : ''}${[...digits].map((digit) => POWER_DIGITS.indexOf(digit)).join('')}` : match))
    // Markdown's escape before the star of a reconstructed word.
    .replace(/\\ ?\*?/g, '')
    .replace(/[ꜣꜥ]/g, 'a')
    .replace(/[\u1e00-\u1eff]/g, (letter) => {
      const base = letter.normalize('NFD')
      return (base[0] + (base.includes('\u0304') ? '\u0304' : '')).normalize('NFC')
    })
    .replace(/(?<=\p{L})ʰ/gu, 'h').replace(/(?<=\p{L})ʷ/gu, 'w')
    .replace(/(?<=\p{Ll}h)[₁₂₃]/gu, '')
}

/** What to say for a piece of text. The text itself is unchanged for every piece without such words. */
export function pronounceable(text: string): string {
  const said = plainLetters(text
    .replace(GLOSSED, (_match, script: string, translit: string, rest: string, close: string, next: string) => {
      const name = translit.trimEnd()
      const word = GREEK.test(script) ? name.split(' ').map(sayGreek).join(' ') : name
      // The brackets go: the word is said as part of the sentence, its meaning after a comma.
      const pause = close && /^ ?[\p{L}\p{N}]/u.test(next) ? ',' : ''
      return word + rest.trimEnd() + pause
    })
    .replace(ALONE, (script) => {
      // One letter is a symbol, and is said by its name: π, Δ.
      if (/^\p{Script=Greek}$/u.test(script)) return script
      return GREEK.test(script) ? transliterate(script).split(' ').map(sayGreek).join(' ') : ''
    }))
    .replace(/\( ?[,;] ?/g, '(').replace(/\( ?\)/g, '').replace(/ +/g, ' ').trim()
  return /[\p{L}\p{N}]/u.test(said) ? said : text
}
