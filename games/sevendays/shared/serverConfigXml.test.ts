import { describe, it, expect } from 'vitest'
import { readServerConfig, writeServerConfig, emptyServerConfig, xmlEscape, xmlUnescape, SERVER_CONFIG_CODEC } from './serverConfigXml'

const CRLF = '\r\n'
// the shipped V3.4.0 file's layout: tabs, CRLF, comments after values, a commented-out property
const SHIPPED = [
  '<?xml version="1.0"?>',
  '<ServerSettings>',
  '\t<!-- GENERAL SERVER SETTINGS -->',
  '',
  '\t<property name="ServerName"\t\t\t\t\t\tvalue="My Game Host"/>\t\t<!-- Whatever you want the name of the server to be. -->',
  '\t<property name="ServerPassword"\t\t\t\t\tvalue=""/>\t\t\t\t\t<!-- Password to gain entry to the server -->',
  '\t<property name="ServerPort"\t\t\t\t\t\tvalue="26900"/>\t\t\t\t<!-- Port you want the server to listen on. -->',
  '\t<!-- <property name="UserDataFolder"\t\t\tvalue="absolute_path"/> -->\t<!-- Use this to override where the server stores all user data -->',
  '\t<property name="SandboxCode"\t\t\t\t\tvalue="AAAJABJACJADJARFBNC"/>\t<!-- Currently set to the default difficulty of Adventurer. -->',
  '</ServerSettings>',
  '',
].join(CRLF)

describe('serverconfig.xml', () => {
  it('reads live properties and skips commented-out ones', () => {
    const v = readServerConfig(SHIPPED)
    expect(v).toEqual({ ServerName: 'My Game Host', ServerPassword: '', ServerPort: '26900', SandboxCode: 'AAAJABJACJADJARFBNC' })
    expect('UserDataFolder' in v).toBe(false)
  })

  it('changes only the value, keeping tabs, comments and CRLF', () => {
    const out = writeServerConfig(SHIPPED, { ServerName: 'Friday "night" <server>', ServerPort: '26910' })
    expect(out.split(CRLF)[4]).toBe('\t<property name="ServerName"\t\t\t\t\t\tvalue="Friday &quot;night&quot; &lt;server&gt;"/>\t\t<!-- Whatever you want the name of the server to be. -->')
    expect(readServerConfig(out).ServerName).toBe('Friday "night" <server>')
    expect(readServerConfig(out).ServerPort).toBe('26910')
    expect(out.replace(/value="[^"]*"/g, '')).toBe(SHIPPED.replace(/value="[^"]*"/g, ''))
  })

  it('adds a property the file only has in a comment before </ServerSettings>, with the file\'s indent and line ending', () => {
    const out = writeServerConfig(SHIPPED, { UserDataFolder: 'C:\\KN\\data' })
    const lines = out.split(CRLF)
    expect(lines[lines.length - 3]).toBe('\t<property name="UserDataFolder" value="C:\\KN\\data"/>')
    expect(lines[lines.length - 2]).toBe('</ServerSettings>')
    expect(lines[7]).toContain('<!-- <property name="UserDataFolder"')
    expect(readServerConfig(out).UserDataFolder).toBe('C:\\KN\\data')
  })

  it('refuses odd property names and makes a whole file from nothing', () => {
    expect(writeServerConfig(SHIPPED, { 'a"b': 'x' })).toBe(SHIPPED)
    const made = writeServerConfig(emptyServerConfig(), { ServerName: 'A' })
    expect(readServerConfig(made)).toEqual({ ServerName: 'A' })
    expect(readServerConfig(writeServerConfig('garbage', { ServerName: 'B' }))).toEqual({ ServerName: 'B' })
  })

  it('uses the last copy of a property, like the game, and changes every copy', () => {
    const twice = SHIPPED.replace('</ServerSettings>', '\t<property name="ServerPort" value="27000"/>\r\n</ServerSettings>')
    expect(readServerConfig(twice).ServerPort).toBe('27000')
    expect(readServerConfig(writeServerConfig(twice, { ServerPort: '1' })).ServerPort).toBe('1')
    expect(writeServerConfig(twice, { ServerPort: '1' }).match(/value="1"/g)).toHaveLength(2)
  })

  it('escapes and unescapes the XML entities', () => {
    expect(xmlUnescape(xmlEscape('a & b < "c" >'))).toBe('a & b < "c" >')
    expect(xmlUnescape('&#65;&#x42;&apos;')).toBe("AB'")
    expect(SERVER_CONFIG_CODEC.read(SHIPPED).ServerPort).toBe('26900')
  })
})
