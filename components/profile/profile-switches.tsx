'use client'

import { useState } from 'react'
import { toast } from 'sonner'
import { updateProfile } from '@/actions/auth'
import { safeAction } from '@/lib/action-errors'

type Key = 'email_reminders_enabled' | 'push_reminders_enabled' | 'sms_opted_in' | 'sms_game_day_enabled' | 'sms_also_when_push' | 'show_contact_info'

export interface ProfileSwitch {
  key: Key
  label: string
  hint?: string
  on: boolean
  /** Shown only while this other switch is on. */
  under?: Key
}

/** Settings that save the moment they're tapped, so there's no Save button to miss. */
export function ProfileSwitches({ title, orgId, switches }: { title: string; orgId: string; switches: ProfileSwitch[] }) {
  const [values, setValues] = useState(() => Object.fromEntries(switches.map((s) => [s.key, s.on])) as Partial<Record<Key, boolean>>)

  async function toggle(key: Key) {
    const next = !values[key]
    setValues((v) => ({ ...v, [key]: next }))
    const res = await safeAction(updateProfile({ orgId, [key]: next }))
    if (res.error) {
      setValues((v) => ({ ...v, [key]: !next }))
      toast.error(`Not saved. ${res.error}`)
    } else {
      toast.success('Saved', { id: 'profile-switch' })
    }
  }

  return (
    <div className="bg-white rounded-xl border p-5">
      <h2 className="font-semibold">{title}</h2>
      <p className="text-xs text-gray-500">Changes save right away.</p>
      <div className="mt-2 divide-y divide-gray-100">
        {switches.filter((s) => !s.under || values[s.under]).map((s) => (
          <div key={s.key} className={`flex items-start gap-4 py-3 ${s.under ? 'pl-4' : ''}`}>
            <div className="flex-1 min-w-0">
              <p id={`switch-${s.key}`} className="text-sm font-medium text-gray-800">{s.label}</p>
              {s.hint && <p className="text-xs text-gray-500 mt-0.5">{s.hint}</p>}
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={!!values[s.key]}
              aria-labelledby={`switch-${s.key}`}
              onClick={() => toggle(s.key)}
              className="shrink-0 inline-flex items-center justify-center min-h-10 min-w-12 -my-1.5"
            >
              <span className={`inline-flex h-6 w-11 items-center rounded-full transition-colors ${values[s.key] ? 'bg-brand-primary' : 'bg-gray-300'}`}>
                <span className={`h-5 w-5 rounded-full bg-white shadow transition-transform motion-reduce:transition-none ${values[s.key] ? 'translate-x-[22px]' : 'translate-x-0.5'}`} />
              </span>
            </button>
          </div>
        ))}
      </div>
    </div>
  )
}
