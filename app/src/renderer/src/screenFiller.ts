/** Fills the screen with the app, and returns what undoes that. `onLeft` runs if the system undid it first. */
type Fill = (onLeft: () => void) => () => void

/** As a web page does, which the desktop's window follows, and leaves on Escape. iPhones don't offer it: there nothing changes. */
const fillWithPage: Fill = (onLeft) => {
  const page = document.documentElement
  if (!page.requestFullscreen) return () => undefined
  let over = false
  let filled = false
  const close = () => {
    if (document.fullscreenElement === page) document.exitFullscreen().catch(() => undefined)
  }
  const onChange = () => {
    if (!filled || document.fullscreenElement) return
    filled = false
    onLeft()
  }
  document.addEventListener('fullscreenchange', onChange)
  page.requestFullscreen({ navigationUI: 'hide' }).then(
    () => {
      if (over) close()
      else filled = true
    },
    // Refused, as when reading mode was still on from last time: it takes a click or a key.
    () => undefined,
  )
  return () => {
    over = true
    document.removeEventListener('fullscreenchange', onChange)
    close()
  }
}

/** The Android app puts its own way here (src/web/main.ts), as its page can't ask for the screen. */
export const screenFiller: { fill: Fill } = { fill: fillWithPage }
