import { afterEach, describe, expect, it, vi } from 'vitest'
import { dnsLookupNames, verifyCnameRecords } from './dns-check'

afterEach(() => vi.unstubAllGlobals())

describe('dnsLookupNames', () => {
  it('reads a host relative to the registered domain', () => {
    expect(dnsLookupNames('_railway-verify.www', 'www.club.com')).toContain('_railway-verify.www.club.com')
    expect(dnsLookupNames('_railway-verify.play', 'play.club.co.uk')).toContain('_railway-verify.play.club.co.uk')
    expect(dnsLookupNames('www', 'www.club.com')).toContain('www.club.com')
    expect(dnsLookupNames('_railway-verify', 'club.com')).toContain('_railway-verify.club.com')
  })
  it('leaves a full name alone', () => {
    expect(dnsLookupNames('_railway-verify.www.club.com.', 'www.club.com')).toEqual(['_railway-verify.www.club.com', 'www.club.com'])
  })
})

describe('verifyCnameRecords', () => {
  const txt = { hostlabel: '_railway-verify.www', requiredValue: 'railway-verify=abc', recordType: 'TXT', status: 'PENDING' } as const
  const answering = (value: string) => vi.stubGlobal('fetch', async (url: string) => {
    const name = new URL(url).searchParams.get('name')
    return Response.json({ Answer: name === '_railway-verify.www.club.com' ? [{ type: 16, data: `"${value}"` }] : [] })
  })

  it('verifies the TXT record of a www domain', async () => {
    answering('railway-verify=abc')
    expect((await verifyCnameRecords([txt], 'www.club.com'))[0].status).toBe('VALID')
  })
  it('stays pending when the value is wrong', async () => {
    answering('railway-verify=old')
    expect((await verifyCnameRecords([txt], 'www.club.com'))[0].status).toBe('PENDING')
  })
})
