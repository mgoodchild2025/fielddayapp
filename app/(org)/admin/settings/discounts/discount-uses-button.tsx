'use client'

import { useState } from 'react'
import Link from 'next/link'
import { Tag, X } from 'lucide-react'
import { getDiscountUses, type DiscountUseView } from '@/actions/discounts'
import { Overlay } from '@/components/ui/overlay'
import { EmptyState } from '@/components/ui/empty-state'
import { safeAction } from '@/lib/action-errors'

const STATUS_TONE: Record<string, string> = {
  Paid: 'bg-emerald-50 text-emerald-800',
  Free: 'bg-emerald-50 text-emerald-800',
  Owes: 'bg-amber-50 text-amber-800',
  Refunded: 'bg-gray-100 text-gray-700',
  Failed: 'bg-red-50 text-red-700',
  Cancelled: 'bg-gray-100 text-gray-700',
}

/**
 * The code's use count, tappable: opens "Used by" — every registration and
 * shop checkout that carries the code, newest first.
 */
export function DiscountUsesButton({ discountId, code, label }: { discountId: string; code: string; label: string }) {
  const [open, setOpen] = useState(false)
  const [uses, setUses] = useState<DiscountUseView[] | null>(null)
  const [error, setError] = useState<string | null>(null)

  async function show() {
    setOpen(true)
    setUses(null)
    setError(null)
    const res = await safeAction(getDiscountUses(discountId))
    if (res.error) setError(res.error)
    else setUses(res.uses ?? [])
  }

  return (
    <>
      <button
        type="button"
        onClick={show}
        className="press inline-flex items-center gap-1 min-h-10 -my-2 font-medium text-brand-ink underline decoration-dotted underline-offset-2"
        aria-label={`${label} uses — see who used ${code}`}
      >
        {label}
      </button>
      <Overlay
        open={open}
        onClose={() => setOpen(false)}
        variant="sheet"
        labelledBy={`uses-${discountId}`}
        panelClassName="w-full sm:max-w-md bg-white rounded-t-2xl sm:rounded-2xl shadow-xl p-5 max-h-[85dvh] overflow-y-auto"
      >
        <div className="flex items-start justify-between gap-3 mb-3">
          <div>
            <h2 id={`uses-${discountId}`} className="text-lg font-semibold text-gray-900">Used by</h2>
            <p className="text-sm text-gray-500 font-mono">{code}</p>
          </div>
          <button type="button" onClick={() => setOpen(false)} aria-label="Close"
            className="press -mr-2 -mt-1 inline-flex items-center justify-center min-h-10 min-w-10 rounded-full text-gray-500 hover:bg-gray-100">
            <X className="w-5 h-5" />
          </button>
        </div>
        {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
        {!error && uses === null && <p className="text-sm text-gray-500" role="status">Loading…</p>}
        {uses && uses.length === 0 && (
          <EmptyState icon={Tag} title="Nobody has used this code yet." />
        )}
        {uses && uses.length > 0 && (
          <>
            <ul className="divide-y">
              {uses.map((u) => (
                <li key={u.key} className="fd-fade-in flex items-start justify-between gap-3 py-2.5">
                  <span className="min-w-0">
                    <span className="block font-medium text-gray-900 truncate">{u.name}</span>
                    <span className="block text-xs text-gray-500 truncate">{u.where} · {u.when}</span>
                  </span>
                  <span className="shrink-0 text-right">
                    <span className="block text-sm font-semibold text-gray-900">−{u.saved}</span>
                    <span className={`inline-block mt-0.5 text-xs font-medium px-1.5 py-0.5 rounded ${STATUS_TONE[u.status] ?? 'bg-gray-100 text-gray-700'}`}>{u.status}</span>
                  </span>
                </li>
              ))}
            </ul>
            <p className="mt-3 text-xs text-gray-500">
              {uses.length} {uses.length === 1 ? 'use' : 'uses'} ·{' '}
              <Link href={`/admin/payments?code=${discountId}`} className="font-medium text-brand-ink underline">Open these payments</Link>
            </p>
          </>
        )}
      </Overlay>
    </>
  )
}
