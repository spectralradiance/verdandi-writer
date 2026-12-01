import type { ComponentProps } from 'react'
import { Eye, Focus, type LucideIcon } from 'lucide-react'

// Toolbar buttons are icons: the label is the accessible name, the title the tooltip.
const ICON = { size: 16, strokeWidth: 1.8, 'aria-hidden': true } as const

export function IconButton({ icon: Icon, label, title, ...props }: { icon: LucideIcon; label: string; title?: string } & ComponentProps<'button'>) {
  return (
    <button type="button" className="tool-button" aria-label={label} title={title ?? label} {...props}>
      <Icon {...ICON} />
    </button>
  )
}

interface ModeProps {
  live: boolean
  focusMode: boolean
  onToggleLive: () => void
  onToggleFocus: () => void
}

export function ModeToggles({ live, focusMode, onToggleLive, onToggleFocus }: ModeProps) {
  return (
    <>
      <IconButton icon={Eye} label="Live preview" aria-pressed={live} onClick={onToggleLive}
        title={live ? 'Live preview: Markdown shows as it will read · click for the source (Ctrl+/)' : 'Markdown source · click for live preview (Ctrl+/)'} />
      <IconButton icon={Focus} label="Focus mode" title="Focus mode (F8)" aria-pressed={focusMode} onClick={onToggleFocus} />
    </>
  )
}
