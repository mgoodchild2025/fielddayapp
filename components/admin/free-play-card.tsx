'use client'

import { useState, useTransition } from 'react'
import { toast } from 'sonner'
import { setFreePlay } from '@/actions/free-play'
import { safeAction } from '@/lib/action-errors'

function Switch({ checked, onChange, disabled, label }: { checked: boolean; onChange: (v: boolean) => void; disabled?: boolean; label: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={`press relative shrink-0 inline-flex h-6 w-11 items-center rounded-full transition-colors disabled:opacity-50 before:absolute before:-inset-2 before:content-[''] ${
        checked ? 'bg-brand-primary' : 'bg-gray-200'
      }`}
    >
      <span className={`inline-block h-4 w-4 rounded-full bg-white shadow transition-transform ${checked ? 'translate-x-6' : 'translate-x-1'}`} />
    </button>
  )
}

/**
 * Admin → Players → [player]: "Plays free". Their own registrations cost
 * nothing in this org (staff, admins, comped players); team fees still apply.
 */
export function FreePlayCard({ userId, name, initialOn, initialNote, canEdit }: {
  userId: string
  name: string
  initialOn: boolean
  initialNote: string | null
  canEdit: boolean
}) {
  const [on, setOn] = useState(initialOn)
  const [note, setNote] = useState(initialNote ?? '')
  const [pending, start] = useTransition()

  function save(next: boolean, nextNote = note) {
    const before = on
    setOn(next)
    start(async () => {
      const res = await safeAction(setFreePlay({ userId, on: next, note: nextNote || undefined }))
      if (res.error) { setOn(before); toast.error(res.error); return }
      toast.success(next ? `${name} plays free` : `${name} pays as usual`)
    })
  }

  return (
    <section className="bg-white rounded-lg border p-4" aria-labelledby="free-play-heading">
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <h2 id="free-play-heading" className="font-semibold text-sm">Plays free</h2>
          <p className="text-xs text-gray-500 mt-0.5">
            Their own registrations for any event cost nothing: no payment step, recorded as “Free play”.
            Team fees for a team they captain still apply.
          </p>
        </div>
        <Switch checked={on} onChange={(v) => save(v)} disabled={!canEdit || pending} label="Plays free" />
      </div>
      {on && canEdit && (
        <label className="fd-fade-in mt-3 block text-xs font-medium text-gray-600">Why <span className="font-normal text-gray-500">(optional)</span>
          <input
            type="text"
            value={note}
            maxLength={200}
            placeholder="e.g. Staff, referee, sponsor"
            onChange={(e) => setNote(e.target.value)}
            onBlur={() => { if (note !== (initialNote ?? '')) save(true, note) }}
            className="mt-1 w-full min-h-11 border rounded-md px-3 text-base sm:text-sm"
          />
        </label>
      )}
      {!canEdit && <p className="mt-2 text-xs text-gray-500">Only org admins can change this.</p>}
    </section>
  )
}
