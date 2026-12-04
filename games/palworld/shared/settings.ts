// Every PalWorldSettings.ini key the v1.0.5 server knows, with its type, a plain-language
// label, where it goes in the form, and how it's written back. The form schema
// (configSchema.ts) and the file codec are built from this one table.
//
// Defaults: the OptionSettings line of DefaultPalWorldSettings.ini shipped with server build
// 25247047 (v1.0.5.102999), kept verbatim in DEFAULT_OPTION_SETTINGS_LINE (a test compares it
// with the real file). Meanings: docs.palworldgame.com 1.0.4 "Configuration parameters", the
// REST /settings output and in-game world settings. Ranges: the in-game world-settings sliders
// where the game has one, otherwise limits that keep the server sane. docs/PALWORLD.md lists
// which is which.

import { formatFloat, quote, tupleItems, unquote } from './optionSettings'

export type SettingType = 'bool' | 'int' | 'float' | 'enum' | 'string' | 'password' | 'list'

export const CATEGORIES = {
  rates: 'Difficulty & rates',
  pals: 'Pals',
  death: 'Death & drops',
  building: 'Building',
  server: 'Server & players',
  advanced: 'Advanced',
} as const
export type CategoryId = keyof typeof CATEGORIES

export interface SettingDef {
  key: string
  type: SettingType
  label: string
  help?: string
  category: CategoryId
  min?: number
  max?: number
  step?: number
  options?: Array<{ value: string; label: string }>
  /** Only under "Show advanced". */
  advanced?: boolean
  /** Never shown in plain text, never in share codes or diagnostics. */
  secret?: boolean
  /** the app sets it itself (REST API on, admin password, ports); shown read-only. */
  managed?: boolean
  /** In the file but does nothing on a dedicated server (left out of the form, kept in the file). */
  unused?: string
  /** What friend groups change most: the "Quick settings" view. */
  popular?: boolean
  /** list: items are written "quoted" (DenyTechnologyList) instead of bare (CrossplayPlatforms). */
  quotedItems?: boolean
  /** list: an empty list is written as nothing (`Key=`) like the default file, not `()`. */
  emptyAsBlank?: boolean
  /** A command-line argument that overrides this key when the launch builder passes it. */
  overriddenByArg?: string
}

