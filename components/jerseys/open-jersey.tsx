'use client'

import { useState } from 'react'
import { changeOpenJerseyDesign } from '@/actions/jerseys'
import { safeAction } from '@/lib/action-errors'
import type { TeamSingle } from '@/lib/jersey-store'

/** Captain's view of who has ordered their own shirt. Never says who has paid. */
export function TeamSingles({ orderId, singles, canChangeDesign, open }: { orderId: string; singles: TeamSingle[]; canChangeDesign: boolean; open: boolean }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  async function change() {
    setError(null)
    setBusy(true)
    const r = await safeAction(changeOpenJerseyDesign(orderId))
    setBusy(false)
    if (r.error) setError(r.error)
  }
  return (
    <section className="rounded-xl border bg-white p-4 sm:p-5" aria-labelledby="team-singles">
      <h2 id="team-singles" className="font-semibold">Ordered on their own <span className="ml-1 text-sm font-normal text-gray-500">{singles.length}</span></h2>
      {open && <p className="mt-1 text-sm text-gray-500">Everyone orders and pays for their own shirt on this page.</p>}
      {singles.length > 0 ? (
        <ul className="mt-2 divide-y text-sm">
          {singles.map((s) => (
            <li key={s.id} className="flex justify-between gap-3 py-1.5">
              <span className="min-w-0 truncate">{s.name}</span>
              <span className="shrink-0 text-gray-600">{[s.printName, s.number, s.size].filter(Boolean).join(' · ')}</span>
            </li>
          ))}
        </ul>
      ) : <p className="mt-2 text-sm text-gray-500">Nobody yet.</p>}
      {canChangeDesign && (
        <button type="button" onClick={change} disabled={busy} className="press mt-3 min-h-10 rounded-md border bg-white px-3 text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-60">{busy ? 'Opening…' : 'Change the design'}</button>
      )}
      {error && <p role="alert" className="mt-2 text-sm text-red-600">{error}</p>}
    </section>
  )
}
