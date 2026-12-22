'use client'

import { useState } from 'react'
import Link from 'next/link'
import { Download } from 'lucide-react'
import { toast } from 'sonner'
import { markSinglesSent } from '@/actions/jerseys'
import { JerseyPayPill, JerseyStatusPill } from '@/components/jerseys/jersey-status'
import { confirmAction } from '@/components/ui/confirm-dialog'
import { safeAction } from '@/lib/action-errors'
import type { JerseyStatus } from '@/lib/jersey'
import type { JerseyPayState } from '@/lib/jersey-pay'

export interface AdminSingle { id: string; team: string; event: string | null; name: string; detail: string; status: JerseyStatus; pay: JerseyPayState | null }

const MAX = 60

/** Players' own shirts, by team: tick some, get one file for the supplier, mark them sent. */
export function AdminSingles({ singles }: { singles: AdminSingle[] }) {
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const [busy, setBusy] = useState(false)
  const canPick = (s: AdminSingle) => ['submitted', 'ordered', 'ready', 'delivered'].includes(s.status)
  const chosen = singles.filter((s) => picked.has(s.id) && canPick(s))
  const fresh = chosen.filter((s) => s.status === 'submitted')
  const waiting = singles.filter((s) => s.status === 'submitted' && s.pay !== 'unpaid').slice(0, MAX)
  const teams = [...new Map(singles.map((s) => [`${s.team}|${s.event ?? ''}`, s])).entries()]

  const toggle = (id: string) => setPicked((v) => { const n = new Set(v); if (!n.delete(id)) n.add(id); return n })

  async function sent() {
    const unpaid = fresh.filter((s) => s.pay === 'unpaid').length
    if (unpaid > 0 && !(await confirmAction({ title: 'Send them before they’re paid?', message: `${unpaid} of these ${unpaid === 1 ? 'isn’t' : 'aren’t'} paid yet.`, confirmLabel: 'Mark them sent' }))) return
    setBusy(true)
    const r = await safeAction(markSinglesSent(fresh.map((s) => s.id)))
    setBusy(false)
    if (r.error) return void toast.error(r.error)
    setPicked(new Set())
    toast.success('Marked as sent to the supplier')
  }

  const button = 'press inline-flex min-h-10 items-center gap-2 rounded-md px-3 text-sm font-semibold'
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        {chosen.length === 0 ? (
          waiting.length > 0 && <button type="button" onClick={() => setPicked(new Set(waiting.map((s) => s.id)))} className={`${button} border bg-white text-gray-700 hover:bg-gray-50`}>Pick {waiting.length} paid and ready to send</button>
        ) : (
          <>
            {chosen.length <= MAX
              ? <a href={`/api/jerseys/singles/package?ids=${chosen.map((s) => s.id).join(',')}`} download className={`${button} bg-brand-primary text-on-brand`}><Download className="h-4 w-4" aria-hidden="true" /> Supplier package ({chosen.length})</a>
              : <p className="text-sm text-red-600">Pick {MAX} or fewer at a time.</p>}
            {fresh.length > 0 && fresh.length <= MAX && <button type="button" disabled={busy} onClick={sent} className={`${button} border bg-white text-gray-700 hover:bg-gray-50 disabled:opacity-60`}>{busy ? 'Saving…' : `Mark ${fresh.length} sent`}</button>}
            <button type="button" onClick={() => setPicked(new Set())} className={`${button} text-gray-600`}>Clear</button>
          </>
        )}
      </div>
      {teams.map(([key, t]) => (
        <section key={key} className="overflow-hidden rounded-lg border bg-white">
          <h3 className="border-b bg-gray-50 px-4 py-2 text-sm font-medium text-gray-700">{t.team}{t.event && <span className="font-normal text-gray-500"> · {t.event}</span>}</h3>
          <ul className="divide-y">
            {singles.filter((s) => `${s.team}|${s.event ?? ''}` === key).map((s) => (
              <li key={s.id} className="flex items-center">
                <label className="flex min-h-14 w-12 shrink-0 cursor-pointer items-center justify-center self-stretch">
                  <input type="checkbox" checked={picked.has(s.id)} disabled={!canPick(s)} onChange={() => toggle(s.id)} aria-label={`Pick ${s.name}’s shirt`} className="h-5 w-5 disabled:opacity-40" />
                </label>
                <Link href={`/admin/shop/jerseys/${s.id}`} className="flex min-w-0 flex-1 items-center justify-between gap-3 py-2.5 pr-4 hover:bg-gray-50">
                  <span className="min-w-0"><span className="block truncate text-sm font-medium text-gray-900">{s.name}</span><span className="block text-sm text-gray-500">{s.detail}</span></span>
                  <span className="flex shrink-0 flex-wrap justify-end gap-1">{s.pay && <JerseyPayPill state={s.pay} />}<JerseyStatusPill status={s.status} /></span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  )
}
