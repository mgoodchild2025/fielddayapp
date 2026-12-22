import { PAY_STATE_LABEL, type JerseyPayState } from '@/lib/jersey-pay'
import { JERSEY_STATUS_LABEL, type JerseyStatus } from '@/lib/jersey'

const TONE: Record<JerseyStatus, string> = {
  collecting: 'bg-yellow-100 text-yellow-800',
  open: 'bg-green-100 text-green-700',
  checkout: 'bg-yellow-100 text-yellow-800',
  submitted: 'bg-blue-100 text-blue-700',
  ordered: 'bg-purple-100 text-purple-700',
  ready: 'bg-green-100 text-green-700',
  delivered: 'bg-gray-100 text-gray-600',
  cancelled: 'bg-red-100 text-red-700',
}

export function JerseyStatusPill({ status }: { status: JerseyStatus }) {
  return <span className={`inline-block whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium ${TONE[status]}`}>{JERSEY_STATUS_LABEL[status]}</span>
}

const PAY_TONE: Record<JerseyPayState, string> = {
  unpaid: 'bg-amber-100 text-amber-800', paid: 'bg-green-100 text-green-700',
  part_refunded: 'bg-purple-100 text-purple-700', refunded: 'bg-purple-100 text-purple-700',
}
export function JerseyPayPill({ state }: { state: JerseyPayState }) {
  return <span className={`inline-block whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium ${PAY_TONE[state]}`}>{PAY_STATE_LABEL[state]}</span>
}

/** Problems stop the order; warnings are worth a look. */
export function JerseyChecks({ problems, warnings, className = '' }: { problems: string[]; warnings: string[]; className?: string }) {
  if (problems.length + warnings.length === 0) return null
  return (
    <ul className={`space-y-1.5 text-sm ${className}`}>
      {problems.map((p) => <li key={p} className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-red-800"><span className="font-semibold">Needed: </span>{p}</li>)}
      {warnings.map((w) => <li key={w} className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-amber-900"><span className="font-semibold">Check: </span>{w}</li>)}
    </ul>
  )
}