/** The OptionSettings value of DefaultPalWorldSettings.ini, v1.0.5.102999. */
export const DEFAULT_OPTION_SETTINGS_LINE =
  'OptionSettings=(Difficulty=None,RandomizerType=None,RandomizerSeed="",bIsRandomizerPalLevelRandom=False,DayTimeSpeedRate=1.000000,NightTimeSpeedRate=1.000000,ExpRate=1.000000,PalCaptureRate=1.000000,PalSpawnNumRate=1.000000,PalDamageRateAttack=1.000000,PalDamageRateDefense=1.000000,PlayerDamageRateAttack=1.000000,PlayerDamageRateDefense=1.000000,PlayerStomachDecreaceRate=1.000000,PlayerStaminaDecreaceRate=1.000000,PlayerAutoHPRegeneRate=1.000000,PlayerAutoHpRegeneRateInSleep=1.000000,PalStomachDecreaceRate=1.000000,PalStaminaDecreaceRate=1.000000,PalAutoHPRegeneRate=1.000000,PalAutoHpRegeneRateInSleep=1.000000,BuildObjectHpRate=1.000000,BuildObjectDamageRate=1.000000,BuildObjectDeteriorationDamageRate=1.000000,CollectionDropRate=1.000000,CollectionObjectHpRate=1.000000,CollectionObjectRespawnSpeedRate=1.000000,EnemyDropItemRate=1.000000,DeathPenalty=Item,bEnablePlayerToPlayerDamage=False,bEnableFriendlyFire=False,bEnableInvaderEnemy=True,bActiveUNKO=False,bEnableAimAssistPad=True,bEnableAimAssistKeyboard=False,DropItemMaxNum=3000,PhysicsActiveDropItemMaxNum=-1,DropItemMaxNum_UNKO=100,BaseCampMaxNum=128,BaseCampWorkerMaxNum=15,DropItemAliveMaxHours=1.000000,bAutoResetGuildNoOnlinePlayers=False,AutoResetGuildTimeNoOnlinePlayers=72.000000,GuildPlayerMaxNum=20,BaseCampMaxNumInGuild=4,PalEggDefaultHatchingTime=1.000000,WorkSpeedRate=1.000000,AutoSaveSpan=30.000000,bIsMultiplay=False,bIsPvP=False,bHardcore=False,bPalLost=False,bCharacterRecreateInHardcore=False,bCanPickupOtherGuildDeathPenaltyDrop=False,bEnableNonLoginPenalty=True,bEnableFastTravel=True,bEnableFastTravelOnlyBaseCamp=False,bIsStartLocationSelectByMap=False,bExistPlayerAfterLogout=False,bEnableDefenseOtherGuildPlayer=False,bInvisibleOtherGuildBaseCampAreaFX=False,bBuildAreaLimit=False,ItemWeightRate=1.000000,CoopPlayerMaxNum=4,ServerPlayerMaxNum=32,ServerName="Default Palworld Server",ServerDescription="",AdminPassword="",ServerPassword="",bAllowClientMod=True,PublicPort=8211,PublicIP="",RCONEnabled=False,RCONPort=25575,Region="",bUseAuth=True,BanListURL="https://b.palworldgame.com/api/banlist.txt",RESTAPIEnabled=False,RESTAPIPort=8212,bShowPlayerList=False,ChatPostLimitPerMinute=30,CrossplayPlatforms=(Steam,Xbox,PS5,Mac),bIsUseBackupSaveData=True,LogFormatType=Text,bIsShowJoinLeftMessage=True,SupplyDropSpan=180,EnablePredatorBossPal=True,MaxBuildingLimitNum=0,MaxBuildingLimitNumPerPlayer=0,ServerReplicatePawnCullDistance=15000.000000,bAllowGlobalPalboxExport=True,bAllowGlobalPalboxImport=False,EquipmentDurabilityDamageRate=1.000000,ItemContainerForceMarkDirtyInterval=1.000000,PlayerDataPalStorageUpdateCheckTickInterval=1.000000,ItemCorruptionMultiplier=1.000000,MonsterFarmActionSpeedRate=1.000000,FishingDifficultyRate=1.000000,DenyTechnologyList=,GuildRejoinCooldownMinutes=0,AutoTransferMasterCheckIntervalSeconds=3600.000000,AutoTransferMasterThresholdDays=14,MaxGuildsPerFrame=10,BlockRespawnTime=5.000000,RespawnPenaltyDurationThreshold=0.000000,RespawnPenaltyTimeScale=2.000000,bDisplayPvPItemNumOnWorldMap_BaseCamp=False,bDisplayPvPItemNumOnWorldMap_Player=False,AdditionalDropItemWhenPlayerKillingInPvPMode="PlayerDropItem",AdditionalDropItemNumWhenPlayerKillingInPvPMode=1,bAdditionalDropItemWhenPlayerKillingInPvPMode=False,bEnableVoiceChat=False,VoiceChatMaxVolumeDistance=3000.000000,VoiceChatZeroVolumeDistance=15000.000000,bAllowEnhanceStat_Health=True,bAllowEnhanceStat_Attack=True,bAllowEnhanceStat_Stamina=True,bAllowEnhanceStat_Weight=True,bAllowEnhanceStat_WorkSpeed=True,bEnableBuildingPlayerUIdDisplay=False,BuildingNameDisplayCacheTTLSeconds=60,bAllowEnemyCampSpawnNearBaseCamp=False)'

// Short builders keep the table readable.
type Extra = Omit<SettingDef, 'key' | 'type' | 'label' | 'category'>
const mult = (key: string, label: string, category: CategoryId, min: number, max: number, help: string, extra: Extra = {}): SettingDef =>
  ({ key, type: 'float', label, category, min, max, step: 0.1, help, ...extra })
const flag = (key: string, label: string, category: CategoryId, help: string, extra: Extra = {}): SettingDef =>
  ({ key, type: 'bool', label, category, help, ...extra })
