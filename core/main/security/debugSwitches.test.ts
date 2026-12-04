// Task: the packaged app accepted --remote-debugging-port; it must refuse debugging switches.
import { describe, it, expect } from 'vitest'
import { debugSwitchesIn } from './debugSwitches'

const exe = 'C:/Program Files/kestrels-nest/kestrels-nest.exe'

describe('debugging switches the packaged app refuses', () => {
  it('finds remote debugging and inspector switches in every spelling', () => {
    expect(debugSwitchesIn([exe, '--remote-debugging-port=9222'], 'win32')).toEqual(['remote-debugging-port'])
    expect(debugSwitchesIn([exe, '--remote-debugging-pipe'], 'win32')).toEqual(['remote-debugging-pipe'])
    expect(debugSwitchesIn([exe, '-Remote-Debugging-Port=9222'], 'win32')).toEqual(['remote-debugging-port'])
    expect(debugSwitchesIn([exe, '/remote-debugging-port=9222'], 'win32')).toEqual(['remote-debugging-port'])
    expect(debugSwitchesIn([exe, '--inspect'], 'win32')).toEqual(['inspect'])
    expect(debugSwitchesIn([exe, '--inspect-brk=9229', '--inspect-port=1'], 'linux')).toEqual(['inspect-brk', 'inspect-port'])
    expect(debugSwitchesIn([exe, '--', '--remote-debugging-port=1'], 'linux')).toEqual(['remote-debugging-port'])
    expect(debugSwitchesIn([exe, '--js-flags=--allow-natives-syntax'], 'linux')).toEqual(['js-flags'])
  })

  it('leaves ordinary switches and join links alone', () => {
    expect(debugSwitchesIn([exe, '--user-data-dir=C:/GHTest/x', 'kestrelsnest://join/KN1.abc.def', '--hidden', '--allow-file-access-from-files'], 'win32')).toEqual([])
    // the exe's own path is never read as a switch
    expect(debugSwitchesIn(['/inspect/kestrels-nest'], 'linux')).toEqual([])
  })
})
