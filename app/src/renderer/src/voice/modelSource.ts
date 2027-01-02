// Where the speech workers get their models: the desktop app has them in a folder that the Norn apps
// share, and hands them over itself. On the web they come from Hugging Face and the browser keeps them.

import { modelsFrom } from '@norn-apps/speech-listen/local'

import { MODELS_SCHEME } from '../../../shared/ipc'

/** In a worker, which is named 'desktop' in the desktop app. */
export function chooseModels(): void {
  if (self.name === 'desktop') modelsFrom(`${MODELS_SCHEME}://models/`)
}
