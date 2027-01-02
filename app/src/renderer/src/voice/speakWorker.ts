// Kokoro's voices, in a worker so that they never stall the page.

import '@norn-apps/speech-kokoro/worker'

import { chooseModels } from './modelSource'

chooseModels()
