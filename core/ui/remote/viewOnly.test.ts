// Which buttons a view-only browser greys out (viewOnly.ts, read by the shared Button)

import { describe, it, expect } from 'vitest'
import { createElement } from 'react'
import { blockedForViewer, looksLikeAction, textOf } from './viewOnly'

describe('view-only buttons', () => {
  it('knows the buttons that change something by their words', () => {
    for (const l of ['Start server', 'Allow through the firewall', 'Save and stop', 'Restart', 'Install the server', 'Create server', 'Snapshot now', 'Delete profile', 'Add it', 'Restore my mods',
      'Play with this profile', 'Update mods', 'Import', 'Turn off', 'Make the code', 'Copy it to the server', 'Back up now', 'Roll back', 'Kick', 'Use this world', 'Test']) {
      expect(looksLikeAction(l), l).toBe(true)
    }
    for (const l of ['Next', 'Back', 'Cancel', 'Close', 'Continue', 'Details', 'Play', 'Host a server', 'Open folder', 'Get it on Steam', 'Check the code', 'Search',
      'I have a code', 'Show the log', 'Check mods for updates', 'Copy', 'Refresh', 'Settings', 'Startup log', 'Starter guide']) {
      expect(looksLikeAction(l), l).toBe(false)
    }
  })

  it('reads the words out of a button\'s children', () => {
    expect(textOf(['Save ', createElement('span', null, 'world'), 3, null, false])).toBe('Save world3')
    expect(textOf(createElement('b', null, createElement('i', null, 'Stop')))).toBe('Stop')
  })

  it('only greys out on a view-only device, and a screen can say for sure', () => {
    expect(blockedForViewer(false, { label: 'Delete', variant: 'danger' })).toBe(false)
    expect(blockedForViewer(true, { label: 'Delete' })).toBe(true)
    expect(blockedForViewer(true, { label: 'Leave', variant: 'danger' })).toBe(true)
    expect(blockedForViewer(true, { label: 'Next', variant: 'primary' })).toBe(false)
    expect(blockedForViewer(true, { label: 'Next', act: true })).toBe(true)
    expect(blockedForViewer(true, { label: 'Start', act: false })).toBe(false)
  })
})
