import { describe, expect, it } from 'vitest'

import { describeGpu, folderName } from './format'

describe('describeGpu', () => {
  it('shortens NVIDIA names and reports free memory', () => {
    const text = describeGpu({
      available: true,
      error: null,
      devices: [{
        index: 0,
        name: 'NVIDIA GeForce RTX 4070 Laptop GPU',
        memory_total_mb: 8188,
        memory_used_mb: 1024,
        memory_free_mb: 7164,
        driver_version: '610.88',
      }],
    })
    expect(text).toBe('RTX 4070 Laptop GPU · 7.0 GB free of 8.0 GB')
  })

  it('explains a missing GPU', () => {
    expect(describeGpu({ available: false, devices: [], error: 'nvidia-smi not found' }))
      .toBe('No GPU (nvidia-smi not found)')
  })
})

describe('folderName', () => {
  it('handles Windows and POSIX paths with trailing separators', () => {
    expect(folderName('C:\\Users\\snowb\\notes\\')).toBe('notes')
    expect(folderName('/home/me/writing')).toBe('writing')
  })
})
