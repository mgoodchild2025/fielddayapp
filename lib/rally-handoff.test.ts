import { describe, expect, it } from 'vitest'
import { createNonceLedger, handoffSecret, HANDOFF_TTL_MS, makeHandoff, normalHost, readHandoff } from './rally-handoff'

const secret = handoffSecret({ SUPABASE_SERVICE_ROLE_KEY: 'test-key' })!
const other = handoffSecret({ SUPABASE_SERVICE_ROLE_KEY: 'another-key' })!
const uid = '3f2b8c1e-1d2a-4b5c-9e8f-0a1b2c3d4e5f'
const host = 'kaboom.fielddayapp.ca'
const t0 = 1_800_000_000_000

describe('rally point sign-in handoff', () => {
  it('needs a key', () => {
    expect(handoffSecret({})).toBeNull()
    expect(secret.equals(other)).toBe(false)
  })

  it('reads back the code it made, on the same site, before it expires', () => {
    const code = makeHandoff(uid, host, secret, t0, 'abcdefghijkl')
    expect(readHandoff(code, host, secret, t0 + 1000)).toEqual({ userId: uid, host, exp: t0 + HANDOFF_TTL_MS, nonce: 'abcdefghijkl' })
    expect(readHandoff(code, 'Kaboom.FielddayApp.ca.', secret, t0)).not.toBeNull()
  })

  it('refuses an expired code, another site, another key and a tampered code', () => {
    const code = makeHandoff(uid, host, secret, t0)
    expect(readHandoff(code, host, secret, t0 + HANDOFF_TTL_MS)).toBeNull()
    expect(readHandoff(code, 'other.fielddayapp.ca', secret, t0)).toBeNull()
    expect(readHandoff(code, host, other, t0)).toBeNull()
    const [v, payload, sig] = code.split('.')
    const forged = Buffer.from(JSON.stringify({ u: uid, h: host, e: t0 + 10 * HANDOFF_TTL_MS, n: 'abcdefghijkl' })).toString('base64url')
    expect(readHandoff(`${v}.${forged}.${sig}`, host, secret, t0)).toBeNull()
    // (the first character: the last one of a base64url HMAC has unused bits, and setting it to a fixed letter was a no-op 1 time in 64)
    expect(readHandoff(`${v}.${payload}.${sig[0] === 'A' ? 'B' : 'A'}${sig.slice(1)}`, host, secret, t0)).toBeNull()
  })

  it('refuses junk', () => {
    for (const junk of [null, 42, '', 'v1', 'v1.a.b', 'v2.a.b', 'x'.repeat(500)]) expect(readHandoff(junk, host, secret, t0)).toBeNull()
    expect(readHandoff(makeHandoff('not-a-uuid', host, secret, t0), host, secret, t0)).toBeNull()
    expect(readHandoff(makeHandoff(uid, '', secret, t0), '', secret, t0)).toBeNull()
  })

  it('refuses a code that claims to live longer than a handoff can', () => {
    // signed with the right key but an expiry past the window (a clock jump, or a future format) is not taken
    const code = makeHandoff(uid, host, secret, t0 + HANDOFF_TTL_MS)
    expect(readHandoff(code, host, secret, t0 - 1)).toBeNull()
  })

  it('spends a nonce once, and forgets it after the code would have expired', () => {
    const ledger = createNonceLedger()
    expect(ledger.spend('n1', t0 + 100, t0)).toBe(true)
    expect(ledger.spend('n1', t0 + 100, t0 + 50)).toBe(false)
    expect(ledger.spend('n2', t0 + 300, t0 + 200)).toBe(true)
    expect(ledger.size()).toBe(1) // n1 expired and was dropped
  })

  it('normalises hosts', () => {
    expect(normalHost(' Kaboom.FielddayApp.CA. ')).toBe('kaboom.fielddayapp.ca')
    expect(normalHost(null)).toBe('')
  })
})
