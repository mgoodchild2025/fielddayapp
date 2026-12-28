'use client'

import { useState } from 'react'
import { startJerseyOrder } from '@/actions/jerseys'
import { JerseyPreview } from '@/components/jerseys/jersey-preview'
import { safeAction } from '@/lib/action-errors'
import { outlinesOffered, type JerseyProduct } from '@/lib/jersey'
import { formatDollars } from '@/lib/money'

/** Pick a jersey to start the team's order. */
export function JerseyStart({ teamId, products }: { teamId: string; products: (JerseyProduct & { deadlineText: string | null })[] }) {
  const [starting, setStarting] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  async function start(id: string) {
    setError(null)
    setStarting(id)
    const r = await safeAction(startJerseyOrder(teamId, id))
    if (r.error) { setError(r.error); setStarting(null) }
  }
  return (
    <div className="space-y-4">
      {error && <p role="alert" className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
      <div className="grid gap-4 sm:grid-cols-2">
        {products.map((p) => (
          <section key={p.id} className="flex flex-col rounded-xl border bg-white p-4">
            <JerseyPreview name="NAME" number="12" look={{
              shirtHex: p.colours[0]?.hex ?? '#e5e7eb', printHex: p.printColours[0]?.hex ?? '#111111', logoSpot: p.logoSpots[0] ?? null,
              logoUrl: null, logoUndrawn: true, frontNumber: p.hasFrontNumber, backName: p.hasBackName, backNumber: p.hasBackNumber, lettering: p.lettering[0], print: p.printSizes, outline: outlinesOffered(p)[0], outlineHex: p.printColours[1]?.hex ?? '#111111',
            }} />
            <h2 className="mt-3 font-semibold">{p.name}</h2>
            <p className="text-sm text-gray-600">
              {formatDollars(p.priceCents)} a shirt{p.minQuantity > 1 ? ` · at least ${p.minQuantity}` : ''}{p.deadlineText ? ` · order by ${p.deadlineText}` : ''}
            </p>
            {p.description && <p className="mt-1 whitespace-pre-wrap text-sm text-gray-600">{p.description}</p>}
            <div className="mt-auto pt-3">
              <button type="button" disabled={starting !== null} onClick={() => start(p.id)} className="press min-h-11 w-full rounded-md bg-brand-primary px-4 text-sm font-semibold text-on-brand disabled:opacity-60">
                {starting === p.id ? 'Starting…' : 'Design this one'}
              </button>
            </div>
          </section>
        ))}
      </div>
    </div>
  )
}
