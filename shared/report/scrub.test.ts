import { describe, expect, it } from 'vitest'
import { scrubText, SECRET, type ScrubContext } from './scrub'

const WIN: ScrubContext = {
  homes: ['C:\\Users\\alexk'],
  users: ['alexk'],
  computerNames: ['ALEX-GAMING-PC'],
  steamNames: ['alexk_steam', 'KestrelFan'],
}
const LINUX: ScrubContext = {
  homes: ['/home/alexk'],
  users: ['alexk'],
  computerNames: ['alex-deck'],
  steamNames: ['alexk_steam'],
}

// nothing of these may survive in any output below
const PERSONAL = ['alexk', 'ALEX-GAMING-PC', 'alex-deck', 'KestrelFan', '76561198012345678', '203.0.113.45', '198.51.100.7', '192.168.1.20', '10.0.0.5',
  '2001:db8:85a3::8a2e:370:7334', 'friend@example.com']

function clean(out: string) {
  for (const p of PERSONAL) expect(out.toLowerCase(), `"${p}" left in:\n${out}`).not.toContain(p.toLowerCase())
}

describe('scrubText: known secrets', () => {
  it('cuts every known value, longest first, and its JSON and URL forms', () => {
    const out = scrubText('pw hunter22 and hunter22-long, json "a\\\\b c", url a%5Cb%20c', { secrets: ['hunter22', 'hunter22-long', 'a\\b c'] })
    expect(out).toBe(`pw ${SECRET} and ${SECRET}, json "${SECRET}", url ${SECRET}`)
  })
  it('ignores values too short to be secrets', () => {
    expect(scrubText('port 1 of 2, abc', { secrets: ['1', 'abc', ''] })).toBe('port 1 of 2, abc')
  })
  it('is idempotent', () => {
    const text = 'Session "x" with join code 123456 and IP 203.0.113.45:2456, C:\\Users\\alexk\\x, password=abc, KN1.abcdefghij.abcd'
    const once = scrubText(text, WIN)
    expect(scrubText(once, WIN)).toBe(once)
  })
})

describe('scrubText: Valheim', () => {
  it('a server log and its command line', () => {
    const log = [
      '12/04/2026 18:22:10: Session "Alex World" with join code 482913 and IP 203.0.113.45:2456 is active with 1 player(s)',
      '12/04/2026 18:22:11: Got connection SteamID 76561198012345678',
      '12/04/2026 18:22:11: Got handshake from client 76561198012345678',
      'Start: C:\\Users\\alexk\\AppData\\Roaming\\kestrels-nest\\games\\valheim\\servers\\s-1\\valheim_server.exe -nographics -batchmode -name "Alex World" -port 2456 -world "Dedicated" -password "hunter22" -public 0',
      'Valheim version: 0.219.16.1 (network version 34)',
      'Loading config C:/Users/alexk/AppData/Roaming/kestrels-nest/games/valheim/settings.json',
    ].join('\n')
    const out = scrubText(log, { ...WIN, secrets: ['hunter22'] })
    clean(out)
    expect(out).toContain('join code <code>')
    expect(out).toContain('IP <ip>:2456')
    expect(out).toContain('SteamID <steamid>')
    expect(out).toContain(`-password "${SECRET}"`)
    expect(out).toContain('~\\AppData\\Roaming\\kestrels-nest')
    expect(out).toContain('~/AppData/Roaming')
    // a version that looks like an address stays
    expect(out).toContain('version: 0.219.16.1')
    expect(out).toContain('-port 2456')
  })
  it('a password it was never told about, on the command line', () => {
    expect(scrubText('valheim_server -name x -password secretpw -public 1')).toBe(`valheim_server -name x -password ${SECRET} -public 1`)
  })
})

