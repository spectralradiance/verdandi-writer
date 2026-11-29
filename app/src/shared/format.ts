import type { GpuStatus } from './ipc'

export function formatMegabytes(megabytes: number): string {
  return `${(megabytes / 1024).toFixed(1)} GB`
}

/** Bytes as GB, or MB below one GB. */
export function formatBytes(bytes: number): string {
  const megabytes = bytes / 1024 ** 2
  return megabytes >= 1024 ? formatMegabytes(megabytes) : `${Math.round(megabytes)} MB`
}

/** A token count as "128K" or "8K". */
export function formatTokens(tokens: number): string {
  return tokens >= 1024 ? `${Math.round(tokens / 1024)}K` : String(tokens)
}

export function describeGpu(gpu: GpuStatus): string {
  const device = gpu.devices[0]
  if (!device) return gpu.error ? `No GPU (${gpu.error})` : 'No GPU'
  const name = device.name.replace(/^NVIDIA\s+(GeForce\s+)?/, '')
  return `${name} · ${formatMegabytes(device.memory_free_mb)} free of ${formatMegabytes(device.memory_total_mb)}`
}

export function folderName(path: string): string {
  const parts = path.split(/[\\/]/).filter(Boolean)
  return parts.at(-1) ?? path
}
