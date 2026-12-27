import { computeTax, type OrgTaxRate } from '@/lib/tax'

/**
 * Rules for an admin editing a payment by hand (the payment editor), shared by
 * player payments and team fees. Pure, tested in payment-edit.test.ts.
 */

/** The payment row being edited, as it stands before the edit. */
export interface EditedPayment {
  amount_cents: number
  status: string
  payment_method: string | null
  paid_at: string | null
}

const OFFLINE = new Set(['etransfer', 'cash', 'cheque', 'other'])
const isPaidStatus = (s: string) => s === 'paid' || s === 'manual'

/**
 * The tax inside an amount someone typed. A typed amount is what changed
 * hands, so the tax is always backed out of it, even where prices are shown
 * before tax.
 */
export function taxWithin(totalCents: number, rates: OrgTaxRate[]): number {
  return computeTax(totalCents, rates.map((r) => ({ ...r, inclusive: true }))).taxCents
}

/**
 * The tax to store with a typed amount, or undefined to leave the row's tax
 * alone. An unchanged amount keeps its tax (it may predate today's rates),
 * except a card attempt that never went through: it stores the price before
 * tax, so its tax is worked out when the money is recorded.
 */
export function typedAmountTax(
  amountCents: number,
  newStatus: string,
  existing: EditedPayment | null,
  rates: OrgTaxRate[],
): number | undefined {
  if (existing && existing.amount_cents === amountCents) {
    const cardNeverPaid = (existing.status === 'pending' || existing.status === 'failed') && !OFFLINE.has(existing.payment_method ?? '')
    if (!cardNeverPaid || newStatus === 'pending') return undefined
  }
  return taxWithin(amountCents, rates)
}

/**
 * When the payment counts as received. Editing one that was already paid
 * keeps its date: stamping today moved the money into another month's report.
 */
export function paidAtAfterEdit(newStatus: string, existing: EditedPayment | null, nowIso: string): string | null {
  if (newStatus !== 'paid') return null
  return existing && isPaidStatus(existing.status) && existing.paid_at ? existing.paid_at : nowIso
}