describe('scrubText: WorldBox', () => {
  it('Player.log, co-op and the bridge file', () => {
    const text = [
      'Player.log: /home/alexk/.config/unity3d/mkarpenko/WorldBox/Player.log',
      'Co-op: game link up (CoopHost 1.2.0); hosting yes, 1 guest(s), reach internet, internet upnp/open',
      'invite KN1.eJyrVkrLz1eyUkpKLFKqBQAxcQVb.3f9a1c2b',
      'join link kestrelsnest://join/KN1.eJyrVkrLz1eyUkpKLFKqBQAxcQVb.3f9a1c2b',
      'web join https://example.org/join/#KN1.eJyrVkrLz1eyUkpKLFKqBQAxcQVb.3f9a1c2b',
      '{"port":27777,"token":"9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08","pid":4242}',
      '[coop] guest "Bob" connected from 192.168.1.20:51515',
      '[coop] guest connected from [2001:db8:85a3::8a2e:370:7334]:51515',
      'NML: loaded mod KestrelTools 1.4.2 from /home/alexk/.local/share/Steam/steamapps/common/worldbox/Mods',
    ].join('\n')
    const out = scrubText(text, { ...LINUX, secrets: ['q7Ue0yXq0nQm8b3oKk2Vw6v1sXl0hY2cFQm8b3oKk2V'] })
    clean(out)
    expect(out).toContain('~/.config/unity3d')
    expect(out).toContain('invite <share code>')
    expect(out).toContain('kestrelsnest://join/<share code>')
    expect(out).toContain('/join/#<share code>')
    expect(out).toContain(`"token":"${SECRET}"`)
    expect(out).toContain('from <ip>:51515')
    expect(out).toContain('[<ip>]:51515')
    expect(out).toContain('KestrelTools 1.4.2')
  })
})

describe('scrubText: Project Zomboid', () => {
  it('server ini, the start line and a Steam login', () => {
    const text = [
      'Password=letmein',
      'RCONPassword=rc0npw!',
      'Public=false',
      'PublicName=Alex\'s Zomboid',
      'ServerPassword=',
      'DiscordToken=',
      'java ... -Dzomboid.steam=1 -servername kn -adminpassword "adm1n pw" -cachedir=C:\\Users\\alexk\\Zomboid',
      'Logging in user \'alexk_steam\' [U:1:52079950] to Steam Public...OK',
      'steamcmd +login alexk_steam hunter2pw +app_update 380870 +quit',
      'steamcmd +login anonymous +app_update 380870 validate +quit',
      'user KestrelFan joined (steam id 76561198012345678) from 198.51.100.7',
    ].join('\n')
    const out = scrubText(text, WIN)
    clean(out)
    expect(out).toContain(`Password=${SECRET}`)
    expect(out).toContain(`RCONPassword=${SECRET}`)
    expect(out).toContain('Public=false')
    // empty stays empty, the next line isn't taken
    expect(out).toContain('ServerPassword=\nDiscordToken=\n')
    expect(out).toContain(`-adminpassword "${SECRET}"`)
    expect(out).toContain('-cachedir=~\\Zomboid')
    expect(out).toContain("Logging in user '<steam name>' <steamid>")
    expect(out).toContain(`+login <steam name> ${SECRET} +app_update`)
    expect(out).toContain('+login anonymous +app_update')
    expect(out).toContain('user <steam name> joined')
  })
})

