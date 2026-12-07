// R.E.P.O.: co-op, hosted from inside the game (no dedicated server), modded with BepInEx from
// Thunderstore. Everyone in a lobby needs the same mods, so the share code is the main thing:
// the host's mod profile, at exact versions. The main side is the core's Thunderstore client
// game (core/main/mods/thunderstore/clientGame.ts); this module gives it the facts.

import type { GameDescriptor } from '../../shared/games/types'
import { protonFixFor } from '../../shared/mods/thunderstore/protonFix'
import { BEPINEX_CFG_FILE_ID, BEPINEX_CFG_SCHEMA } from '../../shared/mods/thunderstore/cfgSchema'
import { REPO_APP_ID } from './shared/constants'

export const repoGame: GameDescriptor = {
  id: 'repo',
  name: 'R.E.P.O.',
  shortName: 'REPO',
  status: 'ready',
  art: { accent: 'green', initials: 'RP', tagline: "Co-op horror: haul valuables out with physics, and don't break them." },
  steamAppId: REPO_APP_ID,
  wand: 'https://www.wemod.com/cheats/repo-trainers',
  // a Windows game; Linux plays it through Proton, where mods need our fix (or a launch option)
  platforms: {
    win32: { client: 'native', server: 'unsupported', mods: 'native' },
    linux: {
      client: 'proton', server: 'unsupported', mods: 'unsupported',
      note: 'R.E.P.O. only comes for Windows; Steam plays it on Linux through Proton. Mods do not load there by themselves: turn on our fix below. Its card also says how to do the same yourself in Steam.',
    },
  },
  capabilities: ['launch', 'mods', 'configs', 'saves', 'share'],
  detect: {
    steamFolder: 'REPO',
    markers: { win32: ['REPO.exe'], linux: ['REPO.exe'] },
  },
  mods: { sources: ['thunderstore'], loader: { id: 'bepinex', name: 'BepInEx' } },
  // per mod profile: the mod loader's own file here; each mod's .cfg is added by the main side
  configs: {
    files: [{ id: BEPINEX_CFG_FILE_ID, label: 'BepInEx.cfg', format: 'ini', scope: 'server', schema: BEPINEX_CFG_SCHEMA, help: "The mod loader's own settings, per mod profile." }],
  },
  roadmap: {
    launch: 'Start R.E.P.O. with your mods from here, in one click.',
    mods: 'Mods from Thunderstore with everything they need, in profiles you switch between.',
    configs: "Every mod's settings in simple forms instead of text files.",
    saves: 'Copies of your saves, made before every game with mods.',
    share: 'One code that gives everyone in your lobby exactly the same mods.',
  },
  compatFixes: [protonFixFor('R.E.P.O.', REPO_APP_ID)],
  // what doesn't work or needs care (shown on the Overview and the website). From games/repo (module, updateAdvice), core/main/mods/thunderstore/clientGame.ts, the Proton fix
  knownLimits: [
    { id: 'proton-mods', platforms: ['linux'],
      text: "Through Proton, mods don't load by themselves. The fix can only go in while the game is closed, after it has run through Proton once.",
      fixId: 'proton-mod-loader',
    },
    { id: 'same-mods', platforms: ['win32', 'linux'],
      text: "There's no dedicated server: one player hosts from the game. Everyone in the lobby needs the same mods at the same versions, so send a new share code after a change.",
    },
    { id: 'no-rollback', platforms: ['win32', 'linux'],
      text: 'Steam only offers the newest R.E.P.O. When an update breaks mods, roll the mods back to a setup that worked, or play without them for a while.',
    },
    { id: 'restore-closed', platforms: ['win32', 'linux'],
      text: 'Putting a save back needs the game closed: it would write over the save when it quits.',
    },
  ],
}
