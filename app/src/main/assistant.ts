import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { serveTools } from '@norn-apps/ai-core/node'

import { version } from '../../package.json'
import { verdandiTools } from './assistantTools'
import { parseSettings, type Settings } from './settings'

/**
 * Lets an assistant on this computer look things up in the workspace, whether Verdandi is open or
 * not. Gjallarhorn (norns-kit/installer) starts it with the system's folders as its argument, asks
 * over its input and output, and ends it. It only reads, and needs nothing of Electron's.
 */
const { appData } = JSON.parse(process.argv[2]) as { appData: string }
const userData = process.env.VERDANDI_USER_DATA ?? join(appData, 'Verdandi Writer')

/** Read each time, as Verdandi may be open and changing them. */
function settings(): Settings {
  try {
    return parseSettings(JSON.parse(readFileSync(join(userData, 'settings.json'), 'utf8')))
  } catch {
    return parseSettings({})
  }
}

void serveTools({
  app: 'verdandi',
  version,
  instructions: 'The user’s own writing: drafts, essays, books in progress, and the notes they keep with them.',
  tools: verdandiTools(settings),
})
