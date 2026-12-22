import { describe, expect, it } from 'vitest'
import { chargeLines, jerseyDue, jerseyMoney, payOptions, payState } from './jersey-pay'
import type { OrgTaxRate } from './tax'

const product = { name: 'Tee', priceCents: 3333, sizes: [{ label: 'M', extraCents: 0 }, { label: 'L', extraCents: 0 }, { label: 'XXL', extraCents: 300 }] }
const lines = [{ size: 'M' }, { size: 'L' }, { size: 'XXL' }]
const rate = (o: Partial<OrgTaxRate> = {}): OrgTaxRate => ({ id: 'r', displayName: 'HST', percentage: 13, inclusive: false, appliesTo: 'all', stripeTaxRateId: null, ...o })
const sum = (l: { unitCents: number; quantity: number }[]) => l.reduce((s, x) => s + x.unitCents * x.quantity, 0)

describe('jerseyDue', () => {
  it('adds tax on top, and Stripe charges exactly that', () => {
    for (const rates of [[], [rate()], [rate({ displayName: 'GST', percentage: 5 }), rate({ id: 'q', displayName: 'QST', percentage: 9.975 })]]) {
      const due = jerseyDue(product, lines, rates)
      expect(due.totalCents).toBe(due.subtotalCents + due.taxCents)
      expect(sum(chargeLines(product, lines, due))).toBe(due.totalCents)
    }
    expect(jerseyDue(product, lines, [rate()])).toMatchObject({ subtotalCents: 10299, taxCents: 1339, totalCents: 11638 })
  })
  it('leaves the price alone when tax is included', () => {
    const due = jerseyDue(product, lines, [rate({ inclusive: true })])
    expect(due.totalCents).toBe(10299)
    expect(due.taxCents).toBeGreaterThan(0)
    expect(sum(chargeLines(product, lines, due))).toBe(10299)
  })
  it('ignores tax that is only for registrations', () => {
    expect(jerseyDue(product, lines, [rate({ appliesTo: 'registrations' })]).taxCents).toBe(0)
  })
  it('groups shirts by price', () => {
    expect(chargeLines(product, lines, jerseyDue(product, lines, []))).toEqual([
      { name: 'Tee (M, L)', unitCents: 3333, quantity: 2 }, { name: 'Tee (XXL)', unitCents: 3633, quantity: 1 },
    ])
  })
})

describe('payOptions', () => {
  const base = { hasStripe: true, shopMode: 'online', productInstructions: null, shopInstructions: 'Shop how', registrationInstructions: 'Reg how' }
  it('is card only until the jersey says how else to pay', () => {
    expect(payOptions(base)).toEqual({ card: true, later: false, instructions: null })
    expect(payOptions({ ...base, productInstructions: ' e-transfer us ' })).toEqual({ card: true, later: true, instructions: 'e-transfer us' })
  })
  it('never leaves a club without cards at a dead end', () => {
    expect(payOptions({ ...base, hasStripe: false })).toEqual({ card: false, later: true, instructions: 'Shop how' })
    expect(payOptions({ ...base, shopMode: 'manual', shopInstructions: null })).toEqual({ card: false, later: true, instructions: 'Reg how' })
  })
})

describe('money', () => {
  it('knows paid from refunded', () => {
    expect(payState({ paidAt: null, paidCents: null, refundedCents: 0 })).toBe('unpaid')
    expect(payState({ paidAt: 'x', paidCents: 0, refundedCents: 0 })).toBe('paid')
    expect(payState({ paidAt: 'x', paidCents: 100, refundedCents: 40 })).toBe('part_refunded')
    expect(payState({ paidAt: 'x', paidCents: 100, refundedCents: 100 })).toBe('refunded')
  })
  it('counts a payment and its refund each on its own day', () => {
    const rows = [
      { paid_cents: 11300, due_tax_cents: 1300, paid_at: '2026-12-30T12:00:00Z', refunded_cents: 5000, refunded_at: '2027-01-04T12:00:00Z' },
      { paid_cents: null, due_tax_cents: 900, paid_at: null, refunded_cents: 0, refunded_at: null },
    ]
    expect(jerseyMoney(rows, (d) => d < '2027')).toMatchObject({ revenueCents: 11300, taxCents: 1300, refundedCents: 0 })
    expect(jerseyMoney(rows, (d) => d >= '2027')).toMatchObject({ revenueCents: 0, taxCents: 0, refundedCents: 5000 })
  })
})
