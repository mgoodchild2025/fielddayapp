'use client'

import { useState } from 'react'
import { leaveJerseyCheckout, payJerseyOrder } from '@/actions/jerseys'
import { useBfcacheReset } from '@/components/ui/use-bfcache-reset'
import { safeAction } from '@/lib/action-errors'
import type { JerseyDue } from '@/lib/jersey-pay'
import { formatDollars } from '@/lib/money'

/** Shirts, tax, total, and what that comes to each: the captain collects it from the team. */
export function JerseyTotal({ due, shirts }: { due: JerseyDue; shirts: number }) {
  const row = 'flex justify-between gap-4'
  return (
    <dl className="mt-1 space-y-1 text-sm">
      <div className={row}><dt className="text-gray-500">{shirts} {shirts === 1 ? 'shirt' : 'shirts'}</dt><dd>{formatDollars(due.subtotalCents)}</dd></div>
      {due.taxLines.map((t) => (
        <div key={t.displayName} className={row}><dt className="text-gray-500">{due.inclusive ? `Includes ${t.displayName}` : t.displayName} {t.percentage}%</dt><dd className={due.inclusive ? 'text-gray-500' : ''}>{formatDollars(t.taxCents)}</dd></div>
      ))}
      <div className={`${row} border-t pt-1 text-base font-semibold`}><dt>Total</dt><dd>{formatDollars(due.totalCents)}</dd></div>
      {shirts > 1 && due.totalCents > 0 && <div className={`${row} text-xs text-gray-500`}><dt>If you split it evenly</dt><dd>about {formatDollars(Math.ceil(due.totalCents / shirts))} each</dd></div>}
    </dl>
  )
}

/** The captain's payment, once the order is locked: finish it, change the order, or see that it's paid. */
export function JerseyPayment({ orderId, waiting, owedCents, paidText, canCard, instructions }: {
  orderId: string
  /** Locked for a card payment that hasn't finished. */
  waiting: boolean
  owedCents: number
  /** "Paid $226 on Dec 22" once it is. */
  paidText: string | null
  canCard: boolean
  instructions: string | null
}) {
  const [busy, setBusy] = useState<'pay' | 'leave' | null>(null)
  const [error, setError] = useState<string | null>(null)
  useBfcacheReset(() => setBusy(null))
  if (paidText) return <p className="rounded-xl border border-green-200 bg-green-50 px-4 py-3 text-sm font-medium text-green-800">✓ {paidText}</p>

  async function pay() {
    setError(null)
    setBusy('pay')
    const r = await safeAction(payJerseyOrder(orderId))
    if (r.url) { window.location.assign(r.url); return } // stays busy until Stripe opens
    setBusy(null)
    if (r.error) setError(r.error)
  }
  async function leave() {
    setError(null)
    setBusy('leave')
    const r = await safeAction(leaveJerseyCheckout(orderId))
    setBusy(null)
    if (r.error) setError(r.error)
  }
  return (
    <section className="rounded-xl border border-amber-200 bg-amber-50 p-4 sm:p-5" aria-labelledby="jersey-pay">
      <h2 id="jersey-pay" className="font-semibold text-amber-950">{waiting ? 'Finish paying to send the order' : `${formatDollars(owedCents)} to pay`}</h2>
      {waiting
        ? <p className="mt-1 text-sm text-amber-900">The order goes to your organizer once the {formatDollars(owedCents)} card payment is done.</p>
        : instructions
          ? <p className="mt-1 whitespace-pre-wrap break-words text-sm text-amber-900">{instructions}</p>
          : !canCard && <p className="mt-1 text-sm text-amber-900">Your organizer will tell you how to pay.</p>}
      <div className="mt-3 flex flex-wrap gap-2">
        {(waiting || canCard) && (
          <button type="button" onClick={pay} disabled={!!busy} className="press min-h-11 rounded-md bg-brand-primary px-4 text-sm font-semibold text-on-brand disabled:opacity-60">
            {busy === 'pay' ? 'Opening the payment page…' : `Pay ${formatDollars(owedCents)} by card`}
          </button>
        )}
        {waiting && (
          <button type="button" onClick={leave} disabled={!!busy} className="press min-h-11 rounded-md border bg-white px-4 text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-60">
            {busy === 'leave' ? 'Opening the order…' : 'Change the order'}
          </button>
        )}
      </div>
      {error && <p role="alert" className="mt-2 text-sm text-red-700">{error}</p>}
    </section>
  )
}
