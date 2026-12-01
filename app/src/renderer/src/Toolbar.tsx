import type { ComponentProps } from 'react'
import type { LucideIcon } from 'lucide-react'

// Toolbar buttons are icons: the label is the accessible name, the title the tooltip.
const ICON = { size: 16, strokeWidth: 1.8, 'aria-hidden': true } as const

export function IconButton({ icon: Icon, label, title, ...props }: { icon: LucideIcon; label: string; title?: string } & ComponentProps<'button'>) {
  return (
    <button type="button" className="tool-button" aria-label={label} title={title ?? label} {...props}>
      <Icon {...ICON} />
    </button>
  )
}
