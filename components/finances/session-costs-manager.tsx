'use client'

import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { X } from 'lucide-react'
import {
  saveEventSessionCost, deleteEventSessionCost, markSessionCostMonthPaid, deletePerSessionExpenses,
  type SessionCostView,
} from '@/actions/finances'
import { EXPENSE_CATEGORIES, type ExpenseCategory } from '@/lib/finance-constants'
import { hoursLabel, type CostMonth } from '@/lib/session-costs'
import { safeAction } from '@/lib/action-errors'
import { confirmAction } from '@/components/ui/confirm-dialog'
import { Overlay } from '@/components/ui/overlay'
import { TaxCalc } from '@/components/finances/tax-calc'

const CATEGORY_LABELS: Record<ExpenseCategory, string> = {
  rental: 'Venue / rental', referee: 'Referees', insurance: 'Insurance', prizes: 'Prizes',
  equipment: 'Equipment', staff: 'Staff', marketing: 'Marketing', other: 'Other',
}
const FIELD = 'w-full min-h-11 border rounded-md px-3 text-base sm:text-sm bg-white'

function money(cents: number) {
  return `$${(cents / 100).toFixed(2)}`
}

/** Expenses logged one per session with the old "Every session" shortcut. */
export interface LegacyPerSession { description: string; ids: string[]; totalCents: number }

/**
 * Event → Finances → Session costs: a rate paid for each session actually run
 * (court rental by the hour…). Sessions count once they've happened and
 * weren't cancelled; each month is "owed" until marked paid, which records
 * what was actually paid as an ordinary expense.
 */
