'use client'

import { useState } from 'react'
import { X } from 'lucide-react'
import { toast } from 'sonner'
import { markJerseyPaid, recordJerseyRefund, unmarkJerseyPaid, type JerseyOfflineMethod } from '@/actions/jerseys'
import { JerseyPayPill } from '@/components/jerseys/jersey-status'
import { confirmAction } from '@/components/ui/confirm-dialog'
import { Overlay } from '@/components/ui/overlay'
import { safeAction } from '@/lib/action-errors'
import type { JerseyPayState } from '@/lib/jersey-pay'
import { formatDollars } from '@/lib/money'

const METHODS: { key: JerseyOfflineMethod; label: string }[] = [
  { key: 'etransfer', label: 'E-transfer' }, { key: 'cash', label: 'Cash' }, { key: 'cheque', label: 'Cheque' }, { key: 'other', label: 'Other' },
]
const quiet = 'press min-h-10 rounded-md border bg-white px-3 text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-60'

export function JerseyAdminPayment({ orderId, state, owedCents, paidCents, refundedCents, method, paidOn, canMark }: {
  orderId: string
  state: JerseyPayState
  owedCents: number
  paidCents: number
  refundedCents: number
  method: string | null
  paidOn: string | null
  /** The order is in, so a payment can be recorded. */
  canMark: boolean
}) {
  const [sheet, setSheet] = useState<'paid' | 'refund' | null>(null)
  const [amount, setAmount] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function run(action: Promise<{ error: string | null }>, done: string) {
    setError(null)
    setBusy(true)
    const r = await safeAction(action)
    setBusy(false)
    if (r.error) { setError(r.error); return }
    setSheet(null)
    toast.success(done)
  }
  async function undo() {
    if (await confirmAction({ title: 'Mark this order as not paid?', message: 'Use this if the payment was recorded by mistake.', confirmLabel: 'Not paid', destructive: true })) {
      await run(unmarkJerseyPaid(orderId), 'Marked as not paid')
    }
  }
  function refund(e: React.FormEvent) {
    e.preventDefault()
    const t = amount.trim()
    if (!/^\d+(\.\d{1,2})?$/.test(t)) return setError('Enter an amount, like 50 or 50.25.')
    const cents = Math.round(parseFloat(t) * 100)
    void run(recordJerseyRefund(orderId, cents), cents > 0 ? 'Refund recorded' : 'Refund cleared')
  }
  const open = (s: 'paid' | 'refund') => {
    setError(null)
    setAmount(((refundedCents || paidCents) / 100).toFixed(2))
    setSheet(s)
  }
  const how = method === 'card' ? 'by card' : method === 'etransfer' ? 'by e-transfer' : method && method !== 'other' ? `by ${method}` : ''

  return (
    <section className="rounded-lg border bg-white p-4 text-sm" aria-labelledby="jersey-money">
      <div className="flex items-center justify-between gap-3">
        <h2 id="jersey-money" className="font-medium">Payment</h2>
        <JerseyPayPill state={state} />
      </div>
      <p className="mt-1 text-gray-600">
        {state === 'unpaid' ? `${formatDollars(owedCents)} to pay` : [`${formatDollars(paidCents)} paid`, how, paidOn].filter(Boolean).join(' ')}
        {refundedCents > 0 && ` · ${formatDollars(refundedCents)} refunded`}
      </p>
      <div className="mt-3 flex flex-wrap gap-2">
        {state === 'unpaid' && canMark && <button type="button" onClick={() => open('paid')} className="press min-h-10 rounded-md bg-brand-primary px-3 text-sm font-semibold text-on-brand">Mark as paid</button>}
        {state !== 'unpaid' && paidCents > 0 && <button type="button" onClick={() => open('refund')} className={quiet}>{refundedCents > 0 ? 'Change refund' : 'Record a refund'}</button>}
        {state === 'paid' && method !== 'card' && paidCents > 0 && canMark && <button type="button" onClick={undo} disabled={busy} className={quiet}>Not paid after all</button>}
      </div>
      {error && !sheet && <p role="alert" className="mt-2 text-red-600">{error}</p>}

      <Overlay open={sheet !== null} onClose={() => setSheet(null)} variant="sheet" labelledBy="jersey-money-title"
        panelClassName="w-full sm:max-w-sm bg-white rounded-t-2xl sm:rounded-2xl shadow-xl max-h-[92dvh] overflow-y-auto">
        <div className="flex items-center justify-between border-b px-5 py-3">
          <h2 id="jersey-money-title" className="font-semibold">{sheet === 'refund' ? 'Record a refund' : `How did they pay ${formatDollars(owedCents)}?`}</h2>
          <button type="button" onClick={() => setSheet(null)} aria-label="Close" className="press -mr-2 inline-flex min-h-10 min-w-10 items-center justify-center rounded-full text-gray-500 hover:text-gray-700"><X className="h-5 w-5" /></button>
        </div>
        <div className="px-5 py-4">
          {sheet === 'refund' ? (
            <form onSubmit={refund} className="space-y-3">
              <p className="text-sm text-gray-600">{method === 'card' ? 'Refund the card in Stripe first. This only records it here.' : 'This only records it. Send the money back yourself.'}</p>
              <label htmlFor="jersey-refund" className="block text-sm font-medium text-gray-700">Total refunded ($)</label>
              <input id="jersey-refund" data-autofocus inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} className="min-h-11 w-full rounded-md border px-3 text-base focus:outline-none focus:ring-2 focus:ring-[var(--brand-primary)]/30" />
              <button type="submit" disabled={busy} className="press min-h-11 w-full rounded-md bg-brand-primary px-4 text-sm font-semibold text-on-brand disabled:opacity-60">{busy ? 'Saving…' : 'Save refund'}</button>
            </form>
          ) : (
            <div className="grid grid-cols-2 gap-2">
              {METHODS.map((m) => <button key={m.key} type="button" disabled={busy} onClick={() => run(markJerseyPaid(orderId, m.key), 'Marked as paid')} className={`${quiet} min-h-12`}>{m.label}</button>)}
            </div>
          )}
          {error && <p role="alert" className="mt-3 text-sm text-red-600">{error}</p>}
        </div>
      </Overlay>
    </section>
  )
}
