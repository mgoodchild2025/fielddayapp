'use client'

import { useState } from 'react'
import { toast } from 'sonner'
import { saveJerseyLine } from '@/actions/jerseys'
import { draftPrint, JerseyLineFields, type LineDraft } from '@/components/jerseys/jersey-line-fields'
import { JerseyPreview, type JerseyLook } from '@/components/jerseys/jersey-preview'
import { safeAction } from '@/lib/action-errors'
import type { JerseyLine, JerseyProduct } from '@/lib/jersey'

/** A player's own shirt: check it, see it, confirm it. */
export function MyJersey({ orderId, line, product, look, open }: {
  orderId: string; line: JerseyLine; product: JerseyProduct; look: JerseyLook
  /** Still collecting; after that it's only shown. */
  open: boolean
}) {
  const saved: LineDraft = { printName: line.printName ?? '', number: line.number ?? '', size: line.size ?? '', label: line.label }
  const [draft, setDraft] = useState(saved)
  // The captain may change this shirt while it's on screen: show theirs.
  const savedKey = [saved.printName, saved.number, saved.size].join('|')
  const [shownKey, setShownKey] = useState(savedKey)
  if (shownKey !== savedKey) { setShownKey(savedKey); setDraft(saved) }
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const shown = open ? draftPrint(draft) : { name: line.printName, number: line.number }
  const changed = (['printName', 'number', 'size'] as const).some((k) => draft[k] !== saved[k])

  async function save(e: React.FormEvent) {
    e.preventDefault()
    setError(null)
    if (!draft.size) return setError('Pick your size.')
    setSaving(true)
    const r = await safeAction(saveJerseyLine(orderId, line.id, { printName: draft.printName, number: draft.number, size: draft.size }))
    setSaving(false)
    if (r.error) return setError(r.error)
    setDraft((d) => ({ ...d, printName: draftPrint(d).name ?? '' }))
    toast.success('Your shirt is confirmed')
  }

  return (
    <section className="rounded-xl border bg-white p-4 sm:p-5" aria-labelledby="my-jersey">
      <div className="flex items-center justify-between gap-3">
        <h2 id="my-jersey" className="font-semibold">Your shirt</h2>
        {line.confirmed && <span className="text-sm font-medium text-green-700">✓ Confirmed</span>}
      </div>
      <div className="mt-3 grid gap-4 sm:grid-cols-2 sm:items-center">
        <JerseyPreview look={look} name={shown.name} number={shown.number} />
        {open ? (
          <form onSubmit={save} className="space-y-4">
            <JerseyLineFields id="mine" product={product} draft={draft} editLabel={false} onChange={(patch) => setDraft((d) => ({ ...d, ...patch }))} />
            {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
            <button type="submit" disabled={saving || (line.confirmed && !changed)} className="press min-h-11 w-full rounded-md bg-brand-primary px-4 text-sm font-semibold text-on-brand disabled:opacity-60">
              {saving ? 'Saving…' : line.confirmed ? 'Save changes' : 'This is right'}
            </button>
          </form>
        ) : (
          <p className="text-sm text-gray-600">Size {line.size ?? 'not set'}. The order has been submitted, so ask your captain about any change.</p>
        )}
      </div>
    </section>
  )
}