export function SessionCostsManager({ leagueId, costs, legacy, defaultTaxPct = 0, today }: {
  leagueId: string
  costs: SessionCostView[]
  legacy: LegacyPerSession[]
  defaultTaxPct?: number
  /** Today in the org's timezone (YYYY-MM-DD) — the paid date's default. */
  today: string
}) {
  const router = useRouter()
  const [editing, setEditing] = useState<SessionCostView | 'new' | null>(costs.length === 0 && legacy.length > 0 ? 'new' : null)
  const [paying, setPaying] = useState<{ cost: SessionCostView; month: CostMonth } | null>(null)
  const [pending, start] = useTransition()

  function removeLegacy(l: LegacyPerSession) {
    start(async () => {
      if (!(await confirmAction({
        title: `Remove the ${l.ids.length} “${l.description}” entries?`,
        message: `They were added one per session (${money(l.totalCents)} in all), including sessions that haven’t happened. A session cost replaces them. This can’t be undone.`,
        confirmLabel: `Remove ${l.ids.length} entries`,
        destructive: true,
      }))) return
      const res = await safeAction(deletePerSessionExpenses(leagueId, l.ids))
      if (res.error) { toast.error(res.error); return }
      toast.success(`Removed ${res.count ?? l.ids.length} entries`)
      router.refresh()
    })
  }

  function remove(c: SessionCostView) {
    start(async () => {
      if (!(await confirmAction({
        title: `Remove “${c.description}”?`,
        message: 'Months you’ve marked paid stay in your expenses. Owed and upcoming amounts stop being tracked.',
        confirmLabel: 'Remove',
        destructive: true,
      }))) return
      const res = await safeAction(deleteEventSessionCost(c.id, leagueId))
      if (res.error) { toast.error(res.error); return }
      toast.success('Session cost removed')
      router.refresh()
    })
  }

  return (
    <section className="space-y-3" aria-labelledby="session-costs-heading">
      <div className="flex items-end justify-between gap-3">
        <div>
          <h2 id="session-costs-heading" className="text-lg font-semibold text-gray-900">Session costs</h2>
          <p className="text-xs text-gray-500">
            Costs you pay for each session you run, like court rental by the hour. Only sessions that have happened count.
          </p>
        </div>
        {costs.length > 0 && editing === null && (
          <button type="button" onClick={() => setEditing('new')}
            className="press shrink-0 min-h-10 px-3 rounded-lg border text-sm font-medium text-gray-700 hover:bg-gray-50">
            + Add
          </button>
        )}
      </div>

      {legacy.map((l) => (
        <div key={l.description} className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          <p>
            <span className="font-semibold">{l.ids.length} “{l.description}” expenses</span> were added one per session ({money(l.totalCents)}),
            so sessions that haven’t happened are already counted as spent.
          </p>
          <p className="mt-1">Add it as a session cost below, then remove these entries.</p>
          <button type="button" disabled={pending} onClick={() => removeLegacy(l)}
            className="press mt-2 min-h-10 px-3 rounded-lg border border-amber-300 bg-white text-sm font-semibold text-amber-900 disabled:opacity-60">
            Remove the {l.ids.length} entries
          </button>
        </div>
      ))}

      {costs.length === 0 && editing === null && (
        <button type="button" onClick={() => setEditing('new')}
          className="press w-full rounded-xl border border-dashed bg-white px-4 py-6 text-sm text-gray-600 hover:bg-gray-50">
          + Add a session cost (e.g. court rental, $60 per hour)
        </button>
      )}

      {editing !== null && (
        <CostForm
          key={editing === 'new' ? 'new' : editing.id}
          leagueId={leagueId}
          cost={editing === 'new' ? null : editing}
          suggestion={legacy[0]?.description}
          onDone={() => { setEditing(null); router.refresh() }}
          onCancel={() => setEditing(null)}
        />
      )}

      {costs.map((c) => (
        <div key={c.id} className="bg-white rounded-xl border">
          <div className="flex items-start justify-between gap-3 px-5 py-3.5 border-b">
            <div className="min-w-0">
              <p className="text-sm font-semibold text-gray-900">{c.description}</p>
              <p className="text-xs text-gray-500">
                {money(c.rateCents)} per {c.unit === 'hour' ? 'hour' : 'session'}
                {c.vendor ? ` · ${c.vendor}` : ''} · {CATEGORY_LABELS[c.category]}
              </p>
            </div>
            <div className="flex shrink-0 gap-1">
              <button type="button" onClick={() => setEditing(c)} className="press min-h-10 px-2.5 text-xs font-medium text-gray-600 hover:text-gray-900">Edit</button>
              <button type="button" onClick={() => remove(c)} disabled={pending} className="press min-h-10 px-2.5 text-xs font-medium text-red-600">Remove</button>
            </div>
          </div>

          <div className="grid grid-cols-3 divide-x border-b text-center">
            <Stat label="So far" value={money(c.summary.heldCents)} sub={`${c.summary.held} session${c.summary.held === 1 ? '' : 's'} · ${hoursLabel(c.summary.heldMinutes)}`} />
            <Stat label="Owed" value={money(c.summary.owedCents)} sub="not marked paid" tone={c.summary.owedCents > 0 ? 'amber' : undefined} />
            <Stat label="Still to come" value={`≈ ${money(c.summary.upcomingCents)}`} sub={`${c.summary.upcoming} session${c.summary.upcoming === 1 ? '' : 's'}`} muted />
          </div>

          <ul className="divide-y">
            {c.summary.months.map((m) => (
              <li key={m.month} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5 px-5 py-3">
                <div className="min-w-0">
                  <p className="text-sm font-medium text-gray-900">{m.label}</p>
                  <p className="text-xs text-gray-500">
                    {m.held > 0 && `${m.held} held · ${hoursLabel(m.heldMinutes)} · ${money(m.heldCents)}`}
                    {m.held > 0 && m.upcoming > 0 && ' · '}
                    {m.upcoming > 0 && `${m.upcoming} to come ≈ ${money(m.upcomingCents)}`}
                    {m.held === 0 && m.upcoming === 0 && 'No sessions'}
                  </p>
                </div>
                {m.paid ? (
                  <span className="text-xs font-semibold text-emerald-700">
                    ✓ Paid {money(m.paid.amountCents)}{m.paid.paidOn ? ` · ${m.paid.paidOn}` : ''}
                  </span>
                ) : m.held > 0 ? (
                  <button type="button" onClick={() => setPaying({ cost: c, month: m })}
                    className="press min-h-10 px-3 rounded-lg text-xs font-semibold bg-brand-primary text-on-brand">
                    Mark paid
                  </button>
                ) : (
                  <span className="text-xs text-gray-500">Upcoming</span>
                )}
              </li>
            ))}
          </ul>
          <p className="px-5 py-2.5 text-xs text-gray-500 border-t">
            Marking a month paid adds it to your expenses below, where you can attach the invoice. Delete that expense to undo.
          </p>
        </div>
      ))}

      <Overlay
        open={!!paying}
        onClose={() => setPaying(null)}
        variant="sheet"
        labelledBy="mark-paid-title"
        panelClassName="w-full sm:max-w-sm bg-white rounded-t-2xl sm:rounded-2xl shadow-xl p-5 max-h-[92dvh] overflow-y-auto"
      >
        {paying && (
          <PayForm
            key={`${paying.cost.id}:${paying.month.month}`}
            leagueId={leagueId}
            cost={paying.cost}
            month={paying.month}
            today={today}
            defaultTaxPct={defaultTaxPct}
            onClose={() => setPaying(null)}
            onDone={() => { setPaying(null); router.refresh() }}
          />
        )}
      </Overlay>
    </section>
  )
}

