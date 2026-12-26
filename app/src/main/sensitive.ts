/**
 * Spots files that hold passwords, keys or card numbers, so "Ask my notes" can
 * leave them out of its index. Returns why, in words that never repeat the
 * secret itself. It errs towards leaving a file out: the panel lists every file
 * left out, and any of them can be let back in.
 */

const KEY_PATTERNS = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  /\b(?:sk|pk|rk)[-_](?:ant-|live[-_]|test[-_]|proj-)?[A-Za-z0-9_-]{20,}/,
  /\bgh[pousr]_[A-Za-z0-9]{30,}/,
  /\bgithub_pat_[A-Za-z0-9_]{30,}/,
  /\bAKIA[0-9A-Z]{16}\b/,
  /\bAIza[0-9A-Za-z_-]{35}/,
  /\bxox[abprs]-[A-Za-z0-9-]{10,}/,
  /\beyJ[A-Za-z0-9_-]{15,}\.eyJ[A-Za-z0-9_-]{15,}\./,
]

/** "password: x", "pw = x", "login - x", "passcode x9…"; the value is a single run without spaces. */
const LABELLED = /(?:^|[^\p{L}])(?:pass ?(?:word|code|phrase)|passwd|pwd?|pin(?: ?(?:code|number))?|api[ _-]?key|secret[ _-]?key|access[ _-]?token|auth[ _-]?token|recovery (?:code|key)|security code|cvv)s?[ \t]*(?:is[ \t]*)?[:=][ \t]*\n?[ \t]*(\S{3,})[ \t]*(?:$|[\s,;])/gimu
/** A user name or address on one line and one unspaced run, with a digit or symbol in it, on the next. */
const LOGIN_PAIR = /^[ \t]*(?:(?:user ?(?:name)?|login|e-?mail|account)[ \t]*[:=-][ \t]*)?[\w.+-]+@[\w-]+\.[\w.]+[ \t]*(?:\n[ \t]*|[ \t]*[:/|,][ \t]*|[ \t]+)([^\s@]{5,40})[ \t]*$/gim
/** A line ending in "password" or "passwords" with one unspaced run on the next line that has anything. */
const HEADED = /(?:^|[^\p{L}])(pass ?(?:words?|codes?|phrases?))[ \t]*:?[ \t]*\n\s*(\S{5,40})[ \t]*(?:\n|$)/gimu
const LOGIN_LABEL = /^[ \t]*(?:user ?(?:name|id)?|login|log-in)[ \t]*[:=][ \t]*\S+/im

/** Looks chosen or generated rather than written: letters with digits, or symbols inside. Web addresses don't count. */
function looksSecret(value: string): boolean {
  if (/^(?:https?:|www\.)/i.test(value) || /^\W+$/.test(value)) return false
  return /\d/.test(value) || /[!#$%^&*+=~@]/.test(value) || /\p{Ll}\p{Lu}/u.test(value)
}

function passesLuhn(digits: string): boolean {
  let sum = 0
  for (let index = 0; index < digits.length; index += 1) {
    let digit = Number(digits[digits.length - 1 - index])
    if (index % 2 === 1) {
      digit *= 2
      if (digit > 9) digit -= 9
    }
    sum += digit
  }
  return sum % 10 === 0
}

function hasCardNumber(text: string): boolean {
  // Visa, Mastercard, Amex and Discover numbers, together or in groups.
  for (const match of text.matchAll(/(?<![\d.,/-])(?:\d{4}([ -]?)\d{4}\1\d{4}\1\d{4}|3[47]\d{2}([ -]?)\d{6}\2\d{5})(?![\d.,/-]\d|\d)/g)) {
    const digits = match[0].replace(/\D/g, '')
    if (/^(?:4|5[1-5]|2[2-7]|3[47]|6(?:011|5))/.test(digits) && passesLuhn(digits)) return true
  }
  return /(?:^|\D)\d{3}-\d{2}-\d{4}(?:\D|$)/.test(text) && /social security|\bssn\b/i.test(text)
}

export function sensitiveReason(text: string): string | null {
  if (KEY_PATTERNS.some((pattern) => pattern.test(text))) return 'looks like it holds an access key'
  if (hasCardNumber(text)) return 'looks like it holds a card or identity number'
  for (const match of text.matchAll(LABELLED)) {
    if (looksSecret(match[1]) || LOGIN_LABEL.test(text)) return 'looks like it holds a password'
  }
  for (const match of text.matchAll(HEADED)) {
    // Under a heading in the plural even a plain word may be one.
    if (looksSecret(match[2]) || /s$/i.test(match[1])) return 'looks like it holds a password'
  }
  for (const match of text.matchAll(LOGIN_PAIR)) {
    if (looksSecret(match[1])) return 'looks like it holds a login'
  }
  return null
}
