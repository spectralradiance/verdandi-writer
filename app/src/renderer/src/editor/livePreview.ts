// Live rendering is norns-kit's; here is what Verdandi adds to it: where a document's
// images are, the sentence being read aloud, and its notes blocks.

import { imageSources, livePreview as rendering, spoken } from '@norn-apps/markdown-editor'
import { type Extension, Facet } from '@codemirror/state'

import { dirname, localFileUrl, resolvePath } from '../../../shared/paths'
import { notesMarkersCollapse } from './notesBlocks'
import { speechRange } from './speechMark'

/** Absolute path of the open file, used to resolve relative image links. */
export const documentPath = Facet.define<string, string>({ combine: (values) => values[0] ?? '' })

/**
 * The folder images resolve against, when it is not the open file's folder: a
 * document folder's own path, whose images are in it (Obsidian keeps them in
 * `attachments/`).
 */
export const imageFolder = Facet.define<string, string>({ combine: (values) => values[0] ?? '' })

/**
 * Where an image embed's file may be, in order: the folder's `attachments/` (where
 * Obsidian and Verdandi put them), then the folder itself. A path in the embed is
 * taken from the folder.
 */
export function wikiImageSources(name: string, folder: string): string[] {
  if (!folder) return []
  const clean = name.trim()
  if (/^[a-z][a-z0-9+.-]*:/i.test(clean) || clean.startsWith('/') || clean.startsWith('\\')) return []
  return clean.includes('/')
    ? [localFileUrl(resolvePath(folder, clean))]
    : [localFileUrl(resolvePath(folder, `attachments/${clean}`)), localFileUrl(resolvePath(folder, clean))]
}

/** Maps a Markdown image target to something the renderer may load. */
export function imageSource(raw: string, documentDirectory: string): string {
  const target = raw.trim().replace(/^<(.*)>$/, '$1')
  if (/^(https:|data:image\/)/i.test(target)) return target
  const windowsDrivePath = /^[a-z]:[\\/]/i.test(target)
  if (!windowsDrivePath && /^[a-z][a-z0-9+.-]*:/i.test(target)) return '' // file:, javascript:, http: …
  if (!documentDirectory) return ''
  let decoded = target
  try {
    decoded = decodeURI(target)
  } catch {
    // keep the raw target
  }
  return localFileUrl(resolvePath(documentDirectory, decoded))
}

/** Images from the document's folder. */
export const documentImages: Extension = imageSources.compute([imageFolder, documentPath], (state) => {
  const folder = state.facet(imageFolder) || dirname(state.facet(documentPath))
  return (target, form) => (form === 'embed' ? wikiImageSources(target, folder) : [imageSource(target, folder)])
})

export const livePreview: Extension = [
  speechRange, spoken.compute([speechRange], (state) => state.field(speechRange)), documentImages, rendering, notesMarkersCollapse.of(true),
]
