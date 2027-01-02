import { TriangleAlert } from 'lucide-react'
import { InlineIcon } from '@/components/ui/inline-icon'
import Link from 'next/link'

/**
 * "Payment outstanding" for a player who chose cash / e-transfer / cheque:
 * the amount owed and the organizer's instructions. Shown on the event page
 * (registered banner) and the registration success page, so the instructions
 * are never seen only once.
 */
export function PendingPaymentNotice({
  payment,
  instructions,
  className = 'mt-3',
  payHref = null,
}: {
  payment: { payment_method: string; amount_cents: number; currency: string }
  instructions: string | null
  className?: string
  /** Where to choose how to pay, while no method has been picked yet. */
  payHref?: string | null
}) {
  const methodLabel =
    payment.payment_method === 'etransfer' ? 'e-transfer'
    : payment.payment_method === 'cheque' ? 'cheque'
    : payment.payment_method === 'other' ? null
    : 'cash'
  const amountFormatted =
    payment.amount_cents > 0
      ? `$${(payment.amount_cents / 100).toFixed(payment.amount_cents % 100 === 0 ? 0 : 2)} ${payment.currency.toUpperCase()}`
      : null

  return (
    <div className={`${className} rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-left text-sm text-amber-800`}>
      <p className="font-semibold">
        <InlineIcon icon={TriangleAlert} />Payment outstanding{amountFormatted ? ` — ${amountFormatted}` : ''}
      </p>
      {payHref ? (
        <>
          <p className="mt-0.5 text-amber-700">You&apos;re playing as a free agent, so you pay your own fee.</p>
          <Link href={payHref} className="press mt-2.5 inline-flex min-h-10 items-center rounded-md px-4 font-semibold bg-brand-primary text-on-brand">Pay now</Link>
        </>
      ) : (<>
      <p className="mt-0.5 text-amber-700">
        {methodLabel ? <>You chose to pay by {methodLabel}. </> : <>Payment is arranged with the organiser. </>}Your spot is reserved, but your registration won&apos;t be fully confirmed until your payment is received by the organiser.
      </p>
      {instructions && (
        <p className="mt-1.5 text-amber-700 whitespace-pre-wrap">{instructions}</p>
      )}
      </>)}
    </div>
  )
}
