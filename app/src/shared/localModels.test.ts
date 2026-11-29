import { describe, expect, it } from 'vitest'

import { HuggingFaceClient } from '../main/huggingFace'
import type { GpuStatus } from './ipc'
import { describeQuant, gpuFit, parseQuant, validRepoId, variantsFromTree } from './localModels'

const GB = 1024 ** 3
const gpu = (totalMb: number): GpuStatus => ({
  available: true,
  error: null,
  devices: [{ index: 0, name: 'Card', memory_total_mb: totalMb, memory_used_mb: 0, memory_free_mb: totalMb, driver_version: '1' } as GpuStatus['devices'][number]],
})

describe('parseQuant', () => {
  it('reads the compression level from GGUF file names', () => {
    expect(parseQuant('Qwen3-8B-Q4_K_M.gguf')).toBe('Q4_K_M')
    expect(parseQuant('SmolLM2-135M-Instruct-IQ3_XS.gguf')).toBe('IQ3_XS')
    expect(parseQuant('SmolLM2-135M-Instruct-f16.gguf')).toBe('F16')
    expect(parseQuant('Qwen3-8B-BF16.gguf')).toBe('BF16')
    expect(parseQuant('Qwen3-8B-UD-Q4_K_XL.gguf')).toBe('UD-Q4_K_XL')
    expect(parseQuant('Q4_K_M/Qwen3-235B-A22B-Q4_K_M-00001-of-00003.gguf')).toBe('Q4_K_M')
    expect(parseQuant('model.gguf')).toBeNull()
  })

  it('describes it plainly', () => {
    expect(describeQuant('Q4_K_M')).toBe('4-bit')
    expect(describeQuant('IQ3_XS')).toBe('3-bit')
    expect(describeQuant('UD-Q6_K_XL')).toBe('6-bit')
    expect(describeQuant('BF16')).toBe('full precision (16-bit)')
  })
})

describe('variantsFromTree', () => {
  it('groups files by level, sums split builds and skips vision projectors', () => {
    const variants = variantsFromTree('owner/Model-GGUF', [
      { type: 'file', path: 'README.md', size: 10 },
      { type: 'file', path: 'Model-Q8_0.gguf', size: 8 * GB },
      { type: 'file', path: 'Model-Q4_K_M.gguf', size: 4 * GB },
      { type: 'file', path: 'mmproj-Model-F16.gguf', size: GB },
      { type: 'directory', path: 'BF16', size: 0 },
      { type: 'file', path: 'BF16/Model-BF16-00001-of-00002.gguf', size: 8 * GB },
      { type: 'file', path: 'BF16/Model-BF16-00002-of-00002.gguf', size: 8 * GB },
    ])
    expect(variants).toEqual([
      { quant: 'Q4_K_M', sizeBytes: 4 * GB, parts: 1, ollamaName: 'hf.co/owner/Model-GGUF:Q4_K_M' },
      { quant: 'Q8_0', sizeBytes: 8 * GB, parts: 1, ollamaName: 'hf.co/owner/Model-GGUF:Q8_0' },
      { quant: 'BF16', sizeBytes: 16 * GB, parts: 2, ollamaName: null },
    ])
  })
})

describe('gpuFit', () => {
  it('compares a download with the card’s memory, leaving room for context', () => {
    expect(gpuFit(5 * GB, gpu(16 * 1024))).toBe('fits')
    expect(gpuFit(15 * GB, gpu(16 * 1024))).toBe('tight')
    expect(gpuFit(20 * GB, gpu(16 * 1024))).toBe('too-big')
    expect(gpuFit(5 * GB, { available: false, devices: [], error: 'nvidia-smi not found' })).toBe('no-gpu')
    expect(gpuFit(5 * GB, null)).toBe('no-gpu')
  })
})

describe('HuggingFaceClient', () => {
  it('searches GGUF models and lists a repository’s levels', async () => {
    const urls: string[] = []
    const client = new HuggingFaceClient((async (input: string | URL | Request) => {
      const url = String(input)
      urls.push(url)
      if (url.includes('/tree/')) return new Response(JSON.stringify([{ type: 'file', path: 'M-Q4_K_M.gguf', size: 100 }]))
      return new Response(JSON.stringify([{ id: 'owner/M-GGUF', downloads: 1200, likes: 3, gated: 'auto', pipeline_tag: 'text-generation' }]))
    }) as typeof fetch)
    expect(await client.search('  mistral small ')).toEqual([
      { id: 'owner/M-GGUF', downloads: 1200, likes: 3, lastModified: null, gated: true, task: 'text-generation' },
    ])
    const search = new URL(urls[0])
    expect(search.searchParams.get('search')).toBe('mistral small')
    expect(search.searchParams.get('filter')).toBe('gguf')
    expect(await client.variants('owner/M-GGUF')).toEqual([{ quant: 'Q4_K_M', sizeBytes: 100, parts: 1, ollamaName: 'hf.co/owner/M-GGUF:Q4_K_M' }])
    expect(urls[1]).toBe('https://huggingface.co/api/models/owner/M-GGUF/tree/main?recursive=true')
    expect(await client.search('   ')).toEqual([])
  })

  it('refuses ids that are not repositories, and reports API errors', async () => {
    expect(validRepoId('owner/name.v2_GGUF')).toBe(true)
    expect(validRepoId('../etc/passwd')).toBe(false)
    expect(validRepoId('owner/name?x=1')).toBe(false)
    const client = new HuggingFaceClient((async () => new Response(JSON.stringify({ error: 'Repository not found' }), { status: 404 })) as typeof fetch)
    await expect(client.variants('a/b')).rejects.toThrow('Hugging Face: Repository not found')
    await expect(client.variants('a/../b')).rejects.toThrow()
  })
})
