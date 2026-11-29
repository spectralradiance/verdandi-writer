// Finding local models to download: Hugging Face GGUF builds, a short list of suggestions,
// and whether a download fits the graphics card. Pure functions, shared by the main process
// (which fetches) and the renderer (which shows them), and reusable on web and mobile.

import type { GpuStatus } from './ipc'

/** A Hugging Face repository with GGUF files, as the search lists it. */
export interface HfModel {
  /** "owner/name". */
  id: string
  downloads: number
  likes: number
  lastModified: string | null
  /** Needs the user to accept terms on huggingface.co, which Ollama can't do. */
  gated: boolean
  /** e.g. "text-generation"; null when the repo doesn't say. */
  task: string | null
}

/** One compression level of a model in a repository. */
export interface HfVariant {
  /** As the file name gives it, e.g. "Q4_K_M"; also the tag Ollama downloads it by. */
  quant: string
  sizeBytes: number
  /** More than one when the build is split into parts, which Ollama doesn't load. */
  parts: number
  /** What to pass to Ollama's pull, e.g. "hf.co/bartowski/SmolLM2-135M-Instruct-GGUF:Q4_K_M". */
  ollamaName: string | null
}

/** A file as Hugging Face's tree listing gives it. */
export interface HfTreeEntry {
  type: string
  path: string
  size: number
}

/** A repository id Hugging Face accepts: "owner/name", letters, digits, dot, dash and underscore. */
export function validRepoId(id: string): boolean {
  return /^[\w.-]+\/[\w.-]+$/.test(id) && !id.includes('..') && id.length <= 200
}

// Quantization names as GGUF builds use them: Q4_K_M, IQ3_XS, Q4_0, F16, BF16, and unsloth's UD- builds.
const QUANT = /(?:^|[-_.])((?:UD-)?(?:I?Q\d(?:_[A-Z0-9]+)*|BF16|F16|F32))(?=[-_.]|$)/i

/** The quantization a GGUF file name states, or null. */
export function parseQuant(fileName: string): string | null {
  const base = fileName.split('/').at(-1)?.replace(/\.gguf$/i, '').replace(/-\d{5}-of-\d{5}$/i, '') ?? ''
  const match = QUANT.exec(base)
  return match ? match[1].toUpperCase() : null
}

/**
 * Groups a repository's GGUF files into compression levels, smallest first. Vision projector
 * files (mmproj) are left out: Ollama fetches them with the model. Builds split into parts
 * (a folder per level, or -00001-of-00003 names) are listed without an Ollama name.
 */
export function variantsFromTree(repo: string, entries: HfTreeEntry[]): HfVariant[] {
  const byQuant = new Map<string, { sizeBytes: number; parts: number }>()
  for (const entry of entries) {
    if (entry.type !== 'file' || !/\.gguf$/i.test(entry.path) || /mmproj/i.test(entry.path)) continue
    const quant = parseQuant(entry.path) ?? (entry.path.includes('/') ? parseQuant(entry.path.split('/')[0]) : null)
    if (!quant) continue
    const current = byQuant.get(quant) ?? { sizeBytes: 0, parts: 0 }
    byQuant.set(quant, { sizeBytes: current.sizeBytes + entry.size, parts: current.parts + 1 })
  }
  return [...byQuant.entries()]
    .map(([quant, { sizeBytes, parts }]) => ({ quant, sizeBytes, parts, ollamaName: parts === 1 ? `hf.co/${repo}:${quant}` : null }))
    .sort((a, b) => a.sizeBytes - b.sizeBytes || a.quant.localeCompare(b.quant))
}

/** A plain description of a quantization, e.g. "4-bit" or "full precision (16-bit)". */
export function describeQuant(quant: string): string {
  const name = quant.replace(/^UD-/, '')
  if (/^(BF16|F16)$/.test(name)) return 'full precision (16-bit)'
  if (name === 'F32') return 'full precision (32-bit)'
  const bits = /^I?Q(\d)/.exec(name)?.[1]
  return bits ? `${bits}-bit` : name
}

export type GpuFit = 'fits' | 'tight' | 'too-big' | 'no-gpu'

// Room for the context's working memory and Ollama's own use, on top of the file itself.
const HEADROOM_BYTES = 1.5 * 1024 ** 3

/**
 * Whether a model of this size runs on the graphics card. Compares against the card's whole
 * memory, not what is free right now, since other models unload when one is needed.
 */
export function gpuFit(sizeBytes: number, gpu: GpuStatus | null | undefined): GpuFit {
  const device = gpu?.devices[0]
  if (!device) return 'no-gpu'
  const total = device.memory_total_mb * 1024 ** 2
  if (sizeBytes + HEADROOM_BYTES <= total) return 'fits'
  if (sizeBytes <= total) return 'tight'
  return 'too-big'
}

export const GPU_FIT_LABEL: Record<GpuFit, string> = {
  'fits': 'Fits your GPU',
  'tight': 'Tight on your GPU',
  'too-big': 'Too big for your GPU',
  'no-gpu': 'Runs on the processor',
}

export const GPU_FIT_DETAIL: Record<GpuFit, string> = {
  'fits': 'Runs entirely on the graphics card, with room for a long context.',
  'tight': 'Fits the graphics card only with a short context; longer ones spill onto the processor and slow down.',
  'too-big': 'Part of it runs on the processor, which is several times slower.',
  'no-gpu': 'No graphics card was found, so it runs on the processor; small models are best.',
}

/** A model from Ollama's own library worth starting with for writing work. */
export interface SuggestedModel {
  /** Ollama's name for it, e.g. "qwen3:8b". */
  name: string
  /** Download size as ollama.com lists it (November 2026). */
  sizeBytes: number
  /** What it's good for, in a few words. */
  note: string
}

const GB = 1024 ** 3

export const SUGGESTED_MODELS: SuggestedModel[] = [
  { name: 'qwen3:4b', sizeBytes: 2.5 * GB, note: 'Small and quick: word choice and short analysis; can use tools' },
  { name: 'gemma3:4b', sizeBytes: 3.4 * GB, note: 'Small and quick; can read images' },
  { name: 'llama3.1:8b', sizeBytes: 4.9 * GB, note: 'All-round; can use tools' },
  { name: 'qwen3:8b', sizeBytes: 5.2 * GB, note: 'All-round; can think first and use tools' },
  { name: 'mistral-nemo:12b', sizeBytes: 7.1 * GB, note: 'Long context (128K); can use tools' },
  { name: 'gemma3:12b', sizeBytes: 8.2 * GB, note: 'Larger, for drafting and analysis; can read images' },
  { name: 'qwen3:14b', sizeBytes: 9.3 * GB, note: 'The largest here; can think first and use tools' },
]
