// The server .ini (<data>/Server/<ServerName>.ini) as a config schema, for the core's
// schema-driven editor. These are the settings people change most, with the wording from
// Knox Launcher's settings guide (settingsGuide.ts). The full list, with the game's own
// descriptions for everything else, stays in the PZ settings editor (Server tab), and every
// key the schema doesn't know is kept as it is and editable in the raw editor.
//
// Ports, the mod lists and the passwords the app sets itself are read-only here: the app
// manages them from the server's profile.

import type { ConfigSchema } from '../../../shared/config/schema'
import { INI_GUIDE } from './settingsGuide'

const help = (key: string) => INI_GUIDE[key]?.help
const label = (key: string, fallback: string) => INI_GUIDE[key]?.label || fallback

export const PZ_SERVER_INI_SCHEMA: ConfigSchema = {
  categories: ['Joining', 'Gameplay', 'PvP', 'Safehouses & factions', 'Chat & voice', 'Saving', 'Managed by the app'],
  fields: [
    // Joining
    { key: 'PublicName', label: 'Server name in the browser', type: 'string', category: 'Joining', side: 'client' },
    { key: 'PublicDescription', label: label('PublicDescription', 'Public description'), type: 'string', category: 'Joining', side: 'client' },
    { key: 'Public', label: 'Show in the public server list', type: 'bool', default: false, category: 'Joining', side: 'server' },
    { key: 'Open', label: label('Open', 'Anyone can make an account'), help: help('Open'), type: 'bool', default: true, category: 'Joining', side: 'server' },
    { key: 'MaxPlayers', label: 'Max players', type: 'int', min: 1, max: 100, default: 32, category: 'Joining', side: 'server' },
    { key: 'MaxAccountsPerUser', label: label('MaxAccountsPerUser', 'Accounts per player'), help: help('MaxAccountsPerUser'), type: 'int', min: 0, max: 100, default: 0, category: 'Joining', side: 'server' },
    { key: 'AutoCreateUserInWhiteList', label: 'Add new players to the whitelist', type: 'bool', default: false, category: 'Joining', side: 'server', advanced: true },
    { key: 'ServerWelcomeMessage', label: label('ServerWelcomeMessage', 'Welcome message'), type: 'string', category: 'Joining', side: 'client' },
    { key: 'SpawnItems', label: 'Items new characters start with', help: 'Item ids separated by commas, like Base.Axe,Base.Bag_BigHikingBag.', type: 'string', category: 'Joining', side: 'server', advanced: true },
    { key: 'PingLimit', label: 'Kick players with a ping above (ms)', help: '0 = never kick for ping.', type: 'int', min: 0, max: 5000, default: 400, category: 'Joining', side: 'server', advanced: true },

    // Gameplay
    { key: 'PauseEmpty', label: label('PauseEmpty', "Pause when nobody's on"), help: help('PauseEmpty'), type: 'bool', default: true, category: 'Gameplay', side: 'server' },
    { key: 'SleepAllowed', label: 'Players can sleep', type: 'bool', default: false, category: 'Gameplay', side: 'both' },
    { key: 'SleepNeeded', label: 'Players need sleep', type: 'bool', default: false, category: 'Gameplay', side: 'both' },
    { key: 'NoFire', label: label('NoFire', 'No fire at all'), help: help('NoFire'), type: 'bool', default: false, category: 'Gameplay', side: 'server' },
    { key: 'AnnounceDeath', label: 'Announce deaths in chat', type: 'bool', default: false, category: 'Gameplay', side: 'server' },
    { key: 'SpeedLimit', label: 'Vehicle speed limit (km/h)', type: 'float', min: 10, max: 150, default: 70, category: 'Gameplay', side: 'server', advanced: true },
    { key: 'KnockedDownAllowed', label: 'Players can be knocked down', type: 'bool', default: true, category: 'Gameplay', side: 'server', advanced: true },
    { key: 'AllowDestructionBySledgehammer', label: 'Sledgehammers can destroy buildings', type: 'bool', default: true, category: 'Gameplay', side: 'server' },

    // PvP
    { key: 'PVP', label: label('PVP', 'PvP'), help: help('PVP'), type: 'bool', default: true, category: 'PvP', side: 'both' },
    { key: 'SafetySystem', label: 'PvP safety toggle', help: 'Players choose when they can be hurt by others.', type: 'bool', default: true, category: 'PvP', side: 'both' },
    { key: 'ShowSafety', label: 'Show the safety icon', type: 'bool', default: true, category: 'PvP', side: 'client', advanced: true },
    { key: 'SafetyToggleTimer', label: 'Safety toggle delay (seconds)', type: 'int', min: 0, max: 1000, default: 2, category: 'PvP', side: 'server', advanced: true },

    // Safehouses & factions
    { key: 'PlayerSafehouse', label: label('PlayerSafehouse', 'Players can claim safehouses'), type: 'bool', default: false, category: 'Safehouses & factions', side: 'server' },
    { key: 'AdminSafehouse', label: label('AdminSafehouse', 'Only admins can claim safehouses'), type: 'bool', default: false, category: 'Safehouses & factions', side: 'server' },
    { key: 'SafehouseAllowTrepass', label: label('SafehouseAllowTrepass', 'Others can walk into safehouses'), type: 'bool', default: true, category: 'Safehouses & factions', side: 'server' },
    { key: 'SafehouseAllowLoot', label: label('SafehouseAllowLoot', 'Others can take things from safehouses'), type: 'bool', default: true, category: 'Safehouses & factions', side: 'server' },
    { key: 'SafehouseAllowFire', label: label('SafehouseAllowFire', 'Fire can damage safehouses'), type: 'bool', default: true, category: 'Safehouses & factions', side: 'server' },
    { key: 'SafehouseAllowRespawn', label: label('SafehouseAllowRespawn', 'Respawn in your safehouse'), help: help('SafehouseAllowRespawn'), type: 'bool', default: false, category: 'Safehouses & factions', side: 'server' },
    { key: 'Faction', label: 'Factions', type: 'bool', default: true, category: 'Safehouses & factions', side: 'server' },

    // Chat & voice
    { key: 'GlobalChat', label: 'Global chat', type: 'bool', default: true, category: 'Chat & voice', side: 'server' },
    { key: 'VoiceEnable', label: label('VoiceEnable', 'Voice chat'), type: 'bool', default: true, category: 'Chat & voice', side: 'both' },
    { key: 'DiscordEnable', label: "The game's own Discord bridge", type: 'bool', default: false, category: 'Chat & voice', side: 'server', advanced: true },

    // Saving
    { key: 'SaveWorldEveryMinutes', label: label('SaveWorldEveryMinutes', 'Save every (minutes)'), help: help('SaveWorldEveryMinutes'), type: 'int', min: 0, max: 1440, default: 0, category: 'Saving', side: 'server' },
    { key: 'BackupsCount', label: "The game's own backups to keep", help: 'The game can zip its own backups next to the app\'s. The app turns its start-up backups off while the app\'s backups are on.', type: 'int', min: 0, max: 300, default: 5, category: 'Saving', side: 'server', advanced: true },

    // Managed by the app (shown, edited elsewhere)
    { key: 'DefaultPort', label: 'Game port', help: 'Set in the server profile, so two servers never share one.', type: 'int', min: 1, max: 65535, category: 'Managed by the app', side: 'server', readOnly: true },
    { key: 'UDPPort', label: 'Second game port', type: 'int', min: 1, max: 65535, category: 'Managed by the app', side: 'server', readOnly: true },
    { key: 'Mods', label: 'Mods', help: 'Edit them in the Mods tab.', type: 'list', separator: ';', category: 'Managed by the app', side: 'both', readOnly: true },
    { key: 'WorkshopItems', label: 'Workshop items', type: 'list', separator: ';', category: 'Managed by the app', side: 'both', readOnly: true },
    { key: 'Map', label: 'Maps', type: 'list', separator: ';', category: 'Managed by the app', side: 'both', readOnly: true },
    { key: 'Password', label: 'Join password', help: 'Set in the server profile.', type: 'password', category: 'Managed by the app', side: 'server', secret: true, readOnly: true },
    { key: 'RCONPort', label: 'RCON port', type: 'int', min: 1, max: 65535, category: 'Managed by the app', side: 'server', readOnly: true, advanced: true },
    { key: 'RCONPassword', label: 'RCON password', type: 'password', category: 'Managed by the app', side: 'server', secret: true, readOnly: true, advanced: true },
  ],
}
