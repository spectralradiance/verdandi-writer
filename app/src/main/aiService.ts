import { EventEmitter } from 'node:events'

import type { AiServiceStatus, GpuStatus, ProviderStatus } from '../shared/ipc'

const POLL_MS = 10_000
const LOG_LINES = 400

interface ServiceDependencies {
  providers: () => Promise<ProviderStatus[]>
  gpu: () => Promise<GpuStatus>
  /** Cancels whatever is running, when the AI is turned off. */
  cancelAll: () => void
}

/**
 * Whether the AI is on, what it can use (providers, the graphics card) and a log of its
 * runs, for the AI panel and Settings. It is on from launch until turned off there.
 */
export class AiService extends EventEmitter<{ status: [AiServiceStatus] }> {
  private readonly deps: ServiceDependencies
  private readonly lines: string[] = []
  private timer: NodeJS.Timeout | null = null
  private current: AiServiceStatus = { state: 'stopped', health: null, error: null }

  constructor(deps: ServiceDependencies) {
    super()
    this.deps = deps
  }

  get enabled(): boolean {
    return this.current.state === 'online'
  }

  getStatus(): AiServiceStatus {
    return this.current
  }

  getLogs(): string[] {
    return [...this.lines]
  }

  /** A line for the log in Settings: which model ran and how it went, never the writing itself. */
  log(line: string): void {
    this.lines.push(`${new Date().toLocaleTimeString()}  ${line}`)
    if (this.lines.length > LOG_LINES) this.lines.shift()
  }

  async start(): Promise<void> {
    if (this.enabled) return
    this.log('AI turned on')
    this.set({ state: 'online', health: null, error: null })
    await this.refresh()
  }

  stop(): void {
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    if (!this.enabled) return
    this.deps.cancelAll()
    this.log('AI turned off')
    this.set({ state: 'stopped', health: null, error: null })
  }

  /** Looks again at what can be used: every few seconds, and at once when a key or address changes. */
  async refresh(): Promise<void> {
    if (!this.enabled) return
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    const [providers, gpu] = await Promise.all([this.deps.providers(), this.deps.gpu()])
    if (!this.enabled) return
    this.set({ state: 'online', health: { gpu, providers }, error: null })
    if (this.timer) clearTimeout(this.timer)
    this.timer = setTimeout(() => void this.refresh(), POLL_MS)
  }

  private set(status: AiServiceStatus): void {
    this.current = status
    this.emit('status', status)
  }
}
