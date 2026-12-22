'use client'

import { useState } from 'react'
import { Download } from 'lucide-react'
import { toast } from 'sonner'
import { setJerseyOrderStatus } from '@/actions/jerseys'
import { confirmAction } from '@/components/ui/confirm-dialog'
import { safeAction } from '@/lib/action-errors'
import { JERSEY_STATUS_LABEL, nextStatuses, type JerseyStatus } from '@/lib/jersey'

const ORDER: JerseyStatus[] = ['collecting', 'submitted', 'ordered', 'ready', 'delivered']

/** Move an order along, back a step, reopen or cancel it; and the supplier's package. */
export function JerseyAdminActions({ orderId, status, shirts }: { orderId: string; status: JerseyStatus; shirts: number }) {
  const [busy, setBusy] = useState(false)

  async function move(to: JerseyStatus) {
    if (to === 'collecting' && !(await confirmAction({ title: 'Reopen this order?', message: 'The captain gets an alert, can change it, and has to submit it again.', confirmLabel: 'Reopen' }))) return
    if (to === 'cancelled' && !(await confirmAction({ title: 'Cancel this order?', message: 'This can’t be undone. The team would have to start a new one.', confirmLabel: 'Cancel the order', cancelLabel: 'Keep it', destructive: true }))) return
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
      {status !== 'collecting' && status !== 'cancelled' && shirts > 0 && (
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
