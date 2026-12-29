'use client'

import { useOptimistic, useState, useTransition } from 'react'
import { Check, Plus, X } from 'lucide-react'
import { toast } from 'sonner'
import {
  addJerseyLine, askJerseyPlayers, cancelJerseyOrder, copyTeamLogoToJersey, removeJerseyLine, removeJerseyLogo,
  saveJerseyLine, openJerseyToPlayers, setJerseyOptOut, setJerseyPayMode, submitJerseyOrder, updateJerseyDesign, uploadJerseyLogo,
} from '@/actions/jerseys'
import { JerseyGallery } from '@/components/jerseys/jersey-gallery'
import { draftPrint, JerseyLineFields, type LineDraft } from '@/components/jerseys/jersey-line-fields'
import { JerseyLogoPanel } from '@/components/jerseys/jersey-logo-panel'
import { OutlineSample } from '@/components/jerseys/jersey-outline-sample'
import { JerseyView } from '@/components/jerseys/jersey-view'
import { JerseyChecks } from '@/components/jerseys/jersey-status'
import { confirmAction } from '@/components/ui/confirm-dialog'
import { Overlay, useRetained } from '@/components/ui/overlay'
import { useUndoableRemove } from '@/components/ui/use-undoable-remove'
import { safeAction } from '@/lib/action-errors'
import { checkOrder, countBySize, guessTypedShirts, outlineColourFor, outlinesOffered, OUTLINE_LABEL, type JerseyColour, type JerseyLine } from '@/lib/jersey'
import { letteringName } from '@/lib/jersey-lettering'
import { LetteringSample } from '@/components/jerseys/jersey-lettering-sample'
import { lookOf } from '@/lib/jersey-look'
import type { JerseyOrder } from '@/lib/jersey-store'
import { jerseyDue } from '@/lib/jersey-pay'
import { formatDollars } from '@/lib/money'
import type { OrgTaxRate } from '@/lib/tax'
import { useBfcacheReset } from '@/components/ui/use-bfcache-reset'
import { JerseyTotal } from '@/components/jerseys/jersey-payment'

const card = 'rounded-xl border bg-white p-4 sm:p-5'
const quiet = 'press inline-flex min-h-10 items-center justify-center gap-1.5 rounded-md border bg-white px-3 text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-60'
const MAX_BYTES = 10 * 1024 * 1024

function Swatches({ title, options, value, onPick, disabled }: { title: string; options: JerseyColour[]; value: string; onPick: (name: string) => void; disabled: boolean }) {
  return (
    <fieldset disabled={disabled}>
      <legend className="text-sm font-medium text-gray-700">{title} <span className="font-normal text-gray-500">· {value}</span></legend>
      <div className="mt-1.5 flex flex-wrap gap-2">
        {options.map((c) => (
          <button key={c.name} type="button" onClick={() => onPick(c.name)} aria-label={c.name} aria-pressed={c.name === value} title={c.name}
            className={`press h-11 w-11 rounded-full border border-gray-300 ${c.name === value ? 'ring-2 ring-gray-900 ring-offset-2' : ''}`} style={{ backgroundColor: c.hex }} />
        ))}
      </div>
    </fieldset>
  )
}

/** Players without a shirt listed on the page; the rest are in "Add a shirt". */
const SHOW_MISSING = 4

