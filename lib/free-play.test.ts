import { describe, expect, it } from 'vitest'
import { FREE_PLAY_NOTE, isFreePlayPayment } from './free-play'

describe('free play', () => {
  it('only a $0 settled payment noted Free play counts', () => {
    expect(isFreePlayPayment({ status: 'manual', amount_cents: 0, notes: FREE_PLAY_NOTE })).toBe(true)
    expect(isFreePlayPayment({ status: 'manual', amount_cents: 0, notes: null })).toBe(false)
    expect(isFreePlayPayment({ status: 'pending', amount_cents: 0, notes: FREE_PLAY_NOTE })).toBe(false)
    expect(isFreePlayPayment({ status: 'paid', amount_cents: 500, notes: FREE_PLAY_NOTE })).toBe(false)
    expect(isFreePlayPayment(null)).toBe(false)
  })
})
