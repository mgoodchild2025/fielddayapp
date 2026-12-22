'use client'

import { useState } from 'react'
import { Download } from 'lucide-react'
import { toast } from 'sonner'
import { setJerseyOrderStatus } from '@/actions/jerseys'
import { confirmAction } from '@/components/ui/confirm-dialog'
import { formatDollars } from '@/lib/money'
import { safeAction } from '@/lib/action-errors'
import { JERSEY_STATUS_LABEL, nextStatuses, type JerseyStatus } from '@/lib/jersey'

const ORDER: JerseyStatus[] = ['collecting', 'open', 'checkout', 'submitted', 'ordered', 'ready', 'delivered']

/** Move an order along, back a step, reopen or cancel it; and the supplier's package. */
export function JerseyAdminActions({ orderId, status, shirts, single, unpaid, keptCents }: {
  orderId: string; status: JerseyStatus; shirts: number; unpaid: boolean
  /** A player's own shirt. */
  single: boolean
  /** Paid and not refunded. */
  keptCents: number
}) {
  const [busy, setBusy] = useState(false)
  const who = single ? 'player' : 'captain'

  async function move(to: JerseyStatus) {
    if (to === 'collecting' && !(await confirmAction({ title: 'Reopen this order?', message: status === 'open' ? 'Players can’t order until the captain opens it to them again. Shirts already ordered keep the design they were ordered in.' : `The ${who} gets an alert, can change it, and has to submit it again.${keptCents > 0 ? ' It’s paid, so the total has to stay the same.' : ''}`, confirmLabel: 'Reopen' }))) return
    if (to === 'cancelled' && !(await confirmAction({ title: 'Cancel this order?', message: `${keptCents > 0 ? `They’ve paid ${formatDollars(keptCents)}. Cancelling doesn’t refund it: record any refund first. ` : ''}This can’t be undone. ${status === 'open' ? 'Players can’t order any more. Shirts already ordered stay.' : single ? 'They’d have to order again.' : 'The team would have to start a new one.'}`, confirmLabel: 'Cancel the order', cancelLabel: 'Keep it', destructive: true }))) return
    if (to === 'ordered' && status === 'submitted' && unpaid && !(await confirmAction({ title: 'Send it before it’s paid?', message: `The ${who} hasn’t paid for this order yet.`, confirmLabel: 'Mark it sent' }))) return
    setBusy(true)
    const r = await safeAction(setJerseyOrderStatus(orderId, to))
    setBusy(false)
    if (r.error) toast.error(r.error)
    else toast.success(to === 'collecting' ? 'Order reopened' : `Marked: ${JERSEY_STATUS_LABEL[to].toLowerCase()}`)
  }

  const label = (to: JerseyStatus) => {
    if (to === 'collecting') return 'Reopen for changes'
    if (to === 'cancelled') return 'Cancel order'
    return `${ORDER.indexOf(to) < ORDER.indexOf(status) ? 'Back to' : 'Mark'} ${JERSEY_STATUS_LABEL[to].toLowerCase()}`
  }
  return (
    <div className="flex flex-wrap gap-2">
      {!['collecting', 'checkout', 'cancelled'].includes(status) && shirts > 0 && (
        <a href={`/api/jerseys/${orderId}/package`} download className="press inline-flex min-h-10 items-center gap-2 rounded-md bg-brand-primary px-4 text-sm font-semibold text-on-brand">
          <Download className="h-4 w-4" aria-hidden="true" /> Supplier package
        </a>
      )}
      {nextStatuses(status).map((to) => (
        <button key={to} type="button" disabled={busy} onClick={() => move(to)}
          className={`press min-h-10 rounded-md border bg-white px-4 text-sm font-medium hover:bg-gray-50 disabled:opacity-60 ${to === 'cancelled' ? 'text-red-600' : 'text-gray-700'}`}>
          {label(to)}
        </button>
      ))}
    </div>
  )
}
