import { describe, it, expect } from 'vitest'
import { taxWithin, typedAmountTax, paidAtAfterEdit, type EditedPayment } from './payment-edit'
import type { OrgTaxRate } from './tax'

const hst = (inclusive: boolean): OrgTaxRate => ({ id: 'h', displayName: 'HST', percentage: 13, inclusive, appliesTo: 'all', stripeTaxRateId: null })
const row = (over: Partial<EditedPayment> = {}): EditedPayment => ({ amount_cents: 56500, status: 'pending', payment_method: 'etransfer', paid_at: null, ...over })

describe('taxWithin', () => {
  it('backs the tax out of the total, however prices are shown', () => {
    expect(taxWithin(56500, [hst(false)])).toBe(6500)
    expect(taxWithin(56500, [hst(true)])).toBe(6500)
  })
  it('is zero without tax rates or money', () => {
    expect(taxWithin(56500, [])).toBe(0)
    expect(taxWithin(0, [hst(false)])).toBe(0)
  })
})

describe('typedAmountTax', () => {
  it('follows a changed amount', () => {
    expect(typedAmountTax(45200, 'pending', row(), [hst(false)])).toBe(5200)
  })
  it('works it out for a first record', () => {
    expect(typedAmountTax(56500, 'paid', null, [hst(false)])).toBe(6500)
  })
  it('leaves an unchanged amount alone', () => {
    expect(typedAmountTax(56500, 'paid', row(), [hst(false)])).toBeUndefined()
    expect(typedAmountTax(56500, 'refunded', row({ status: 'paid', payment_method: 'stripe' }), [hst(false)])).toBeUndefined()
  })
  it('works it out when an abandoned card payment is recorded as received', () => {
    const card = row({ amount_cents: 50000, payment_method: 'stripe' })
    expect(typedAmountTax(50000, 'paid', card, [hst(false)])).toBe(5752)
    expect(typedAmountTax(50000, 'pending', card, [hst(false)])).toBeUndefined()
  })
})

describe('paidAtAfterEdit', () => {
  const now = '2026-12-27T12:00:00.000Z', then = '2026-11-02T12:00:00.000Z'
  it('keeps the date of a payment already received', () => {
    expect(paidAtAfterEdit('paid', row({ status: 'paid', paid_at: then }), now)).toBe(then)
    expect(paidAtAfterEdit('paid', row({ status: 'manual', paid_at: then }), now)).toBe(then)
  })
  it('stamps now when it is first received, and clears it otherwise', () => {
    expect(paidAtAfterEdit('paid', row(), now)).toBe(now)
    expect(paidAtAfterEdit('paid', null, now)).toBe(now)
    expect(paidAtAfterEdit('pending', row({ status: 'paid', paid_at: then }), now)).toBeNull()
  })
})
