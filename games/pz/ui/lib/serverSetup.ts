// Whether the Server tab has to get the server files first. No React here (tested).
// The tab itself means "host": the setup guide (or the Overview's "Host a server") already asked
// what someone wants, so the tab never asks "play or host?" again. Someone who only played until
// now (role 'player', from older versions that asked) and has no server yet gets the files first.

export interface SetupState { setupComplete?: boolean; role?: 'host' | 'player' }

export function needsServerSetup(settings: SetupState | null | undefined, serverCount: number): boolean {
  if (!settings?.setupComplete) return true
  return settings.role === 'player' && serverCount === 0
}
