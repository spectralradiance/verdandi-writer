import { execFile } from 'node:child_process'

import type { GpuDevice, GpuStatus } from '../shared/ipc'

/**
 * The graphics card, as nvidia-smi reports it: memory used by every process, Ollama's included.
 */
const FIELDS = 'index,name,memory.total,memory.used,memory.free,driver_version'
const CACHE_MS = 5_000

/** Parses `nvidia-smi --query-gpu=<FIELDS> --format=csv,noheader,nounits`. */
export function parseNvidiaSmi(output: string): GpuDevice[] {
  return output.trim().split(/\r?\n/).flatMap((line) => {
    const parts = line.split(',').map((part) => part.trim())
    const [index, total, used, free] = [parts[0], parts[2], parts[3], parts[4]].map((part) => (/^\d+$/.test(part ?? '') ? Number(part) : NaN))
    if (parts.length !== 6 || [index, total, used, free].some(Number.isNaN)) return []
    return [{ index, name: parts[1], memory_total_mb: total, memory_used_mb: used, memory_free_mb: free, driver_version: parts[5] }]
  })
}

function query(): Promise<GpuStatus> {
  return new Promise((resolve) => {
    execFile('nvidia-smi', [`--query-gpu=${FIELDS}`, '--format=csv,noheader,nounits'], { timeout: 5_000, windowsHide: true }, (error, stdout, stderr) => {
      if (error) {
        const reason = (error as NodeJS.ErrnoException).code === 'ENOENT' ? 'nvidia-smi not found' : stderr.trim() || error.message
        resolve({ available: false, devices: [], error: reason })
        return
      }
      const devices = parseNvidiaSmi(stdout)
      resolve({ available: devices.length > 0, devices, error: null })
    })
  })
}

let cached: { at: number; status: Promise<GpuStatus> } | null = null

export function gpuStatus(): Promise<GpuStatus> {
  if (!cached || Date.now() - cached.at > CACHE_MS) cached = { at: Date.now(), status: query() }
  return cached.status
}
