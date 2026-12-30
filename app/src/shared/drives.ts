import type { DriveKind, OAuthClient } from '@norn-apps/git-sync'

// Cloud drives as a place to sync (@norn-apps/git-sync). Each drive wants the app registered
// with it; the IDs come from app/.env.local when Verdandi is built (README › Cloud drives).

export type { DriveKind }

/** The folder Verdandi makes in the user's drive. */
export const DRIVE_FOLDER = 'Verdandi'

export const DRIVE_NAMES: Record<DriveKind, string> = { dropbox: 'Dropbox', googledrive: 'Google Drive' }

/** Dropbox's app key, which isn't secret, or null in a build without one. */
export const dropboxClient = (): OAuthClient | null => (import.meta.env.VITE_DROPBOX_KEY ? { id: import.meta.env.VITE_DROPBOX_KEY } : null)

export const unregistered = (kind: DriveKind) => `This copy of Verdandi isn’t registered with ${DRIVE_NAMES[kind]} yet. The README’s “Cloud drives” section says how.`
