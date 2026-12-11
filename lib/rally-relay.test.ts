import { describe, it, expect, vi } from 'vitest'
import { joinRoom, leaveRoom, postToRoom } from './rally-relay'
import { isClientKey, RELAY_LIMITS } from './rally-relay-core'

vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', '') // no bridge to Supabase in tests: relay players only

const K1 = 'key-one-aaaaaaaaaaaa', K2 = 'key-two-bbbbbbbbbbbb'
const client = (id: string, key: string, ip = '1.1.1.1') => {
  const got: string[] = []
  return { c: { id, key, ip, send: (d: string) => got.push(d) }, got }
}

describe('rally relay rooms', () => {
  it('knows a key', () => {
    expect(isClientKey(K1)).toBe(true)
    expect(isClientKey('short')).toBe(false)
    expect(isClientKey('x'.repeat(65))).toBe(false)
  })
  it('lets only the stream owner post as them, and makes no room from a post', () => {
    expect(postToRoom('ZZZZ', 'aaaa1', K1, { msgs: [{ f: 'aaaa1' }] })).toBeNull() // no such room
    const a = client('aaaa1', K1), b = client('bbbb1', K2, '2.2.2.2')
    expect(joinRoom('ROOM', a.c)).toBe('ok')
    expect(joinRoom('ROOM', b.c)).toBe('ok')
    expect(postToRoom('ROOM', 'aaaa1', K2, { msgs: [{ f: 'aaaa1', t: 'x' }] })).toBeNull() // someone else's key
    expect(postToRoom('ROOM', 'aaaa1', K1, { msgs: [{ f: 'aaaa1', t: 'x' }] })).toBe(1)
    expect(b.got).toEqual([JSON.stringify({ f: 'aaaa1', t: 'x' })])
    expect(a.got).toEqual([])
    leaveRoom('ROOM', a.c); leaveRoom('ROOM', b.c)
  })
  it('refuses a stream under someone else’s id, but takes the owner back', () => {
    const a = client('cccc1', K1), thief = client('cccc1', K2, '3.3.3.3'), again = client('cccc1', K1)
    expect(joinRoom('ROMB', a.c)).toBe('ok')
    expect(joinRoom('ROMB', thief.c)).toBe('taken')
    expect(joinRoom('ROMB', again.c)).toBe('ok')
    leaveRoom('ROMB', a.c) // (the old stream closing later doesn't drop the new one)
    expect(postToRoom('ROMB', 'cccc1', K1, { msgs: [{ f: 'cccc1' }] })).toBe(1) // still theirs
    leaveRoom('ROMB', again.c)
  })
  it('caps people per room and streams per address', () => {
    const ins = Array.from({ length: RELAY_LIMITS.perRoom }, (_, i) => client(`dd${i}xx`, K1, `9.9.9.${i}`))
    for (const x of ins) expect(joinRoom('ROMC', x.c)).toBe('ok')
    expect(joinRoom('ROMC', client('eeee1', K1, '8.8.8.8').c)).toBe('full')
    for (const x of ins) leaveRoom('ROMC', x.c)
    const mine = Array.from({ length: RELAY_LIMITS.perIp }, (_, i) => client(`ff${i}xx`, K1, '7.7.7.7'))
    mine.forEach((x, i) => expect(joinRoom(`IP${String.fromCharCode(65 + i)}A`, x.c)).toBe('ok'))
    expect(joinRoom('IPZZ', client('gggg1', K1, '7.7.7.7').c)).toBe('full')
    mine.forEach((x, i) => leaveRoom(`IP${String.fromCharCode(65 + i)}A`, x.c))
    expect(joinRoom('IPZZ', client('gggg1', K1, '7.7.7.7').c)).toBe('ok')
  })
})
