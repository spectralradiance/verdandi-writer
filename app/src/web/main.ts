import { installWebApi } from './bridge'

// window.verdandi has to exist before the app's first render, which reads it.
await installWebApi()
if (import.meta.env.DEV) Object.assign(window, { verdandiDev: await import('./dev') })

// In the Android app the status bar and the Home and Back buttons are the system's to hide.
const { Capacitor, SystemBars } = await import('@capacitor/core')
if (Capacitor.isNativePlatform()) {
  const { screenFiller } = await import('../renderer/src/screenFiller')
  const failed = (error: unknown) => console.warn('The system bars stayed as they were', error)
  screenFiller.fill = () => {
    SystemBars.hide().catch(failed)
    return () => void SystemBars.show().catch(failed)
  }
}
await import('../renderer/src/main')
