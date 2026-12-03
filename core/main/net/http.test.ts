import { describe, it, expect } from 'vitest'
import { httpRequest } from './http'

describe('the app\'s https requests', () => {
  it('refuses plain http and hosts the caller did not allow, before connecting', async () => {
    await expect(httpRequest('http://thunderstore.io/')).rejects.toThrow(/https/)
    await expect(httpRequest('https://example.com/', { allowHosts: /(^|\.)thunderstore\.io$/ })).rejects.toThrow(/isn't a site/)
    await expect(httpRequest('not a url')).rejects.toThrow(/Bad address/)
  })
})
