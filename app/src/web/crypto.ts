// node:crypto for the web build: only what the document code calls. randomBytes gives random
// hex for temporary names; createHash only names folders on this device (snapshots), so a
// fast non-cryptographic hash stands in for SHA-1 there.

class Bytes extends Uint8Array {
  override toString(encoding?: string): string {
    if (encoding === 'hex') return Array.from(this, (byte) => byte.toString(16).padStart(2, '0')).join('')
    return new TextDecoder().decode(this)
  }
}

export function randomBytes(size: number): Bytes {
  const bytes = new Bytes(size)
  crypto.getRandomValues(bytes)
  return bytes
}

export function randomUUID(): string {
  return crypto.randomUUID()
}

/** cyrb53, run with four seeds for a 128-bit name. Not for security. */
function cyrb53(text: string, seed: number): number {
  let h1 = 0xdeadbeef ^ seed
  let h2 = 0x41c6ce57 ^ seed
  for (let i = 0; i < text.length; i++) {
    const ch = text.charCodeAt(i)
    h1 = Math.imul(h1 ^ ch, 2654435761)
    h2 = Math.imul(h2 ^ ch, 1597334677)
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909)
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909)
  return 4294967296 * (2097151 & h2) + (h1 >>> 0)
}

// Callers name an algorithm and an encoding (sha1, hex); this ignores both and gives 56 hex digits.
export function createHash() {
  let text = ''
  const hash = {
    update(more: string) {
      text += more
      return hash
    },
    digest() {
      return [1, 2, 3, 4].map((seed) => cyrb53(text, seed).toString(16).padStart(14, '0')).join('')
    },
  }
  return hash
}

export default { createHash, randomBytes, randomUUID }
