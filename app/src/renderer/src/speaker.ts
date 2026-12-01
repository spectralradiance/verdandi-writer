// Reading aloud: there's one speech engine per app, so there's one Speaker. It and the
// voice helpers come from @norn-apps/speech, shared with Urdr Reader.

import { Speaker } from '@norn-apps/speech'

import type { Piece } from './readingSources'

export const speaker = new Speaker<Piece>()
