// Listening, in a worker so that it never stalls the page.

import '@norn-apps/speech-listen/worker'

import { chooseModels } from './modelSource'

chooseModels()