function LineSheet({ order, line, people, onClose }: {
  order: JerseyOrder
  line: JerseyLine
  /** On the team without a shirt: a shirt typed in by hand may be for one of them. */
  people: { userId: string; name: string }[]
  onClose: () => void
}) {
  const [draft, setDraft] = useState<LineDraft>({ printName: line.printName ?? '', number: line.number ?? '', size: line.size ?? '', label: line.label })
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [playerId, setPlayerId] = useState<string | null>(null)
  const player = people.find((p) => p.userId === playerId) ?? null
  const print = draftPrint(draft)

  async function save(e: React.FormEvent) {
    e.preventDefault()
    setError(null)
    setSaving(true)
    const r = await safeAction(saveJerseyLine(order.id, line.id, {
      printName: draft.printName, number: draft.number, size: draft.size, ...(!line.userId && { label: draft.label.trim() || line.label }), ...(player && { userId: player.userId }),
    }))
    setSaving(false)
    if (r.error) return setError(r.error)
    if (player) toast.success(`This is ${player.name}’s shirt now`)
    onClose()
  }
  return (
    <form onSubmit={save}>
      <div className="flex items-center justify-between border-b px-5 py-3">
        <h2 id="jersey-line-title" className="min-w-0 truncate font-semibold">{line.label}</h2>
        <button type="button" onClick={onClose} aria-label="Close" className="press -mr-2 inline-flex min-h-10 min-w-10 items-center justify-center rounded-full text-gray-500 hover:text-gray-700"><X className="h-5 w-5" /></button>
      </div>
      <div className="space-y-4 px-5 py-4">
        <JerseyView look={lookOf(order)} name={print.name} number={print.number} className="mx-auto max-w-xs" />
        {!line.userId && people.length > 0 && (
          <fieldset>
            <legend className="text-sm font-medium text-gray-700">Is this for someone on the team?</legend>
            <div className="mt-2 flex flex-wrap gap-2">
              {people.map((p) => (
                <button key={p.userId} type="button" aria-pressed={p.userId === playerId} onClick={() => setPlayerId(p.userId === playerId ? null : p.userId)}
                  className={`press inline-flex min-h-10 items-center gap-1.5 rounded-md border px-3 text-sm font-medium ${p.userId === playerId ? 'border-brand-primary ring-1 ring-brand-primary' : 'hover:bg-gray-50'}`}>
                  {p.userId === playerId && <Check className="h-4 w-4" />}{p.name}
                </button>
              ))}
            </div>
            {player && <p className="mt-2 text-sm text-gray-600">{player.name} gets this shirt and can confirm it. What’s filled in below is kept.</p>}
          </fieldset>
        )}
        <JerseyLineFields id="line" product={order.product} draft={draft} editLabel={!line.userId && !player} onChange={(patch) => setDraft((d) => ({ ...d, ...patch }))} />
        {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
        <button type="submit" disabled={saving} className="press min-h-11 w-full rounded-md bg-brand-primary px-4 text-sm font-semibold text-on-brand disabled:opacity-60">{saving ? 'Saving…' : 'Save shirt'}</button>
      </div>
    </form>
  )
}

/** The captain's page while the order is open: design, shirts, checks, submit. */
export function JerseyOrderEditor({ order: saved, notOnOrder, viewerId, isAdmin, hasTeamLogo, rates, payBy, deadlineText, closed }: {
  order: JerseyOrder
  /** On the roster without a shirt. */
  notOnOrder: { userId: string; name: string; isCoach: boolean }[]
  viewerId: string
  isAdmin: boolean
  hasTeamLogo: boolean
  rates: OrgTaxRate[]
  payBy: { card: boolean; later: boolean }
  deadlineText: string | null
  /** Past the deadline: it can't go in any more. */
  closed: boolean
}) {
  const [order, patchOrder] = useOptimistic(saved, (o, patch: Partial<JerseyOrder>) => ({ ...o, ...patch }))
  const [, startTransition] = useTransition()
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<{ where: string; text: string } | null>(null)
  const [editing, setEditing] = useState<string | null>(null)
  const [adding, setAdding] = useState(false)
  const [newName, setNewName] = useState('')
  const [notes, setNotes] = useState(saved.notes ?? '')
  const { remove, isHidden } = useUndoableRemove()

  const { product } = order
  const lines = order.lines.filter((l) => !isHidden(l.id))
  const { problems, warnings } = checkOrder({ ...order, lines, waiveMinimum: isAdmin })
  const confirmed = lines.filter((l) => l.confirmed).length
  const unanswered = lines.filter((l) => l.userId && !l.confirmed).length
  const waiting = lines.filter((l) => l.userId && l.userId !== viewerId && !l.confirmed).length
  const due = jerseyDue(product, lines, rates)
  const paid = !!order.pay.paidAt
  const settled = paid || due.totalCents === 0
  // Back from Stripe with the swipe: the frozen page still says "Opening…".
  useBfcacheReset(() => setBusy(null))
  const outlines = outlinesOffered(product)
  const named = lines.find((l) => l.printName) ?? lines[0]
  const sample = [product.hasBackName && (named?.printName ?? 'NAME'), (product.hasBackNumber || product.hasFrontNumber) && (named?.number ?? '12')].filter(Boolean).join(' ')
  const look = lookOf(order)
  // Coaches often don't play, so only players are pointed out.
  const noShirt = notOnOrder.filter((m) => !m.isCoach)
  const guesses = guessTypedShirts(lines, notOnOrder)
  const editingLine = lines.find((l) => l.id === editing) ?? null
  const sheetLine = useRetained(editingLine)

  /** Shows at once; if the save fails, the server's version comes back with the reason. */
  function design(asked: Partial<Pick<JerseyOrder, 'colour' | 'printColour' | 'lettering' | 'outline' | 'outlineColour' | 'logoSpot'>>) {
    setError(null)
    // The second colour is never the numbers' own: move it along with them, as the server does.
    const outline = asked.outline ?? order.outline
    const patch = 'outline' in asked || 'outlineColour' in asked || 'printColour' in asked
      ? { ...asked, outlineColour: outline === 'second' ? outlineColourFor(product, asked.printColour ?? order.printColour, asked.outlineColour ?? order.outlineColour) : null }
      : asked
    startTransition(async () => {
      patchOrder(patch)
      const r = await safeAction(updateJerseyDesign(order.id, asked as Parameters<typeof updateJerseyDesign>[1]))
      if (r.error) setError({ where: 'design', text: r.error })
    })
  }

  async function run(what: string, action: () => Promise<{ error: string | null }>): Promise<boolean> {
    setError(null)
    setBusy(what)
    const r = await safeAction(action())
    setBusy(null)
    if (r.error) setError({ where: what, text: r.error })
    return !r.error
  }

  async function upload(f: File | undefined) {
    if (!f) return
    if (f.size > MAX_BYTES) return setError({ where: 'logo', text: 'That file is over 10 MB. Use a smaller one.' })
    const data = new FormData()
    data.set('file', f)
    await run('logo', () => uploadJerseyLogo(order.id, data))
  }

  async function ask() {
    setError(null)
    setBusy('ask')
    const r = await safeAction(askJerseyPlayers(order.id))
    setBusy(null)
    if (r.error) setError({ where: 'ask', text: r.error })
    else toast.success(r.sent > 0 ? `Asked ${r.sent} ${r.sent === 1 ? 'player' : 'players'}` : 'Everyone has confirmed')
  }

  async function add(who: { userId: string } | { label: string }) {
    if (await run('add', () => addJerseyLine(order.id, who))) setNewName('')
  }

  /** A shirt typed in by hand becomes this player's, details and all. */
  async function link(line: JerseyLine, who: { userId: string; name: string }) {
    const ok = await run('join', () => saveJerseyLine(order.id, line.id, { printName: line.printName ?? '', number: line.number ?? '', size: line.size ?? '', userId: who.userId }))
    if (ok) toast.success(`“${line.label}” is ${who.name}’s shirt now`)
  }

  async function submit(how: 'card' | 'later') {
    // A note still being typed goes in with the order.
    if (notes.trim() !== (saved.notes ?? '') && !(await run('submit', () => updateJerseyDesign(order.id, { notes })))) return
    const byCard = how === 'card' && !settled
    const checks = warnings.length ? ` There ${warnings.length === 1 ? 'is 1 thing' : `are ${warnings.length} things`} marked Check.` : ''
    const ok = await confirmAction({
      title: `${byCard ? 'Pay for' : 'Submit'} ${lines.length} ${lines.length === 1 ? 'shirt' : 'shirts'}?`,
      message: `${paid ? 'It’s already paid.' : `${formatDollars(due.totalCents)} for the whole team.`} Nobody can change names, numbers or sizes after this.${checks}`,
      confirmLabel: byCard ? 'Go to payment' : 'Submit order',
    })
    if (!ok) return
    // Shirts taken off in the last few seconds are still waiting on Undo: take
    // them off for real first, or they'd go in with the order.
    for (const l of order.lines.filter((x) => isHidden(x.id))) {
      if (!(await run('submit', () => removeJerseyLine(order.id, l.id)))) return
    }
    setError(null)
    setBusy(byCard ? 'card' : 'submit')
    const r = await safeAction(submitJerseyOrder(order.id, how))
    if (r.url) { window.location.assign(r.url); return } // stays busy until Stripe opens
    setBusy(null)
    if (r.error) setError({ where: 'submit', text: r.error })
    else toast.success('Order submitted')
  }

  async function cancel() {
    if (await confirmAction({ title: 'Cancel this jersey order?', message: 'The design and everyone’s details are thrown away.', confirmLabel: 'Cancel the order', cancelLabel: 'Keep it', destructive: true })) {
      await run('cancel', () => cancelJerseyOrder(order.id))
    }
  }

  const problem = (where: string) => error?.where === where && <p role="alert" className="mt-2 text-sm text-red-600">{error.text}</p>

  const each = product.singlePriceCents
  const byPlayers = order.payMode === 'players'
  async function openUp() {
    if (!(await confirmAction({ title: 'Let the team order?', message: 'Everyone on the team gets an alert and an email. The design can’t change once someone has ordered.', confirmLabel: 'Let them order' }))) return
    if (await run('open', () => openJerseyToPlayers(order.id))) toast.success('Your team can order now')
  }

  return (
    <div className="space-y-4">
      {each !== null && !paid && (
        <section className={card} aria-labelledby="jersey-who-pays">
          <h2 id="jersey-who-pays" className="font-semibold">Who pays?</h2>
          <div className="mt-2 grid gap-2 sm:grid-cols-2">
            {([['captain', 'I pay for everyone', `${formatDollars(product.priceCents)} a shirt, one payment`], ['players', 'Everyone pays for their own', `${formatDollars(each)} a shirt, only those who want one`]] as const).map(([mode, title, hint]) => (
              <button key={mode} type="button" aria-pressed={order.payMode === mode} disabled={!!busy} onClick={() => { if (order.payMode !== mode) void run('mode', () => setJerseyPayMode(order.id, mode)) }}
                className={`press min-h-14 rounded-md border px-3 py-2 text-left text-sm disabled:opacity-60 ${order.payMode === mode ? 'border-brand-primary ring-1 ring-brand-primary' : 'bg-white hover:bg-gray-50'}`}>
                <span className="block font-medium text-gray-900">{order.payMode === mode && '✓ '}{title}</span><span className="block text-gray-500">{hint}</span>
              </button>
            ))}
          </div>
          {problem('mode')}
        </section>
      )}
      <section className={card} aria-labelledby="jersey-design">
        <h2 id="jersey-design" className="font-semibold">Design</h2>
        <div className="mt-3 grid gap-5 sm:grid-cols-2">
          {/* Stays in view beside the choices, under the site's bar. */}
          <div className="sm:sticky sm:top-20 sm:self-start"><JerseyGallery look={look} lines={lines} /></div>
          <div className="min-w-0 space-y-5">
            <JerseyLogoPanel order={order} shirtHex={look.shirtHex} busy={busy === 'logo'} error={error?.where === 'logo' ? error.text : null} hasTeamLogo={hasTeamLogo}
              onUpload={upload} onUseTeamLogo={() => run('logo', () => copyTeamLogoToJersey(order.id))} onRemove={() => run('logo', () => removeJerseyLogo(order.id))} onSpot={(logoSpot) => design({ logoSpot })} />
            <Swatches title="Shirt" options={product.colours} value={order.colour} disabled={false} onPick={(colour) => design({ colour })} />
            <Swatches title="Names and numbers" options={product.printColours} value={order.printColour} disabled={false} onPick={(printColour) => design({ printColour })} />
            {product.lettering.length > 1 && (product.hasBackName || product.hasBackNumber || product.hasFrontNumber) && (
              <fieldset>
                <legend className="text-sm font-medium text-gray-700">Lettering <span className="font-normal text-gray-500">· {letteringName(order.lettering).label}</span></legend>
                <div className="mt-1.5 grid grid-cols-2 gap-2">
                  {product.lettering.map((id) => (
                    <button key={id} type="button" aria-label={letteringName(id).label} aria-pressed={order.lettering === id} onClick={() => design({ lettering: id })}
                      className={`press min-h-12 rounded-md border bg-white px-2 text-gray-900 ${order.lettering === id ? 'border-brand-primary ring-1 ring-brand-primary' : 'hover:bg-gray-50'}`}>
                      <LetteringSample id={id} text={sample} className="h-auto w-full" />
                    </button>
                  ))}
                </div>
              </fieldset>
            )}
            {outlines.length > 1 && (
              <fieldset>
                <legend className="text-sm font-medium text-gray-700">Number outline</legend>
                <div className="mt-1.5 grid grid-cols-3 gap-2">
                  {outlines.map((o) => (
                    <button key={o} type="button" aria-label={OUTLINE_LABEL[o]} aria-pressed={order.outline === o} onClick={() => design({ outline: o })}
                      className={`press flex flex-col overflow-hidden rounded-md border bg-white text-center text-xs font-medium text-gray-700 ${order.outline === o ? 'border-brand-primary ring-1 ring-brand-primary' : 'hover:bg-gray-50'}`}>
                      <OutlineSample look={look} outline={o} number={named?.number ?? '12'} className="h-auto w-full"
                        outlineHex={product.printColours.find((c) => c.name === outlineColourFor(product, order.printColour, order.outlineColour))?.hex ?? '#111111'} />
                      <span className="px-1 py-2">{{ none: 'None', gap: 'With a gap', second: 'Second colour' }[o]}{o === 'second' && product.outlineExtraCents > 0 && <span className="block font-normal text-gray-500">+{formatDollars(product.outlineExtraCents)} a shirt</span>}</span>
                    </button>
                  ))}
                </div>
              </fieldset>
            )}
            {order.outline === 'second' && order.outlineColour && (
              <Swatches title="Outline" options={product.printColours.filter((c) => c.name !== order.printColour)} value={order.outlineColour} disabled={false} onPick={(outlineColour) => design({ outlineColour })} />
            )}
            {problem('design')}
          </div>
        </div>
      </section>

      {byPlayers && (
        <section className={card} aria-labelledby="jersey-open">
          <h2 id="jersey-open" className="font-semibold">Let your team order</h2>
          <p className="mt-1 text-sm text-gray-500">Each player picks their own name, number and size, and pays for their own shirt. You can order yours too.</p>
          {!order.logo && <p className="mt-2 text-sm font-medium text-amber-800">There’s no logo on the shirt yet. Add it above first if you want one.</p>}
          {closed && <p className="mt-2 text-sm text-gray-500">The team order deadline doesn’t apply to shirts ordered this way.</p>}
          <button type="button" onClick={openUp} disabled={!!busy} className="press mt-3 min-h-11 w-full rounded-md bg-brand-primary px-4 text-sm font-semibold text-on-brand disabled:opacity-60">{busy === 'open' ? 'Opening…' : 'Let my team order'}</button>
          {problem('open')}
          <button type="button" onClick={cancel} disabled={!!busy} className="press mt-2 min-h-10 w-full text-sm font-medium text-red-600 disabled:opacity-60">Cancel this order</button>
        </section>
      )}

      {!byPlayers && <><section className={card} aria-labelledby="jersey-shirts">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="jersey-shirts" className="font-semibold">Shirts <span className="ml-1 text-sm font-normal text-gray-500">{lines.length}</span></h2>
          {waiting > 0 && <button type="button" disabled={busy === 'ask'} onClick={ask} className={quiet}>{busy === 'ask' ? 'Asking…' : `${order.askedAt ? 'Remind' : 'Ask'} ${waiting} to confirm`}</button>}
        </div>
        {(confirmed > 0 || order.declined.length > 0) && (
          <p className="mt-1 text-sm font-medium text-gray-700">
            {[`${confirmed} confirmed`, unanswered > 0 && `${unanswered} still to answer`, order.declined.length > 0 && `${order.declined.length} said no`].filter(Boolean).join(' · ')}
          </p>
        )}
        <p className="mt-1 text-sm text-gray-500">Players check their own shirt on this page, or say they don’t want one. Tap one to fill it in for them.</p>
        {problem('ask')}
        {noShirt.length > 0 && (
          <div className="mt-3 rounded-md border bg-gray-50 px-3 py-2">
            <h3 className="text-sm font-medium text-gray-700">On the team, no shirt yet</h3>
            <ul className="divide-y">
              {noShirt.slice(0, SHOW_MISSING).map((m) => {
                const typed = lines.find((l) => l.id === guesses.get(m.userId))
                return (
                  <li key={m.userId} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 py-2">
                    <span className="min-w-0">
                      <span className="block truncate text-sm font-medium">{m.name}</span>
                      {typed && <span className="block text-sm text-gray-600">Is “{typed.label}” their shirt?</span>}
                    </span>
                    <span className="flex gap-2">
                      {typed && <button type="button" disabled={!!busy} onClick={() => link(typed, m)} aria-label={`Yes, “${typed.label}” is ${m.name}’s shirt`} className={quiet}><Check className="h-4 w-4" /> Yes</button>}
                      <button type="button" disabled={!!busy} onClick={() => run('join', () => addJerseyLine(order.id, { userId: m.userId }))} aria-label={`Add a shirt for ${m.name}`} className={quiet}><Plus className="h-4 w-4" /> Add {typed ? 'another' : 'a shirt'}</button>
                    </span>
                  </li>
                )
              })}
            </ul>
            {noShirt.length > SHOW_MISSING && <p className="pb-1 text-sm text-gray-600">And {noShirt.length - SHOW_MISSING} more. Tap “Add a shirt” below to see everyone.</p>}
          </div>
        )}
        {problem('join')}
        <ul className="mt-3 divide-y border-y">
          {lines.map((l) => (
            <li key={l.id} className="flex items-center gap-1">
              <button type="button" onClick={() => setEditing(l.id)} className="flex min-h-14 min-w-0 flex-1 items-center justify-between gap-3 py-2 text-left hover:bg-gray-50">
                <span className="min-w-0">
                  <span className="block truncate text-sm font-medium">{l.label}</span>
                  <span className={`block text-xs ${l.confirmed ? 'text-green-700' : 'text-gray-500'}`}>{!l.userId ? 'Added by you' : l.confirmed ? '✓ Confirmed' : 'Not confirmed yet'}</span>
                </span>
                <span className="shrink-0 text-right text-sm">
                  <span className="block font-medium">{[l.printName, l.number].filter(Boolean).join(' · ') || '–'}</span>
                  <span className={`block text-xs ${l.size ? 'text-gray-600' : 'font-semibold text-red-600'}`}>{l.size ?? 'Needs a size'}</span>
                </span>
              </button>
              <button type="button" aria-label={`Take ${l.label} off the order`} className="press inline-flex min-h-11 min-w-10 items-center justify-center text-gray-500 hover:text-red-600"
                onClick={() => remove(l.id, { label: `${l.label} taken off the order`, commit: () => removeJerseyLine(order.id, l.id) })}><X className="h-4 w-4" /></button>
            </li>
          ))}
          {lines.length === 0 && <li className="py-6 text-center text-sm text-gray-500">No shirts yet.</li>}
        </ul>
        {order.declined.length > 0 && (
          <div className="mt-4">
            <h3 className="text-sm font-medium text-gray-700">Don’t want a shirt</h3>
            <ul className="mt-1 divide-y border-y">
              {order.declined.map((l) => (
                <li key={l.id} className="flex min-h-12 items-center justify-between gap-3 py-1 text-sm text-gray-600">
                  <span className="min-w-0 truncate">{l.label}</span>
                  {!paid && <button type="button" disabled={!!busy} onClick={() => run('back', () => setJerseyOptOut(order.id, l.id, false))} aria-label={`Put ${l.label} back on the order`} className={`shrink-0 ${quiet}`}>Put back</button>}
                </li>
              ))}
            </ul>
            {problem('back')}
          </div>
        )}
        <button type="button" onClick={() => setAdding(true)} className={`mt-3 ${quiet}`}><Plus className="h-4 w-4" /> Add a shirt</button>
      </section>

      <section className={card} aria-labelledby="jersey-submit">
        <h2 id="jersey-submit" className="font-semibold">Submit the order</h2>
        <dl className="mt-2 space-y-1 text-sm">
          <div className="flex justify-between gap-4"><dt className="text-gray-500">Sizes</dt><dd className="text-right">{countBySize(product.sizes, lines).map((s) => `${s.size} × ${s.count}`).join(', ') || '–'}</dd></div>
        </dl>
        <JerseyTotal due={due} shirts={lines.length} />
        {paid && <p className="mt-2 text-sm font-medium text-green-700">✓ Already paid</p>}
        <JerseyChecks problems={problems} warnings={warnings} className="mt-3" />
        <label htmlFor="jersey-notes" className="mt-3 block text-sm font-medium text-gray-700">Note for the organizer <span className="font-normal text-gray-500">(optional)</span></label>
        <textarea id="jersey-notes" rows={2} maxLength={1000} value={notes} onChange={(e) => setNotes(e.target.value)}
          onBlur={() => { if (notes.trim() !== (saved.notes ?? '')) void run('notes', () => updateJerseyDesign(order.id, { notes })) }}
          className="mt-1 w-full rounded-md border px-3 py-2 text-base focus:outline-none focus:ring-2 focus:ring-[var(--brand-primary)]/30" />
        {problem('notes')}
        <p className="mt-2 text-sm text-gray-500">
          {closed ? 'The order deadline has passed. Ask your organizer.' : deadlineText ? `Submit by ${deadlineText}. ` : ''}
        </p>
        <div className="mt-3 grid gap-2">
          {!settled && payBy.card && (
            <button type="button" onClick={() => submit('card')} disabled={!!busy || problems.length > 0 || closed} className="press min-h-11 w-full rounded-md bg-brand-primary px-4 text-sm font-semibold text-on-brand disabled:opacity-60">
              {busy === 'card' ? 'Opening the payment page…' : `Pay ${formatDollars(due.totalCents)} by card`}
            </button>
          )}
          {(settled || payBy.later) && (
            <button type="button" onClick={() => submit('later')} disabled={!!busy || problems.length > 0 || closed}
              className={`press min-h-11 w-full rounded-md px-4 text-sm font-semibold disabled:opacity-60 ${!settled && payBy.card ? 'border bg-white text-gray-700 hover:bg-gray-50' : 'bg-brand-primary text-on-brand'}`}>
              {busy === 'submit' ? 'Submitting…' : settled ? 'Submit order' : 'Submit and pay by e-transfer or cash'}
            </button>
          )}
        </div>
        {problem('submit')}
        {!paid && <button type="button" onClick={cancel} disabled={!!busy} className="press mt-2 min-h-10 w-full text-sm font-medium text-red-600 hover:underline">Cancel this order</button>}
        {problem('cancel')}
      </section>
      </>}

      <Overlay open={!!editingLine} onClose={() => setEditing(null)} variant="sheet" labelledBy="jersey-line-title"
        panelClassName="w-full sm:max-w-md bg-white rounded-t-2xl sm:rounded-2xl shadow-xl max-h-[92dvh] overflow-y-auto">
        {sheetLine && <LineSheet key={sheetLine.id} order={order} line={sheetLine} people={notOnOrder} onClose={() => setEditing(null)} />}
      </Overlay>
      <Overlay open={adding} onClose={() => setAdding(false)} variant="sheet" labelledBy="jersey-add-title"
        panelClassName="w-full sm:max-w-md bg-white rounded-t-2xl sm:rounded-2xl shadow-xl max-h-[92dvh] overflow-y-auto">
        <div className="flex items-center justify-between border-b px-5 py-3">
          <h2 id="jersey-add-title" className="font-semibold">Add a shirt</h2>
          <button type="button" onClick={() => setAdding(false)} aria-label="Close" className="press -mr-2 inline-flex min-h-10 min-w-10 items-center justify-center rounded-full text-gray-500 hover:text-gray-700"><X className="h-5 w-5" /></button>
        </div>
        <div className="space-y-4 px-5 py-4">
          {notOnOrder.length > 0 && (
            <div>
              <p className="text-sm font-medium text-gray-700">On the team, not on the order</p>
              <div className="mt-2 flex flex-wrap gap-2">{notOnOrder.map((m) => <button key={m.userId} type="button" disabled={busy === 'add'} onClick={() => add({ userId: m.userId })} className={quiet}><Plus className="h-4 w-4" /> {m.name}</button>)}</div>
            </div>
          )}
          <form onSubmit={(e) => { e.preventDefault(); void add({ label: newName }) }}>
            <label htmlFor="jersey-new" className="text-sm font-medium text-gray-700">Someone else</label>
            <div className="mt-1 flex gap-2">
              <input id="jersey-new" value={newName} onChange={(e) => setNewName(e.target.value)} maxLength={80} placeholder="Name" className="min-h-11 min-w-0 flex-1 rounded-md border px-3 text-base focus:outline-none focus:ring-2 focus:ring-[var(--brand-primary)]/30" />
              <button type="submit" disabled={busy === 'add' || !newName.trim()} className={quiet}>Add</button>
            </div>
          </form>
          <button type="button" disabled={busy === 'add'} onClick={() => add({ label: 'Spare' })} className={quiet}><Plus className="h-4 w-4" /> A spare</button>
          {problem('add')}
          <p className="text-sm text-gray-500" aria-live="polite">{lines.length} {lines.length === 1 ? 'shirt' : 'shirts'} on the order.</p>
        </div>
      </Overlay>
    </div>
  )
}