function Stat({ label, value, sub, tone, muted }: { label: string; value: string; sub: string; tone?: 'amber'; muted?: boolean }) {
  return (
    <div className="px-2 py-3">
      <p className="text-[11px] font-semibold uppercase tracking-wide text-gray-500">{label}</p>
      <p className={`mt-0.5 text-base font-bold tabular-nums ${tone === 'amber' ? 'text-amber-700' : muted ? 'text-gray-500' : 'text-gray-900'}`}>{value}</p>
      <p className="text-[11px] text-gray-500">{sub}</p>
    </div>
  )
}

function CostForm({ leagueId, cost, suggestion, onDone, onCancel }: {
  leagueId: string
  cost: SessionCostView | null
  suggestion?: string
  onDone: () => void
  onCancel: () => void
}) {
  const [description, setDescription] = useState(cost?.description ?? suggestion ?? 'Court rental')
  const [vendor, setVendor] = useState(cost?.vendor ?? '')
  const [rate, setRate] = useState(cost ? (cost.rateCents / 100).toFixed(2) : '')
  const [unit, setUnit] = useState<'hour' | 'session'>(cost?.unit ?? 'hour')
  const [category, setCategory] = useState<ExpenseCategory>(cost?.category ?? 'rental')
  const [error, setError] = useState<string | null>(null)
  const [pending, start] = useTransition()

  function submit(e: React.FormEvent) {
    e.preventDefault()
    const cents = Math.round(parseFloat(rate) * 100)
    if (!Number.isFinite(cents) || cents < 0) { setError('Enter the rate.'); return }
    setError(null)
    start(async () => {
      const res = await safeAction(saveEventSessionCost({ id: cost?.id, leagueId, category, description, vendor, rateCents: cents, unit }))
      if (res.error) { setError(res.error); return }
      toast.success(cost ? 'Session cost saved' : 'Session cost added')
      onDone()
    })
  }

  return (
    <form onSubmit={submit} className="fd-fade-in bg-white rounded-xl border p-4 space-y-3">
      <label className="block text-xs font-medium text-gray-600">What is it
        <input data-autofocus value={description} onChange={(e) => setDescription(e.target.value)} maxLength={120} className={`mt-1 ${FIELD}`} />
      </label>
      <div className="grid grid-cols-2 gap-3">
        <label className="text-xs font-medium text-gray-600">Rate
          <span className="relative mt-1 block">
            <span className="absolute left-3 top-1/2 -translate-y-1/2 text-sm text-gray-500">$</span>
            <input type="number" inputMode="decimal" step="0.01" min="0" value={rate} onChange={(e) => setRate(e.target.value)} placeholder="60.00" className={`${FIELD} pl-6`} />
          </span>
        </label>
        <label className="text-xs font-medium text-gray-600">Per
          <select value={unit} onChange={(e) => setUnit(e.target.value as 'hour' | 'session')} className={`mt-1 ${FIELD}`}>
            <option value="hour">Hour (uses each session’s length)</option>
            <option value="session">Session</option>
          </select>
        </label>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <label className="text-xs font-medium text-gray-600">Paid to <span className="font-normal text-gray-500">(optional)</span>
          <input value={vendor} onChange={(e) => setVendor(e.target.value)} maxLength={120} placeholder="e.g. St. Andrew’s College" className={`mt-1 ${FIELD}`} />
        </label>
        <label className="text-xs font-medium text-gray-600">Category
          <select value={category} onChange={(e) => setCategory(e.target.value as ExpenseCategory)} className={`mt-1 ${FIELD}`}>
            {EXPENSE_CATEGORIES.map((c) => <option key={c} value={c}>{CATEGORY_LABELS[c]}</option>)}
          </select>
        </label>
      </div>
      {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
      <div className="flex gap-2">
        <button type="submit" disabled={pending} className="press flex-1 min-h-11 rounded-lg text-sm font-semibold bg-brand-primary text-on-brand disabled:opacity-60">
          {pending ? 'Saving…' : cost ? 'Save' : 'Add session cost'}
        </button>
        <button type="button" onClick={onCancel} className="press min-h-11 px-4 rounded-lg border text-sm text-gray-700 hover:bg-gray-50">Cancel</button>
      </div>
    </form>
  )
}

function PayForm({ leagueId, cost, month, today, defaultTaxPct, onClose, onDone }: {
  leagueId: string
  cost: SessionCostView
  month: CostMonth
  today: string
  defaultTaxPct: number
  onClose: () => void
  onDone: () => void
}) {
  const [amount, setAmount] = useState((month.heldCents / 100).toFixed(2))
  const [tax, setTax] = useState('')
  const [paidOn, setPaidOn] = useState(today)
  const [error, setError] = useState<string | null>(null)
  const [pending, start] = useTransition()

  function submit(e: React.FormEvent) {
    e.preventDefault()
    const cents = Math.round(parseFloat(amount) * 100)
    const taxCents = tax.trim() ? Math.round(parseFloat(tax) * 100) : 0
    if (!Number.isFinite(cents) || cents < 0) { setError('Enter the amount you paid.'); return }
    if (!Number.isFinite(taxCents) || taxCents < 0) { setError('Enter a valid tax amount.'); return }
    setError(null)
    start(async () => {
      const res = await safeAction(markSessionCostMonthPaid({ costId: cost.id, leagueId, month: month.month, amountCents: cents, taxCents, paidOn }))
      if (res.error) { setError(res.error); return }
      toast.success(`${month.label} marked paid`)
      onDone()
    })
  }

  return (
    <form onSubmit={submit} className="space-y-3">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 id="mark-paid-title" className="text-lg font-semibold text-gray-900">Mark {month.label} paid</h2>
          <p className="text-sm text-gray-500">{cost.description} · {month.held} session{month.held === 1 ? '' : 's'} · {hoursLabel(month.heldMinutes)}</p>
        </div>
        <button type="button" onClick={onClose} aria-label="Close"
          className="press -mr-2 -mt-1 inline-flex items-center justify-center min-h-10 min-w-10 rounded-full text-gray-500 hover:bg-gray-100">
          <X className="w-5 h-5" />
        </button>
      </div>
      <label className="block text-xs font-medium text-gray-600">Amount paid
        <span className="relative mt-1 block">
          <span className="absolute left-3 top-1/2 -translate-y-1/2 text-sm text-gray-500">$</span>
          <input data-autofocus type="number" inputMode="decimal" step="0.01" min="0" value={amount} onChange={(e) => setAmount(e.target.value)} className={`${FIELD} pl-6`} />
        </span>
        <span className="mt-1 block font-normal text-gray-500">Estimated {money(month.heldCents)} from the sessions held. Change it to match the invoice.</span>
      </label>
      <div>
        <label className="block text-xs font-medium text-gray-600">Tax included <span className="font-normal text-gray-500">(optional)</span>
          <span className="relative mt-1 block">
            <span className="absolute left-3 top-1/2 -translate-y-1/2 text-sm text-gray-500">$</span>
            <input type="number" inputMode="decimal" step="0.01" min="0" value={tax} onChange={(e) => setTax(e.target.value)} className={`${FIELD} pl-6`} />
          </span>
        </label>
        <TaxCalc amount={amount} defaultPct={defaultTaxPct} onCalc={setTax} />
      </div>
      <label className="block text-xs font-medium text-gray-600">Paid on
        <input type="date" value={paidOn} onChange={(e) => setPaidOn(e.target.value)} className={`mt-1 ${FIELD}`} />
      </label>
      {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
      <div className="flex gap-2 pt-1">
        <button type="submit" disabled={pending} className="press flex-1 min-h-11 rounded-lg text-sm font-semibold bg-brand-primary text-on-brand disabled:opacity-60">
          {pending ? 'Saving…' : 'Mark paid'}
        </button>
        <button type="button" onClick={onClose} className="press min-h-11 px-4 rounded-lg border text-sm text-gray-700 hover:bg-gray-50">Cancel</button>
      </div>
    </form>
  )
}
