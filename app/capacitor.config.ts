import type { CapacitorConfig } from '@capacitor/cli'

// The Android app: the phone build (dist-web, from `npm run build:web`) in a WebView.
// Documents and the sync token stay in the WebView's own storage, private to the app.
// The iPhone uses the same build as a Home Screen web app instead.
const config: CapacitorConfig = {
  appId: 'app.skuldr.verdandi',
  appName: 'Verdandi',
  webDir: 'dist-web',
  android: {
    // The app only fetches over HTTPS (the Git host's API).
    allowMixedContent: false,
  },
}

export default config
