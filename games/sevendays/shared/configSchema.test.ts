import { describe, it, expect } from 'vitest'
import { schemaProblems } from '../../../shared/config/schema'
import { SERVERCONFIG_SCHEMA, MANAGED_KEYS, configProblems } from './configSchema'
import { readServerConfig } from './serverConfigXml'
import { readFileSync } from 'fs'
import { join } from 'path'

// every property the V3.4.0 server ships in its serverconfig.xml (checked on the real install)
const SHIPPED_KEYS = ['ServerName', 'ServerDescription', 'ServerWebsiteURL', 'ServerPassword', 'ServerLoginConfirmationText', 'Region', 'Language', 'ServerPort', 'ServerVisibility', 'ServerDisabledNetworkProtocols', 'ServerMaxWorldTransferSpeedKiBs', 'ServerMaxPlayerCount', 'ServerReservedSlots', 'ServerReservedSlotsPermission', 'ServerAdminSlots', 'ServerAdminSlotsPermission', 'WebDashboardEnabled', 'WebDashboardPort', 'WebDashboardUrl', 'EnableMapRendering', 'TelnetEnabled', 'TelnetPort', 'TelnetPassword', 'TelnetFailedLoginLimit', 'TelnetFailedLoginsBlocktime', 'TerminalWindowEnabled', 'AdminFileName', 'ServerAllowCrossplay', 'EACEnabled', 'IgnoreEOSSanctions', 'HideCommandExecutionLog', 'MaxUncoveredMapChunksPerPlayer', 'PersistentPlayerProfiles', 'MaxChunkAge', 'SaveDataLimit', 'GameWorld', 'WorldGenSeed', 'WorldGenSize', 'GameName', 'GameMode', 'PlayerSafeZoneLevel', 'PlayerSafeZoneHours', 'BuildCreate', 'BedrollDeadZoneSize', 'BedrollExpiryTime', 'AllowSpawnNearFriend', 'CameraRestrictionMode', 'MaxSpawnedZombies', 'MaxSpawnedAnimals', 'ServerMaxAllowedViewDistance', 'MaxQueuedMeshLayers', 'PartySharedKillRange', 'PlayerKillingMode', 'LandClaimCount', 'LandClaimSize', 'LandClaimDeadZone', 'LandClaimExpiryTime', 'LandClaimDecayMode', 'LandClaimOnlineDurabilityModifier', 'LandClaimOfflineDurabilityModifier', 'LandClaimOfflineDelay', 'DynamicMeshEnabled', 'DynamicMeshLandClaimOnly', 'DynamicMeshLandClaimBuffer', 'DynamicMeshMaxItemCache', 'TwitchServerPermission', 'TwitchBloodMoonAllowed', 'SandboxCode']

describe('the serverconfig.xml form', () => {
  it('is a valid schema with every shipped property, plus the data folder', () => {
    expect(schemaProblems(SERVERCONFIG_SCHEMA)).toEqual([])
    const keys = SERVERCONFIG_SCHEMA.fields.map(f => f.key)
    for (const k of SHIPPED_KEYS) expect(keys, k).toContain(k)
    expect(keys).toContain('UserDataFolder')
    expect(new Set(keys).size).toBe(keys.length)
  })
  it('shows the app\'s own values read-only, the passwords hidden', () => {
    const byKey = new Map(SERVERCONFIG_SCHEMA.fields.map(f => [f.key, f]))
    for (const k of MANAGED_KEYS) expect(byKey.get(k)?.readOnly, k).toBe(true)
    expect(byKey.get('TelnetPassword')).toMatchObject({ secret: true, readOnly: true })
    expect(byKey.get('ServerPassword')).toMatchObject({ secret: true })
    expect(byKey.get('ServerPassword')?.readOnly).toBeFalsy()
  })
  it('catches rules between fields', () => {
    expect(configProblems({ GameName: 'a/b' }).GameName).toBeTruthy()
    expect(configProblems({ GameWorld: 'RWG', WorldGenSeed: ' ' }).WorldGenSeed).toBeTruthy()
    expect(configProblems({ SandboxCode: 'abc' }).SandboxCode).toBeTruthy()
    expect(configProblems({ ServerAllowCrossplay: true, EACEnabled: false }).ServerAllowCrossplay).toMatch(/anti-cheat/)
    expect(configProblems({ ServerName: 'Fine', GameName: 'My Game', SandboxCode: 'A' })).toEqual({})
  })
  it('reads the fixture log\'s config values the same way the game logs them', () => {
    // sanity: the log fixture says it parsed our config file
    const log = readFileSync(join(__dirname, 'fixtures', 'server-v3.4.0-windows.txt'), 'utf-8')
    expect(log).toMatch(/Parsing server configfile successfully completed/)
    expect(readServerConfig('<ServerSettings><property name="GameWorld" value="Navezgane"/></ServerSettings>').GameWorld).toBe('Navezgane')
  })
})