describe('scrubText: Palworld, 7 Days to Die, Satisfactory, Terraria, Don\'t Starve Together', () => {
  it('Palworld OptionSettings', () => {
    const out = scrubText('OptionSettings=(ServerName="Alex",AdminPassword="adm pw",ServerPassword="pal",PublicIP="203.0.113.45",PublicPort=8211,RCONEnabled=False)')
    expect(out).toContain(`AdminPassword="${SECRET}"`)
    expect(out).toContain(`ServerPassword="${SECRET}"`)
    expect(out).toContain('PublicIP="<ip>"')
    expect(out).toContain('PublicPort=8211')
  })
  it('7 Days to Die serverconfig.xml and telnet', () => {
    const text = [
      '<property name="ServerPassword" value="7dpass"/>',
      '<property name="TelnetPassword"\tvalue="tn pw" />',
      '<property name="ServerVisibility" value="0"/>',
      '<property name="ServerPassword" value=""/>',
      'Telnet connection from 10.0.0.5:51234',
      'INF [Auth] PlayerName \'KestrelFan\' (Steam_76561198012345678) joined',
    ].join('\n')
    const out = scrubText(text, WIN)
    clean(out)
    expect(out).toContain(`name="ServerPassword" value="${SECRET}"`)
    expect(out).toContain(`name="TelnetPassword"\tvalue="${SECRET}"`)
    expect(out).toContain('name="ServerVisibility" value="0"')
    expect(out).toContain('name="ServerPassword" value=""')
  })
  it('Satisfactory API calls', () => {
    const out = scrubText('POST https://192.168.1.20:7777/api/v1 Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.eyJwbCI6IkFQSSJ9.abc123 -> 200\n{"function":"PasswordLogin","data":{"password":"sfpw1","minimumPrivilegeLevel":"Administrator"}}\n{"authenticationToken":"ey12345678"}')
    clean(out)
    expect(out).toContain(`Bearer ${SECRET}`)
    expect(out).toContain(`"password":"${SECRET}"`)
    expect(out).toContain(`"authenticationToken":"${SECRET}"`)
    expect(out).toContain('"minimumPrivilegeLevel":"Administrator"')
  })
  it('Terraria serverconfig and DST cluster files', () => {
    const out = scrubText('password=terra1\nmaxplayers=8\n[NETWORK]\ncluster_password = dst pw\ncluster_key = abcdKey\ncluster_token: pds-g^KU_abcdefgh^1234=\n<AdminPassword>x9x9</AdminPassword>')
    expect(out).toContain(`password=${SECRET}`)
    expect(out).toContain('maxplayers=8')
    expect(out).toContain(`cluster_password = ${SECRET}`)
    expect(out).toContain(`cluster_key = ${SECRET}`)
    expect(out).toContain(`cluster_token: ${SECRET}`)
    expect(out).toContain(`<AdminPassword>${SECRET}</AdminPassword>`)
  })
  it('Lethal Company / R.E.P.O. BepInEx log paths', () => {
    const out = scrubText('[Info   : BepInEx] Loading [LethalLib 0.16.1]\nC:\\Users\\alexk\\AppData\\Roaming\\r2modmanPlus-local\\LethalCompany\\profiles\\Default\\BepInEx\\LogOutput.log', WIN)
    clean(out)
    expect(out).toContain('LethalLib 0.16.1')
    expect(out).toContain('~\\AppData\\Roaming\\r2modmanPlus-local')
  })
})

describe('scrubText: headless and the remote client', () => {
  it('pairing, cookies, addresses, the certificate', () => {
    const text = [
      'Pairing code: K7QM-3XRT  (one device, full access, valid until 18:40:00)',
      'Also in /home/alexk/.config/kestrels-nest/remote/pairing-code.txt',
      'Listening on https://0.0.0.0:7979 (LAN: https://192.168.1.20:7979, https://[fe80::1c2b:3a4d:5e6f:7a8b%eth0]:7979)',
      "[remote] paired 'Alex phone' (full access) from 192.168.1.20",
      'GET /api/state Cookie: __Host-kn_device=Zk9wLTFhcmFuZG9tLXRva2VuLXZhbHVl; theme=dark',
      'certificate SHA-256 AB:CD:EF:01:23:45:67:89:AB:CD:EF:01:23:45:67:89:AB:CD:EF:01:23:45:67:89:AB:CD:EF:01:23:45:67:89',
      'loopback http://127.0.0.1:7979 and http://[::1]:7979, any [::]:7979',
      'host alex-deck (SteamOS)',
    ].join('\n')
    const out = scrubText(text, { ...LINUX, secrets: ['K7QM3XRT', 'K7QM-3XRT'] })
    clean(out)
    expect(out).toContain(`Pairing code: ${SECRET}`)
    expect(out).toContain('~/.config/kestrels-nest')
    expect(out).toContain('https://0.0.0.0:7979')
    expect(out).toContain('https://<ip>:7979')
    expect(out).toContain('[<ip>]:7979')
    expect(out).toContain(`kn_device=${SECRET}; theme=dark`)
    expect(out).toContain('AB:CD:EF:01:23:45:67:89:AB:CD')
    expect(out).toContain('127.0.0.1:7979')
    expect(out).toContain('[::1]:7979')
    expect(out).toContain('[::]:7979')
    expect(out).toContain('host <pc>')
  })
  it('a pairing code the app was not told about', () => {
    expect(scrubText('pairing code AB12-CD34 made')).toBe(`pairing code ${SECRET} made`)
  })
})

