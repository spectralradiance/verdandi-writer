import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'

import { SECRET_NAMES, type SecretName } from '../shared/ai'

export interface Cipher {
  available(): boolean
  encrypt(plain: string): Buffer
  decrypt(encrypted: Buffer): string
}

/**
 * API keys, encrypted with the OS (Electron safeStorage uses DPAPI on Windows)
 * in <userData>/keys.json. Values leave this class only as environment
 * variables for the sidecar; the renderer only ever learns whether a key is set.
 */
export class SecretStore {
  private readonly path: string
  private readonly cipher: Cipher
  private stored: Partial<Record<SecretName, string>>

  constructor(path: string, cipher: Cipher) {
    this.path = path
    this.cipher = cipher
    this.stored = this.load()
  }

  /** Whether each key is stored, and whether it can be decrypted (only readable keys reach the sidecar). */
  status(): { name: SecretName; set: boolean; unreadable: boolean }[] {
    return SECRET_NAMES.map((name) => {
      const stored = Boolean(this.stored[name])
      const readable = stored && this.decrypt(name) !== null
      return { name, set: readable, unreadable: stored && !readable }
    })
  }

  set(name: SecretName, value: string | null): void {
    if (!SECRET_NAMES.includes(name)) throw new Error(`Unknown key ${name}`)
    const trimmed = value?.trim() ?? ''
    if (trimmed) {
      if (!this.cipher.available()) throw new Error('This system cannot encrypt keys, so they will not be stored.')
      this.stored[name] = this.cipher.encrypt(trimmed).toString('base64')
    } else {
      delete this.stored[name]
    }
    this.save()
  }

  /** Decrypted keys as environment variables. Unreadable entries are skipped. */
  env(): Record<string, string> {
    const env: Record<string, string> = {}
    for (const name of SECRET_NAMES) {
      const value = this.decrypt(name)
      if (value !== null) env[name] = value
    }
    return env
  }

  /** The key's value, or null when none is stored or it was encrypted by another user, machine or profile. */
  private decrypt(name: SecretName): string | null {
    const encrypted = this.stored[name]
    if (!encrypted) return null
    try {
      return this.cipher.decrypt(Buffer.from(encrypted, 'base64'))
    } catch {
      return null
    }
  }

  private load(): Partial<Record<SecretName, string>> {
    if (!existsSync(this.path)) return {}
    try {
      const raw = JSON.parse(readFileSync(this.path, 'utf8')) as Record<string, unknown>
      const result: Partial<Record<SecretName, string>> = {}
      for (const name of SECRET_NAMES) {
        if (typeof raw[name] === 'string') result[name] = raw[name] as string
      }
      return result
    } catch {
      return {}
    }
  }

  private save(): void {
    mkdirSync(dirname(this.path), { recursive: true })
    const temporary = `${this.path}.tmp`
    writeFileSync(temporary, JSON.stringify(this.stored, null, 2), 'utf8')
    renameSync(temporary, this.path)
  }
}
