import { installWebApi } from './bridge'

// window.verdandi has to exist before the app's first render, which reads it.
await installWebApi()
if (import.meta.env.DEV) Object.assign(window, { verdandiDev: await import('./dev') })
await import('../renderer/src/main')
