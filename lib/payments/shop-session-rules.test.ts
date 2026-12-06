import { describe, expect, it } from 'vitest'
import { decideShopSession, sessionListsOrder } from './shop-session-rules'

describe('decideShopSession', () => {
  it('paid wins, whatever else', () => {
    expect(decideShopSession({ status: 'complete', payment_status: 'paid' }, true)).toBe('paid')
    expect(decideShopSession({ status: 'complete', payment_status: 'no_payment_required' }, false)).toBe('paid')
  })
  it('an expired, unpaid session releases the orders', () => {
    expect(decideShopSession({ status: 'expired', payment_status: 'unpaid' }, false)).toBe('release')
  })
  it('an open session is closed only when the buyer backed out', () => {
    expect(decideShopSession({ status: 'open', payment_status: 'unpaid' }, true)).toBe('expire')
    expect(decideShopSession({ status: 'open', payment_status: 'unpaid' }, false)).toBe('wait')
  })
  it('complete but still settling is never released', () => {
    expect(decideShopSession({ status: 'complete', payment_status: 'unpaid' }, true)).toBe('wait')
  })
})

describe('sessionListsOrder', () => {
  it('matches a shop session listing the order', () => {
    expect(sessionListsOrder({ paymentType: 'shop', merchOrderIds: 'a,b,c' }, 'b')).toBe(true)
  })
  it('no partial ids, no other payment types', () => {
    expect(sessionListsOrder({ paymentType: 'shop', merchOrderIds: 'abc' }, 'b')).toBe(false)
    expect(sessionListsOrder({ paymentType: 'registration', merchOrderIds: 'b' }, 'b')).toBe(false)
    expect(sessionListsOrder(null, 'b')).toBe(false)
  })
})
