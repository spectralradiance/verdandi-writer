// Reading mode's table of contents: the sections in order, nested by heading level.

export interface ContentsEntry {
  key: string
  title: string
  level: number
}

export interface ContentsNode extends ContentsEntry {
  children: ContentsNode[]
}

/** Each entry under the nearest one before it with a shallower level. */
export function contentsTree(entries: readonly ContentsEntry[]): ContentsNode[] {
  const roots: ContentsNode[] = []
  const above: ContentsNode[] = []
  for (const entry of entries) {
    const node: ContentsNode = { ...entry, children: [] }
    while (above.length && above[above.length - 1].level >= node.level) above.pop()
    ;(above.length ? above[above.length - 1].children : roots).push(node)
    above.push(node)
  }
  return roots
}

/** The keys from the top down to `key`, itself included; empty if it is not there. */
export function pathTo(nodes: readonly ContentsNode[], key: string | null): string[] {
  for (const node of nodes) {
    if (node.key === key) return [node.key]
    const below = pathTo(node.children, key)
    if (below.length) return [node.key, ...below]
  }
  return []
}

/** The entries with something under them. */
export function parentKeys(nodes: readonly ContentsNode[]): string[] {
  return nodes.flatMap((node) => (node.children.length ? [node.key, ...parentKeys(node.children)] : []))
}