const int = (key: string, label: string, category: CategoryId, min: number, max: number, help: string, extra: Extra = {}): SettingDef =>
  ({ key, type: 'int', label, category, min, max, step: 1, help, ...extra })
const float = (key: string, label: string, category: CategoryId, min: number, max: number, help: string, extra: Extra = {}): SettingDef =>
  ({ key, type: 'float', label, category, min, max, help, ...extra })
const text = (key: string, label: string, category: CategoryId, help: string, extra: Extra = {}): SettingDef =>
  ({ key, type: 'string', label, category, help, ...extra })

const HIGHER_EASIER = 'Higher is easier.'
const HIGHER_HARDER = 'Higher is harder.'

export const SETTINGS: SettingDef[] = [
  // ── Difficulty & rates ──
  mult('ExpRate', 'Experience gain', 'rates', 0.1, 20, 'How fast players and Pals level up. 2 = twice as fast.', { popular: true }),
  mult('DayTimeSpeedRate', 'Day speed', 'rates', 0.1, 5, 'How fast daytime passes. Lower = longer days.', { popular: true }),
  mult('NightTimeSpeedRate', 'Night speed', 'rates', 0.1, 5, 'How fast night passes. Higher = shorter nights.', { popular: true }),
  mult('PlayerDamageRateAttack', 'Damage players deal', 'rates', 0.1, 5, HIGHER_EASIER),
  mult('PlayerDamageRateDefense', 'Damage players take', 'rates', 0.1, 5, HIGHER_HARDER),
  mult('PlayerStomachDecreaceRate', 'Player hunger speed', 'rates', 0.1, 5, 'How fast players get hungry. Lower = eat less often.', { popular: true }),
  mult('PlayerStaminaDecreaceRate', 'Player stamina use', 'rates', 0.1, 5, 'How fast stamina runs out.'),
  mult('PlayerAutoHPRegeneRate', 'Player health regeneration', 'rates', 0.1, 5, HIGHER_EASIER),
  mult('PlayerAutoHpRegeneRateInSleep', 'Player health regeneration while sleeping', 'rates', 0.1, 5, HIGHER_EASIER, { advanced: true }),
  mult('CollectionDropRate', 'Gathering yield', 'rates', 0.5, 3, 'How much you get from trees, rocks and ore.', { popular: true }),
  mult('CollectionObjectHpRate', 'Tree and rock toughness', 'rates', 0.5, 3, 'How many hits a tree or rock takes.'),
  mult('CollectionObjectRespawnSpeedRate', 'Tree and rock regrowth time', 'rates', 0.5, 3, 'Higher = they take longer to come back.'),
  mult('EnemyDropItemRate', 'Loot from enemies', 'rates', 0.5, 3, 'How many items defeated enemies and Pals drop.'),
  mult('ItemWeightRate', 'Item weight', 'rates', 0, 5, 'Lower = carry more. 0 = items weigh nothing.', { popular: true }),
  mult('EquipmentDurabilityDamageRate', 'Equipment wear', 'rates', 0, 5, 'How fast weapons and armor wear out. 0 = never.'),
  mult('ItemCorruptionMultiplier', 'Food spoiling speed', 'rates', 0, 10, 'How fast food and other items go bad. 0 = never.'),
  float('FishingDifficultyRate', 'Fishing difficulty', 'rates', 0.1, 1, 'From 0.1 (easiest) to 1 (normal).', { step: 0.1 }),
  flag('bEnableInvaderEnemy', 'Base raids', 'rates', 'Enemies attack your bases now and then.', { popular: true }),
  int('SupplyDropSpan', 'Supply drop interval (minutes)', 'rates', 1, 1440, 'How often meteorites and supply drops fall.', { advanced: true }),
  flag('EnablePredatorBossPal', 'Predator Pals', 'rates', 'Extra-strong roaming predator Pals appear.', { advanced: true }),
  flag('bAllowEnhanceStat_Health', 'Players can raise Health', 'rates', 'Stat points can go into Health.', { advanced: true }),
  flag('bAllowEnhanceStat_Attack', 'Players can raise Attack', 'rates', 'Stat points can go into Attack.', { advanced: true }),
  flag('bAllowEnhanceStat_Stamina', 'Players can raise Stamina', 'rates', 'Stat points can go into Stamina.', { advanced: true }),
  flag('bAllowEnhanceStat_Weight', 'Players can raise Carry weight', 'rates', 'Stat points can go into carry weight.', { advanced: true }),
  flag('bAllowEnhanceStat_WorkSpeed', 'Players can raise Work speed', 'rates', 'Stat points can go into work speed.', { advanced: true }),

  // ── Pals ──
  mult('PalCaptureRate', 'Capture chance', 'pals', 0.5, 2, 'How easy Pals are to catch. 2 = twice as easy.', { popular: true }),
  mult('PalSpawnNumRate', 'Number of wild Pals', 'pals', 0.5, 3, 'More Pals in the world. High values make the server slower.', { popular: true }),
  mult('PalDamageRateAttack', 'Damage Pals deal', 'pals', 0.1, 5, 'For everyone\'s Pals and wild ones.'),
  mult('PalDamageRateDefense', 'Damage Pals take', 'pals', 0.1, 5, HIGHER_HARDER),
  mult('PalStomachDecreaceRate', 'Pal hunger speed', 'pals', 0.1, 5, 'How fast Pals get hungry.'),
  mult('PalStaminaDecreaceRate', 'Pal stamina use', 'pals', 0.1, 5, 'How fast Pals tire when ridden or working.'),
  mult('PalAutoHPRegeneRate', 'Pal health regeneration', 'pals', 0.1, 5, HIGHER_EASIER),
  mult('PalAutoHpRegeneRateInSleep', 'Pal health regeneration in the Palbox', 'pals', 0.1, 5, HIGHER_EASIER, { advanced: true }),
  float('PalEggDefaultHatchingTime', 'Egg hatching time (hours)', 'pals', 0, 240, 'Hours a Huge Egg takes to hatch; smaller eggs take less. 0 = instant.', { step: 0.5, popular: true }),
  mult('WorkSpeedRate', 'Pal work speed', 'pals', 0.1, 10, 'How fast Pals work at bases.', { popular: true }),
  mult('MonsterFarmActionSpeedRate', 'Ranch production speed', 'pals', 0.1, 10, 'How fast ranch Pals produce items.'),
  {
    key: 'RandomizerType', type: 'enum', label: 'Random Pal spawns', category: 'pals',
    help: 'Shuffle which Pals appear where. Best decided before the world starts.',
    options: [
      { value: 'None', label: 'Off' },
      { value: 'Region', label: 'Shuffle per region' },
      { value: 'All', label: 'Completely random' },
    ],
  },
  text('RandomizerSeed', 'Randomizer seed', 'pals', 'Same seed = same shuffle. Empty = random.', { advanced: true }),
  flag('bIsRandomizerPalLevelRandom', 'Random wild Pal levels', 'pals', 'On: wild Pal levels are fully random. Off: random within each area\'s usual range.', { advanced: true }),
  flag('bAllowGlobalPalboxExport', 'Allow saving to the Global Palbox', 'pals', 'Players can send Pals to their Global Palbox from this server.', { advanced: true }),
  flag('bAllowGlobalPalboxImport', 'Allow taking from the Global Palbox', 'pals', 'Players can bring Pals from other worlds into this one.', { advanced: true }),

  // ── Death & drops ──
  {
    key: 'DeathPenalty', type: 'enum', label: 'What you drop when you die', category: 'death', popular: true,
    help: 'Dropped things stay where you died until you pick them up.',
    options: [
      { value: 'None', label: 'Nothing' },
      { value: 'Item', label: 'Items, but keep equipment' },
      { value: 'ItemAndEquipment', label: 'Items and equipment' },
      { value: 'All', label: 'Items, equipment and your team\'s Pals' },
    ],
  },
  flag('bHardcore', 'Hardcore', 'death', 'Players can\'t respawn after dying.', { popular: true }),
  flag('bCharacterRecreateInHardcore', 'Hardcore: new character after death', 'death', 'In Hardcore, a dead player may make a new character.'),
  flag('bPalLost', 'Lose Pals forever', 'death', 'Pals that fall in battle are gone for good.'),
  float('BlockRespawnTime', 'Respawn wait (seconds)', 'death', 0, 600, 'How long you wait before you can respawn.', { step: 1 }),
  float('RespawnPenaltyDurationThreshold', 'Quick re-death window (seconds)', 'death', 0, 3600, 'Dying again within this many seconds of respawning makes the next wait longer. 0 = off.', { step: 1, advanced: true }),
  float('RespawnPenaltyTimeScale', 'Quick re-death wait multiplier', 'death', 1, 10, 'How much longer the respawn wait gets after a quick re-death.', { step: 0.5, advanced: true }),
  flag('bCanPickupOtherGuildDeathPenaltyDrop', 'Pick up other guilds\' death drops', 'death', 'Anyone can loot what a player from another guild dropped.'),
  int('DropItemMaxNum', 'Most items on the ground', 'death', 500, 10000, 'Older dropped items vanish above this. Higher can slow the server.', { advanced: true }),
  float('DropItemAliveMaxHours', 'Dropped items vanish after (hours)', 'death', 0.1, 48, 'How long dropped items stay on the ground.', { step: 0.5 }),
  int('PhysicsActiveDropItemMaxNum', 'Dropped items with physics', 'death', -1, 10000, '-1 = no limit. Lower helps server speed.', { advanced: true }),

  // ── Building ──
  mult('BuildObjectHpRate', 'Building toughness', 'building', 0.1, 5, 'Health of walls, floors and other buildings.'),
  mult('BuildObjectDamageRate', 'Damage to buildings', 'building', 0.5, 3, 'How much damage buildings take from attacks.'),
  mult('BuildObjectDeteriorationDamageRate', 'Building decay', 'building', 0, 10, 'How fast buildings outside a base fall apart. 0 = never.', { popular: true }),
  int('BaseCampMaxNumInGuild', 'Bases per guild', 'building', 1, 10, 'How many bases each guild can have. More bases = more server load.', { popular: true }),
  int('BaseCampWorkerMaxNum', 'Pals working per base', 'building', 1, 50, 'How many Pals can work at one base. More = more server load.', { popular: true }),
  int('BaseCampMaxNum', 'Bases on the whole server', 'building', 1, 1000, 'Total bases across all guilds.', { advanced: true }),
  int('MaxBuildingLimitNum', 'Building pieces per base (0 = no limit)', 'building', 0, 100000, 'Caps how much can be built, to keep the server fast.', { advanced: true }),
  int('MaxBuildingLimitNumPerPlayer', 'Building pieces per player (0 = no limit)', 'building', 0, 100000, 'Caps how much each player can build.', { advanced: true }),
  flag('bBuildAreaLimit', 'No building near landmarks', 'building', 'Stops building close to fast-travel points and similar spots.'),
  flag('bInvisibleOtherGuildBaseCampAreaFX', 'Hide other guilds\' base borders', 'building', 'Base area borders of other guilds aren\'t drawn.', { advanced: true }),
  flag('bAllowEnemyCampSpawnNearBaseCamp', 'Enemy camps near bases', 'building', 'Enemy camps may appear close to player bases.', { advanced: true }),
  int('GuildPlayerMaxNum', 'Players per guild', 'building', 1, 100, 'Most players one guild can have.'),
  int('GuildRejoinCooldownMinutes', 'Guild rejoin wait (minutes)', 'building', 0, 10080, 'How long a player waits before rejoining a guild they left.', { advanced: true }),
  flag('bAutoResetGuildNoOnlinePlayers', 'Clear abandoned guilds', 'building', 'Deletes a guild\'s buildings and base Pals when nobody in it has played for a while.'),
  float('AutoResetGuildTimeNoOnlinePlayers', 'Abandoned after (hours)', 'building', 1, 8760, 'Hours without anyone online before "Clear abandoned guilds" removes a guild.', { step: 1 }),
  {
    key: 'DenyTechnologyList', type: 'list', label: 'Blocked technologies', category: 'building', advanced: true, quotedItems: true, emptyAsBlank: true,
    help: 'Technology ids players can\'t unlock, separated by commas (for example GrapplingGun, GuildChest).',
  },
  flag('bEnableBuildingPlayerUIdDisplay', 'Show who built what', 'building', 'Buildings show their builder\'s player id.', { advanced: true }),
  int('BuildingNameDisplayCacheTTLSeconds', 'Builder name refresh (seconds)', 'building', 1, 3600, 'How long builder names are cached.', { advanced: true }),

  // ── Server & players ──
  text('ServerName', 'Server name', 'server', 'Shown in the server list and to friends.', { popular: true }),
  text('ServerDescription', 'Description', 'server', 'Shown under the name in the community server list.'),
  { key: 'ServerPassword', type: 'password', label: 'Join password', category: 'server', secret: true, popular: true, help: 'Friends type this to join. Empty = anyone who knows the address can join.' },
  { key: 'AdminPassword', type: 'password', label: 'Admin password', category: 'server', secret: true, managed: true, help: 'The app needs it to talk to the server. In game, type /AdminPassword <password> in chat to become admin.' },
  int('ServerPlayerMaxNum', 'Max players', 'server', 1, 32, 'Most players online at once (32 is the game\'s limit).', { popular: true, overriddenByArg: '-players' }),
  {
    key: 'CrossplayPlatforms', type: 'list', label: 'Platforms that can join', category: 'server',
    help: 'Steam, Xbox, PS5, Mac. Xbox and PS5 players can only find community servers.',
  },
  flag('bIsPvP', 'PvP', 'server', 'Player-versus-player rules (an experimental mode). Also turn on "Players can hurt each other".', { popular: true }),
  flag('bEnablePlayerToPlayerDamage', 'Players can hurt each other', 'server', 'Needed for PvP.'),
  flag('bEnableFriendlyFire', 'Friendly fire', 'server', 'Players in the same guild can hurt each other.'),
  flag('bEnableDefenseOtherGuildPlayer', 'Base Pals fight other guilds', 'server', 'Base Pals attack players from other guilds (PvP).', { advanced: true }),
  flag('bAdditionalDropItemWhenPlayerKillingInPvPMode', 'PvP: drop a bonus item on kill', 'server', 'A player killed in PvP drops an extra item.', { advanced: true }),
  text('AdditionalDropItemWhenPlayerKillingInPvPMode', 'PvP: bonus item id', 'server', 'The item id dropped on a PvP kill.', { advanced: true }),
  int('AdditionalDropItemNumWhenPlayerKillingInPvPMode', 'PvP: bonus item count', 'server', 1, 999, 'How many of the bonus item drop.', { advanced: true }),
  flag('bDisplayPvPItemNumOnWorldMap_BaseCamp', 'PvP: show base loot on the map', 'server', 'The map shows how many PvP items each base holds.', { advanced: true }),
  flag('bDisplayPvPItemNumOnWorldMap_Player', 'PvP: show players on the map', 'server', 'The map shows players and the PvP items they carry.', { advanced: true }),
  flag('bEnableFastTravel', 'Fast travel', 'server', 'Players can fast travel.', { popular: true }),
  flag('bEnableFastTravelOnlyBaseCamp', 'Fast travel only between bases', 'server', 'Fast travel works only from base to base.'),
  flag('bIsStartLocationSelectByMap', 'Pick your start location', 'server', 'New players choose where they start on the map.'),
  flag('bExistPlayerAfterLogout', 'Players stay in the world after logging out', 'server', 'Logged-out players lie asleep where they left (and can be attacked).'),
  flag('bShowPlayerList', 'Player list in the menu', 'server', 'Everyone can see who is online from the Esc menu.', { popular: true }),
  flag('bIsShowJoinLeftMessage', 'Join and leave messages', 'server', 'Chat says when someone joins or leaves.'),
  flag('bEnableVoiceChat', 'Voice chat', 'server', 'In-game proximity voice chat.', { popular: true }),
  float('VoiceChatMaxVolumeDistance', 'Voice: full volume up to', 'server', 0, 100000, 'Distance (cm) within which voices are at full volume.', { step: 100, advanced: true }),
  float('VoiceChatZeroVolumeDistance', 'Voice: silent beyond', 'server', 0, 100000, 'Distance (cm) beyond which voices can\'t be heard.', { step: 100, advanced: true }),
  int('ChatPostLimitPerMinute', 'Chat messages per minute', 'server', 1, 600, 'Anti-spam limit per player.', { advanced: true }),
  flag('bAllowClientMod', 'Allow players with mods', 'server', 'Players who have mods turned on may join.'),
  flag('bEnableAimAssistPad', 'Aim assist (controller)', 'server', 'For players on a controller.', { advanced: true }),
  flag('bEnableAimAssistKeyboard', 'Aim assist (mouse and keyboard)', 'server', 'For players on mouse and keyboard.', { advanced: true }),
  flag('bIsUseBackupSaveData', 'Game\'s own world backups', 'server', 'The server keeps rolling copies of the world in its backup folder. Uses more disk.'),
  float('AutoSaveSpan', 'Autosave every (seconds)', 'server', 10, 3600, 'How often the world is saved.', { step: 10 }),
  flag('bEnableNonLoginPenalty', 'Penalty for long absence', 'server', 'Base Pals get hungry and unhappy while their owner is offline.', { advanced: true }),

  // ── Advanced ──
  int('PublicPort', 'Public port (community servers)', 'advanced', 1, 65535, 'Only for the community list when your router maps a different outside port. Doesn\'t change the port the server listens on.', { advanced: true }),
  text('PublicIP', 'Public IP (community servers)', 'advanced', 'Only if the community list shows the wrong address. Empty = detected automatically.', { advanced: true }),
  flag('RESTAPIEnabled', 'Admin API', 'advanced', 'The app uses it to see players, save and stop the server safely. Always on.', { managed: true, advanced: true }),
  int('RESTAPIPort', 'Admin API port', 'advanced', 1024, 65535, 'TCP. Keep it closed in your router.', { managed: true, advanced: true }),
  flag('RCONEnabled', 'RCON (old admin protocol)', 'advanced', 'Deprecated by Pocketpair and scheduled to stop working. The app doesn\'t need it.', { advanced: true }),
  int('RCONPort', 'RCON port', 'advanced', 1024, 65535, 'TCP.', { advanced: true }),
  {
    key: 'LogFormatType', type: 'enum', label: 'Log format', category: 'advanced', advanced: true, help: 'Text is easier to read; the app understands both.',
    options: [{ value: 'Text', label: 'Text' }, { value: 'Json', label: 'JSON' }],
  },
  flag('bUseAuth', 'Check players with the platform', 'advanced', 'Verifies each player\'s account. Leave on.', { advanced: true }),
  text('BanListURL', 'Shared ban list address', 'advanced', 'Pocketpair\'s list of banned accounts. If the server can\'t reach it, players may fail to join.', { advanced: true }),
  float('ServerReplicatePawnCullDistance', 'Pal sync distance (cm)', 'advanced', 5000, 15000, 'How far from players Pals are kept in sync. Lower helps a busy server.', { step: 500, advanced: true }),
  float('ItemContainerForceMarkDirtyInterval', 'Chest re-sync interval (seconds)', 'advanced', 0.1, 60, 'How often an open chest is re-synced.', { advanced: true }),
  float('PlayerDataPalStorageUpdateCheckTickInterval', 'Pal storage check interval (seconds)', 'advanced', 0.1, 60, 'Internal tick for Pal storage updates.', { advanced: true }),
  float('AutoTransferMasterCheckIntervalSeconds', 'Guild leader check interval (seconds)', 'advanced', 60, 86400, 'How often inactive guild leaders are checked.', { advanced: true }),
  int('AutoTransferMasterThresholdDays', 'Hand over guild after (days)', 'advanced', 1, 365, 'Leadership moves to another member when the leader is away this long.', { advanced: true }),
  int('MaxGuildsPerFrame', 'Guilds processed per frame', 'advanced', 1, 1000, 'Internal performance knob.', { advanced: true }),

  // ── In the file, does nothing on a dedicated server ──
  { key: 'Difficulty', type: 'enum', options: [{ value: 'None', label: 'None' }], label: 'Difficulty', category: 'advanced', unused: 'Not used by the game; the rates above are the difficulty.' },
  { key: 'bIsMultiplay', type: 'bool', label: 'Multiplay', category: 'advanced', unused: 'Co-op only.' },
  { key: 'CoopPlayerMaxNum', type: 'int', label: 'Co-op players', category: 'advanced', unused: 'Co-op worlds only; dedicated servers use Max players.' },
  { key: 'Region', type: 'string', label: 'Region', category: 'advanced', unused: 'Not used.' },
  { key: 'bActiveUNKO', type: 'bool', label: 'Pal droppings', category: 'advanced', unused: 'Not used.' },
  { key: 'DropItemMaxNum_UNKO', type: 'int', label: 'Most droppings', category: 'advanced', unused: 'Not used.' },
  { key: 'AllowConnectPlatform', type: 'string', label: 'Allowed platform (old)', category: 'advanced', unused: 'Replaced by CrossplayPlatforms in 1.0.' },
]

