// Where the setup guide sends someone for each goal in Project Zomboid (GameUi.onboarding).
// No React here so the wizard's tests can check these point at tabs PZ has.

import type { GuideStep, SetupGoal } from '../../../shared/games/ui'
import { SPOTLIGHT } from '../../../shared/games/ui'

export const pzUiOnboarding: Record<SetupGoal, GuideStep> = {
  // in PZ, mods come with a server: you either join a friend's (their mods come along) or host
  play: {
    tab: 'launch',
    target: SPOTLIGHT.joinCode,
    title: 'Mods come with a server in Project Zomboid',
    body: "Join a friend's server and their mods come along, or host your own on the Server tab and pick mods for it.",
  },
  host: {
    tab: 'server',
    target: SPOTLIGHT.createServer,
    title: 'Create your server',
    body: 'Give it a name, pick how hard it is and add mods. It takes about a minute.',
  },
  join: {
    tab: 'launch',
    target: SPOTLIGHT.joinCode,
    title: "Add your friend's server",
    body: 'Paste the code they sent you (or open their server pack file). You see what it adds before anything changes.',
  },
}
