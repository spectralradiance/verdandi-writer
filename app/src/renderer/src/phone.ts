import { useSyncExternalStore } from 'react'

/** The web and phone build (src/web), where the desktop's AI server, dictionary and menus aren't. */
export const isWeb = (): boolean => window.verdandi.window.platform === 'web'

/** Narrower than the desktop window can get: a phone, or a phone-sized browser window. */
const PHONE_QUERY = '(max-width: 719px)'

function subscribe(listener: () => void) {
  const query = matchMedia(PHONE_QUERY)
  query.addEventListener('change', listener)
  return () => query.removeEventListener('change', listener)
}

/** True while the window is phone-sized: the sidebar becomes a drawer over the document. */
export function usePhoneLayout(): boolean {
  return useSyncExternalStore(subscribe, () => matchMedia(PHONE_QUERY).matches)
}