export const SETTINGS_BY_KEY: ReadonlyMap<string, SettingDef> = new Map(SETTINGS.map(s => [s.key, s]))

// ── Raw file text <-> the strings the schema engine works with ───────────────

/**
 * A raw file value as the plain string the form parses: quotes removed, tuples as
 * comma-separated items. Unknown keys get the same treatment by shape.
 */
export function plainFromRaw(key: string, raw: string): string {
  const def = SETTINGS_BY_KEY.get(key)
  const t = raw.trim()
  if (def?.type === 'list' || (!def && t.startsWith('('))) return tupleItems(t).join(',')
  return unquote(t)
}

/**
 * A plain value from the form as the file writes it. `previousRaw` keeps the file's own style
 * for keys this table doesn't know (quoted stays quoted).
 */
export function rawFromPlain(key: string, plain: string, previousRaw?: string): string {
  const def = SETTINGS_BY_KEY.get(key)
  const type = def?.type
  if (!def) {
    const prev = previousRaw?.trim() ?? ''
    if (prev.startsWith('"')) return quote(plain)
    if (prev.startsWith('(')) return `(${splitList(plain).join(',')})`
    // unquoted: anything that could end the entry or start another one is refused
    if (/[,()"=\r\n]/.test(plain)) throw new Error(`${key} can't hold that value (commas, brackets, quotes or "=").`)
    return plain
  }
  switch (type) {
    case 'bool': {
      const l = plain.trim().toLowerCase()
      return l === 'true' || l === '1' || l === 'yes' || l === 'on' ? 'True' : 'False'
    }
    case 'float': {
      const n = Number(plain)
      // a value that isn't a number is refused, never written as typed (review L10)
      if (!Number.isFinite(n) || plain.trim() === '') throw new Error(`${def.label || key} needs a number.`)
      return formatFloat(n)
    }
    case 'int': {
      const n = Number(plain)
      if (!Number.isFinite(n) || plain.trim() === '') throw new Error(`${def.label || key} needs a whole number.`)
      return String(Math.trunc(n))
    }
    case 'string':
    case 'password':
      return quote(plain)
    case 'list': {
      const items = splitList(plain)
      if (!items.length) return def.emptyAsBlank ? '' : '()'
      return `(${items.map(i => (def.quotedItems ? quote(i) : i)).join(',')})`
    }
    case 'enum':
    default:
      if (!/^[A-Za-z0-9_.+-]*$/.test(plain.trim())) throw new Error(`${def.label || key} can't be "${plain.trim().slice(0, 40)}".`)
      return plain.trim()
  }
}

function splitList(plain: string): string[] {
  return plain.split(',').map(s => s.trim()).filter(Boolean)
}
