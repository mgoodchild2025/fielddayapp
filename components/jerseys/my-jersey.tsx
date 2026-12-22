'use client'

import { useState } from 'react'
import { toast } from 'sonner'
import { saveJerseyLine, setJerseyOptOut } from '@/actions/jerseys'
import { draftPrint, JerseyLineFields, type LineDraft } from '@/components/jerseys/jersey-line-fields'
import type { JerseyLook } from '@/components/jerseys/jersey-preview'
import { JerseyView } from '@/components/jerseys/jersey-view'
import { safeAction } from '@/lib/action-errors'
import type { JerseyLine, JerseyProduct } from '@/lib/jersey'

/** The player said no: say so, and let them change their mind. */
export function NoJersey({ orderId, lineId, canReturn }: { orderId: string; lineId: string; canReturn: boolean }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  async function comeBack() {
    setError(null)
    setBusy(true)
    const r = await safeAction(setJerseyOptOut(orderId, lineId, false))
    setBusy(false)
    if (r.error) setError(r.error)
  }
  return (
    <section className="rounded-xl border bg-white p-4 sm:p-5" aria-labelledby="my-jersey">
      <h2 id="my-jersey" className="font-semibold">You’re not getting a shirt</h2>
      <p className="mt-1 text-sm text-gray-600">{canReturn ? 'You can change your mind until your captain submits the order.' : 'Ask your captain if you’ve changed your mind.'}</p>
      {canReturn && (
        <button type="button" onClick={comeBack} disabled={busy} className="press mt-3 min-h-11 rounded-md border bg-white px-4 text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-60">
          {busy ? 'Saving…' : 'I want a shirt after all'}
        </button>
      )}
      {error && <p role="alert" className="mt-2 text-sm text-red-600">{error}</p>}
    </section>
  )
}

/** A player's own shirt: check it, see it, confirm it. */
export function MyJersey({ orderId, line, product, look, open, canDecline }: {
  orderId: string; line: JerseyLine; product: JerseyProduct; look: JerseyLook
  /** Still collecting; after that it's only shown. */
  open: boolean
  /** Still time to say no (not once the captain has paid). */
  canDecline: boolean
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

  async function decline() {
    setError(null)
    setSaving(true)
    const r = await safeAction(setJerseyOptOut(orderId, line.id, true))
    setSaving(false)
    if (r.error) return setError(r.error)
    toast.success('No shirt for you')
  }

  return (
    <section className="rounded-xl border bg-white p-4 sm:p-5" aria-labelledby="my-jersey">
      <div className="flex items-center justify-between gap-3">
        <h2 id="my-jersey" className="font-semibold">Your shirt</h2>
        {line.confirmed && <span className="text-sm font-medium text-green-700">✓ Confirmed</span>}
      </div>
      <div className="mt-3 grid gap-4 sm:grid-cols-2 sm:items-center">
        <JerseyView look={look} name={shown.name} number={shown.number} />
        {open ? (
          <form onSubmit={save} className="space-y-4">
            <JerseyLineFields id="mine" product={product} draft={draft} editLabel={false} onChange={(patch) => setDraft((d) => ({ ...d, ...patch }))} />
            {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
            <button type="submit" disabled={saving || (line.confirmed && !changed)} className="press min-h-11 w-full rounded-md bg-brand-primary px-4 text-sm font-semibold text-on-brand disabled:opacity-60">
              {saving ? 'Saving…' : line.confirmed ? 'Save changes' : 'This is right'}
            </button>
            {canDecline && (
              <button type="button" onClick={decline} disabled={saving} className="press min-h-11 w-full rounded-md border bg-white px-4 text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-60">
                No shirt for me
              </button>
            )}
          </form>
        ) : (
          <p className="text-sm text-gray-600">Size {line.size ?? 'not set'}. The order is locked, so ask your captain about any change.</p>
        )}
      </div>
    </section>
  )
}
