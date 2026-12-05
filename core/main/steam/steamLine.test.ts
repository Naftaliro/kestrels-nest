// SteamCMD's output lines as the app passes them on: Linux SteamCMD colours its text with ANSI
// escape codes (seen in the Linux DST run: "Downloading item 356930882 ...ESC[0m"), which must
// not reach the lines people see or the code that reads them.

import { describe, it, expect } from 'vitest'
import { cleanSteamLine, steamProgress } from './steamcmd'

const ESC = '\u001b'

describe('SteamCMD lines', () => {
  it('takes out colour codes and stray escapes, keeps the text', () => {
    expect(cleanSteamLine(`Downloading item 356930882 ...${ESC}[0m`)).toBe('Downloading item 356930882 ...')
    expect(cleanSteamLine(`${ESC}[0mSuccess. Downloaded item 356930882 to "/x/1_legacy.bin" (6589 bytes) `)).toBe('Success. Downloaded item 356930882 to "/x/1_legacy.bin" (6589 bytes)')
    expect(cleanSteamLine(`${ESC}[1m${ESC}[33mWarning${ESC}[0m: x${ESC}`)).toBe('Warning: x')
    expect(cleanSteamLine(`${ESC}[?25lLoading Steam API...OK`)).toBe('Loading Steam API...OK')
    expect(cleanSteamLine("Success! App '343050' fully installed.")).toBe("Success! App '343050' fully installed.")
    expect(cleanSteamLine(`  ${ESC}[0m  `)).toBe('')
  })

  it('a coloured progress line still reads as progress', () => {
    expect(steamProgress(cleanSteamLine(`${ESC}[0m Update state (0x61) downloading, progress: 42.50 (1 / 2)`), 'DST')).toBe('DST: downloading 43%')
  })
})
