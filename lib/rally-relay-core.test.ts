import { describe, it, expect } from 'vitest'
import { cleanBatch, isClientId, isRoomCode, makeBudget } from './rally-relay-core'

describe('rally relay checks', () => {
  it('knows a room code and a client id', () => {
    expect(isRoomCode('ABCD')).toBe(true)
    expect(isRoomCode('MATCH')).toBe(true)
    expect(isRoomCode('abcd')).toBe(false)
    expect(isRoomCode('ABC')).toBe(false)
    expect(isClientId('k3j9x2ab')).toBe(true)
    expect(isClientId('../x')).toBe(false)
  })
  it('keeps only your own, plain, small messages', () => {
    const out = cleanBatch({ msgs: [{ t: 'in', f: 'me1234' }, { t: 'in', f: 'other1' }, 'x', [1], { t: 's', f: 'me1234', big: 'x'.repeat(13000) }] }, 'me1234')
    expect(out).toEqual([{ t: 'in', f: 'me1234' }])
    expect(cleanBatch(null, 'me1234')).toEqual([])
  })
  it('budgets messages per sender', () => {
    const ok = makeBudget(3, 1000)
    expect(ok('a', 2, 0)).toBe(true)
    expect(ok('a', 2, 10)).toBe(false)
    expect(ok('a', 1, 20)).toBe(true)
    expect(ok('a', 1, 1500)).toBe(true)
  })
})
