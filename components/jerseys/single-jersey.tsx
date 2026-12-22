'use client'

import { useState } from 'react'
import { toast } from 'sonner'
import { cancelJerseyOrder, orderMyJersey } from '@/actions/jerseys'
import { draftPrint, JerseyLineFields, type LineDraft } from '@/components/jerseys/jersey-line-fields'
import { JerseyTotal } from '@/components/jerseys/jersey-payment'
import type { JerseyLook } from '@/components/jerseys/jersey-preview'
import { JerseyView } from '@/components/jerseys/jersey-view'
import { useBfcacheReset } from '@/components/ui/use-bfcache-reset'
import { safeAction } from '@/lib/action-errors'
import type { JerseyProduct } from '@/lib/jersey'
import { jerseyDue } from '@/lib/jersey-pay'
import { formatDollars } from '@/lib/money'
import type { OrgTaxRate } from '@/lib/tax'

/** A player's own shirt in the team's design: name, number, size, pay. */
export function SingleJersey({ teamId, orderId, product, look, start, rates, payBy, paid, taken, folded }: {
  teamId: string
  /** One they've started; null = a new one. */
  orderId: string | null
  /** On its single-shirt price. */
  product: JerseyProduct
  look: JerseyLook
  start: LineDraft
  rates: OrgTaxRate[]
  payBy: { card: boolean; later: boolean }
  /** Already paid and reopened for a fix. */
  paid: boolean
  /** Numbers teammates have, and whose they are. */
  taken: Record<string, string>
  /** Starts as a button: they already have a shirt, or the team's order is in. */
  folded: boolean
}) {
  const [open, setOpen] = useState(!folded)
  const [draft, setDraft] = useState(start)
  const [busy, setBusy] = useState<'card' | 'later' | 'cancel' | null>(null)
  const [error, setError] = useState<string | null>(null)
  useBfcacheReset(() => setBusy(null))

  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)} className="press flex min-h-14 w-full items-center justify-between gap-3 rounded-xl border bg-white px-4 py-3 text-left hover:bg-gray-50">
        <span>
          <span className="block text-sm font-medium text-gray-900">Order my own shirt</span>
          <span className="block text-sm text-gray-500">{formatDollars(product.priceCents)}, in the team’s design. You pay for it yourself.</span>
        </span>
        <span aria-hidden="true" className="text-gray-400">→</span>
      </button>
    )
  }

  const print = draftPrint(draft)
  const due = jerseyDue(product, [{ size: draft.size || null }], rates)
  const settled = paid || due.totalCents === 0
  const clash = print.number ? taken[print.number] : undefined

  async function order(how: 'card' | 'later') {
    setError(null)
    if (!draft.size) return setError('Pick your size.')
    setBusy(how)
    const r = await safeAction(orderMyJersey(teamId, orderId, { printName: draft.printName, number: draft.number, size: draft.size }, how))
    if (r.url) { window.location.assign(r.url); return } // stays busy until Stripe opens
    setBusy(null)
    if (r.error) return setError(r.error)
    toast.success('Your shirt is ordered')
  }
  async function discard() {
    if (!orderId) return setOpen(false)
    setError(null)
    setBusy('cancel')
    const r = await safeAction(cancelJerseyOrder(orderId))
    setBusy(null)
    if (r.error) setError(r.error)
  }

  return (
    <section className="rounded-xl border bg-white p-4 sm:p-5" aria-labelledby="own-jersey">
      <h2 id="own-jersey" className="font-semibold">{paid ? 'Fix your shirt' : 'Order your shirt'}</h2>
      <p className="mt-1 text-sm text-gray-500">{paid ? 'It’s already paid, so it has to come to the same price.' : 'It’s in the team’s design. You pay for your own.'}</p>
      <div className="mt-3 grid gap-4 sm:grid-cols-2 sm:items-start">
        <JerseyView look={look} name={print.name} number={print.number} />
        <div className="space-y-4">
          <JerseyLineFields id="own" product={product} draft={draft} editLabel={false} onChange={(patch) => setDraft((d) => ({ ...d, ...patch }))} />
          {clash && <p className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">{clash} already has number {print.number}. You can still order it.</p>}
          <JerseyTotal due={due} shirts={1} />
          {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
          <div className="grid gap-2">
            {!settled && payBy.card && (
              <button type="button" onClick={() => order('card')} disabled={!!busy} className="press min-h-11 w-full rounded-md bg-brand-primary px-4 text-sm font-semibold text-on-brand disabled:opacity-60">
                {busy === 'card' ? 'Opening the payment page…' : `Pay ${formatDollars(due.totalCents)} by card`}
              </button>
            )}
            {(settled || payBy.later) && (
              <button type="button" onClick={() => order('later')} disabled={!!busy}
                className={`press min-h-11 w-full rounded-md px-4 text-sm font-semibold disabled:opacity-60 ${!settled && payBy.card ? 'border bg-white text-gray-700 hover:bg-gray-50' : 'bg-brand-primary text-on-brand'}`}>
                {busy === 'later' ? 'Ordering…' : settled ? 'Order my shirt' : 'Order and pay by e-transfer or cash'}
              </button>
            )}
            {!paid && (orderId || folded) && (
              <button type="button" onClick={discard} disabled={!!busy} className="press min-h-10 text-sm font-medium text-gray-600 hover:text-gray-900 disabled:opacity-60">Not now</button>
            )}
          </div>
        </div>
      </div>
    </section>
  )
}
