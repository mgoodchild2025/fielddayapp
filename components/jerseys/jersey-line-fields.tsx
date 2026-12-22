'use client'

import { cleanNumber, cleanPrintName, MAX_PRINT_NAME, type JerseyProduct } from '@/lib/jersey'
import { formatDollars } from '@/lib/money'

export interface LineDraft { printName: string; number: string; size: string; label: string }

/** What the shirt will show, from what's typed so far. */
export const draftPrint = (d: LineDraft) => ({ name: cleanPrintName(d.printName), number: cleanNumber(d.number) })

const field = 'w-full min-h-11 border rounded-md px-3 py-2 text-base focus:outline-none focus:ring-2 focus:ring-[var(--brand-primary)]/30'

/** Name on the back, number and size: the same fields for a player and for the captain. */
export function JerseyLineFields({ id, product, draft, onChange, editLabel }: {
  id: string
  product: JerseyProduct
  draft: LineDraft
  onChange: (patch: Partial<LineDraft>) => void
  /** A spare: the captain names the shirt. */
  editLabel: boolean
}) {
  return (
    <div className="space-y-4">
      {editLabel && (
        <div>
          <label htmlFor={`${id}-label`} className="mb-1 block text-sm font-medium text-gray-700">Who it’s for</label>
          <input id={`${id}-label`} value={draft.label} onChange={(e) => onChange({ label: e.target.value })} maxLength={80} className={field} />
        </div>
      )}
      <div className="grid grid-cols-[1fr_6rem] gap-3">
        {product.hasBackName && (
          <div>
            <label htmlFor={`${id}-name`} className="mb-1 block text-sm font-medium text-gray-700">Name on the back</label>
            <input id={`${id}-name`} value={draft.printName} onChange={(e) => onChange({ printName: e.target.value })} maxLength={MAX_PRINT_NAME} autoComplete="off" autoCapitalize="characters" className={`${field} uppercase`} />
          </div>
        )}
        {(product.hasBackNumber || product.hasFrontNumber) && (
          <div>
            <label htmlFor={`${id}-number`} className="mb-1 block text-sm font-medium text-gray-700">Number</label>
            <input id={`${id}-number`} value={draft.number} onChange={(e) => onChange({ number: e.target.value.replace(/\D/g, '').slice(0, 2) })} inputMode="numeric" autoComplete="off" className={field} />
          </div>
        )}
      </div>
      <fieldset>
        <legend className="mb-1 text-sm font-medium text-gray-700">Size</legend>
        <div className="flex flex-wrap gap-2">
          {product.sizes.map((s) => (
            <button key={s.label} type="button" aria-pressed={draft.size === s.label} onClick={() => onChange({ size: s.label })}
              className={`press min-h-11 min-w-12 rounded-md border px-3 text-sm font-medium ${draft.size === s.label ? 'border-brand-primary bg-brand-primary text-on-brand' : 'bg-white text-gray-700 hover:bg-gray-50'}`}>
              {s.label}{s.extraCents > 0 && <span className="ml-1 text-xs font-normal">+{formatDollars(s.extraCents)}</span>}
            </button>
          ))}
        </div>
        {product.sizeChartUrl && <a href={product.sizeChartUrl} target="_blank" rel="noopener noreferrer" className="mt-2 inline-flex min-h-10 items-center text-sm text-brand-ink hover:underline">Size chart</a>}
      </fieldset>
    </div>
  )
}