describe('scrubText: people, links and places', () => {
  it('webhooks, e-mails, Steam IDs', () => {
    const out = scrubText('alerts to https://discord.com/api/webhooks/123456789012345678/AbCdEfGhIjKlMnOpQrStUvWxYz0123 ok; mail friend@example.com; [U:1:52079950] STEAM_0:1:2345678 steam_76561198012345678', WIN)
    clean(out)
    expect(out).toContain('alerts to <webhook link> ok')
    expect(out).toContain('mail <email>')
    expect(out).toContain('<steamid> <steamid> steam_<steamid>')
  })
  it('home and user folders in every spelling, other users\' folders left alone', () => {
    const out = scrubText('a C:\\Users\\alexk\\x b c:/users/ALEXK/y c "C:\\\\Users\\\\alexk\\\\z" d \\\\wsl$\\Ubuntu\\home\\alexk\\w e /mnt/c/Users/alexk/v f C:\\Users\\Public\\g', WIN)
    expect(out).toBe('a ~\\x b ~/y c "~\\\\z" d \\\\wsl$\\Ubuntu\\home\\<user>\\w e /mnt/c/Users/<user>/v f C:\\Users\\Public\\g')
  })
  it('a common user name is only cut from paths', () => {
    const out = scrubText('/home/deck/.local/share/Steam on a Steam Deck, user deck', { homes: ['/home/deck'], users: ['deck'] })
    expect(out).toBe('~/.local/share/Steam on a Steam Deck, user deck')
  })
  it('/root only as a whole home, not inside other paths', () => {
    expect(scrubText('/root/.config/x and /srv/root/y', { homes: ['/root'], users: ['root'] })).toBe('~/.config/x and /srv/root/y')
  })
  it('leaves times, versions and ordinary text alone', () => {
    const text = '12:34:56 build 1.0.0.2 version 42.12.3.1 Unity 2022.3.62f1 std::vector Foo::Bar MAC aa:bb:cc:dd:ee:ff 3.14 hasPassword: true Password: set passwordKey: server/s-1/password'
    expect(scrubText(text)).toBe(text)
  })
  it('scrubs addresses that only look like versions without a label', () => {
    expect(scrubText('connected to 8.8.8.8 and 256.1.1.1')).toBe('connected to <ip> and 256.1.1.1')
  })
  // review R2-M1: "server" ends in "ver", "dev" in "v"; the address after one was kept
  it('scrubs an address after a word that only ends like a version label', () => {
    expect(scrubText('Connecting to server 203.0.113.5:2456')).toBe('Connecting to server <ip>:2456')
    expect(scrubText('Joining server=198.51.100.7')).toBe('Joining server=<ip>')
    expect(scrubText('Server: 198.51.100.7, SERVER 10.1.2.3')).toBe('Server: <ip>, SERVER <ip>')
    expect(scrubText('observer 198.51.100.7 dev 10.1.2.3 rebuild 203.0.113.45')).toBe('observer <ip> dev <ip> rebuild <ip>')
  })
  it('keeps versions with a label of their own, camelCase ones too', () => {
    const text = 'v1.2.3.4 v 1.2.3.4 ver: 1.2.3.4 Build=1.2.3.4 AssemblyVersion=1.0.0.1 FileVersion 2.0.1.3 game_build 1.2.3.4'
    expect(scrubText(text)).toBe(text)
  })
})
