import { useEffect, useEffectEvent } from 'react'

import { screenFiller } from './screenFiller'

/**
 * While it's there, the app has the whole screen: no taskbar, and on a phone or tablet no status
 * bar or Home and Back buttons. `onLeft` is for when the user leaves it the system's own way.
 */
export function FullScreen({ onLeft }: { onLeft: () => void }) {
  const left = useEffectEvent(onLeft)
  useEffect(() => screenFiller.fill(() => left()), [])
  return null
}
