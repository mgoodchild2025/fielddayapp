'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Plus, X } from 'lucide-react'
import { toast } from 'sonner'
import { deleteJerseyProduct, saveJerseyProduct } from '@/actions/jerseys'
import { JerseyPreview } from '@/components/jerseys/jersey-preview'
import { confirmAction } from '@/components/ui/confirm-dialog'
import { SaveBar } from '@/components/ui/save-bar'
import { useUnsavedChanges } from '@/components/ui/use-unsaved-changes'
import { safeAction } from '@/lib/action-errors'
import { LOGO_SPOTS, LOGO_SPOT_LABEL, type JerseyColour, type JerseyProduct, type LogoSpot } from '@/lib/jersey'

type SizeRow = { label: string; extra: string }

const START: Omit<JerseyProduct, 'id'> = {
  name: '', description: null, sizeChartUrl: null, priceCents: 0,
  colours: [{ name: 'Black', hex: '#111111' }, { name: 'White', hex: '#ffffff' }, { name: 'Navy', hex: '#14213d' }, { name: 'Royal', hex: '#1d4ed8' }, { name: 'Red', hex: '#c81e1e' }],
  printColours: [{ name: 'White', hex: '#ffffff' }, { name: 'Black', hex: '#111111' }],
  sizes: ['XS', 'S', 'M', 'L', 'XL', 'XXL'].map((label) => ({ label, extraCents: 0 })),
  logoSpots: ['centre_chest', 'left_chest'], hasFrontNumber: false, hasBackName: true, hasBackNumber: true,
  minQuantity: 1, orderDeadline: null, leagueIds: null, isActive: true, payInstructions: null, singlePriceCents: null,
}
const SIZE_SETS: { name: string; labels: string[] }[] = [
  { name: "Women's", labels: ['XS', 'S', 'M', 'L', 'XL', 'XXL'].map((s) => `Women's ${s}`) },
  { name: "Men's", labels: ['S', 'M', 'L', 'XL', 'XXL', '3XL'].map((s) => `Men's ${s}`) },
  { name: 'Youth', labels: ['S', 'M', 'L', 'XL'].map((s) => `Youth ${s}`) },
]

const field = 'w-full min-h-10 border rounded-md px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[var(--brand-primary)]/30'
const label = 'block text-sm font-medium text-gray-700 mb-1'
const chip = 'press min-h-10 inline-flex items-center gap-1 rounded-md border px-3 text-sm font-medium text-gray-700 hover:bg-gray-50'
const money = (cents: number) => (cents ? (cents / 100).toFixed(2) : '')
/** "3.50" → 350; blank → 0; anything else → null. */
const cents = (s: string) => { const t = s.trim(); return !t ? 0 : /^\d+(\.\d{1,2})?$/.test(t) ? Math.round(parseFloat(t) * 100) : null }

function Colours({ title, hint, rows, onChange }: { title: string; hint: string; rows: JerseyColour[]; onChange: (r: JerseyColour[]) => void }) {
  const set = (i: number, patch: Partial<JerseyColour>) => onChange(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)))
  return (
    <fieldset>
      <legend className="text-sm font-medium text-gray-700">{title}</legend>
      <p className="mb-2 text-xs text-gray-500">{hint}</p>
      <ul className="grid gap-2 sm:grid-cols-2">
        {rows.map((r, i) => (
          <li key={i} className="flex items-center gap-2">
            <input type="color" value={r.hex} onChange={(e) => set(i, { hex: e.target.value })} aria-label={`${title}: colour of ${r.name || 'the new one'}`} className="h-10 w-11 shrink-0 cursor-pointer rounded-md border p-1" />
            <input value={r.name} onChange={(e) => set(i, { name: e.target.value })} maxLength={30} placeholder="Name" aria-label={`${title}: name`} className={field} />
            <button type="button" onClick={() => onChange(rows.filter((_, j) => j !== i))} aria-label={`Remove ${r.name || 'colour'}`} className="press inline-flex min-h-10 min-w-10 items-center justify-center text-gray-500 hover:text-red-600"><X className="h-4 w-4" /></button>
          </li>
        ))}
      </ul>
      <button type="button" onClick={() => onChange([...rows, { name: '', hex: '#6b7280' }])} className={`mt-2 ${chip}`}><Plus className="h-4 w-4" /> Add a colour</button>
    </fieldset>
  )
}

export function JerseyProductForm({ product, events, used, takesCards, usualInstructions }: {
  product: JerseyProduct | null
  events: { id: string; name: string }[]
  /** A team has ordered it, so it can be turned off but not deleted. */
  used: boolean
  /** The club's shop takes cards. */
  takesCards: boolean
  /** How the club usually takes e-transfers: a new jersey starts with it. */
  usualInstructions: string | null
}) {
  const router = useRouter()
  const start = product ?? { ...START, payInstructions: usualInstructions }
  const [p, setP] = useState(start)
  const [price, setPrice] = useState(money(start.priceCents))
  const [single, setSingle] = useState(start.singlePriceCents === null ? null : money(start.singlePriceCents))
  const [minimum, setMinimum] = useState(String(start.minQuantity))
  const [sizes, setSizes] = useState<SizeRow[]>(start.sizes.map((s) => ({ label: s.label, extra: money(s.extraCents) })))
  const [look, setLook] = useState({ shirt: 0, spot: start.logoSpots[0] ?? 'centre_chest' })
  const [dirty, setDirty] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  useUnsavedChanges(dirty)

  const change = (patch: Partial<typeof p>) => { setP((v) => ({ ...v, ...patch })); setDirty(true) }
  const changeSizes = (rows: SizeRow[]) => { setSizes(rows); setDirty(true) }

  async function save(e: React.FormEvent) {
    e.preventDefault()
    setError(null)
    const priceCents = cents(price)
    if (priceCents === null || !price.trim()) return setError('Enter the price of one shirt, like 35 or 35.50.')
    const singlePriceCents = single === null ? null : cents(single)
    if (single !== null && (singlePriceCents === null || !single.trim())) return setError('Enter the price of a shirt ordered on its own, or turn that off.')
    const rows = sizes.filter((s) => s.label.trim())
    const parsed = rows.map((s) => ({ label: s.label.trim(), extraCents: cents(s.extra) }))
    if (parsed.some((s) => s.extraCents === null)) return setError('An extra charge must be an amount, like 3 or 3.50.')
    const minQuantity = Number(minimum)
    if (!Number.isInteger(minQuantity) || minQuantity < 1 || minQuantity > 500) return setError('The fewest shirts must be a number from 1 to 500.')
    setSaving(true)
    const r = await safeAction(saveJerseyProduct(product?.id ?? null, {
      name: p.name, description: p.description ?? '', sizeChartUrl: p.sizeChartUrl ?? '', priceCents,
      colours: p.colours.filter((c) => c.name.trim()), printColours: p.printColours.filter((c) => c.name.trim()),
      sizes: parsed as { label: string; extraCents: number }[], logoSpots: p.logoSpots,
      hasFrontNumber: p.hasFrontNumber, hasBackName: p.hasBackName, hasBackNumber: p.hasBackNumber,
      minQuantity, orderDeadline: p.orderDeadline || null, leagueIds: p.leagueIds, isActive: p.isActive, payInstructions: p.payInstructions ?? '', singlePriceCents,
    }))
    setSaving(false)
    if (r.error) return setError(r.error)
    setDirty(false)
    toast.success(product ? 'Jersey saved' : 'Jersey added')
    router.push('/admin/shop/jerseys')
  }

  async function remove() {
    if (!product || !(await confirmAction({ title: `Delete ${product.name}?`, message: 'This can’t be undone.', confirmLabel: 'Delete', destructive: true }))) return
    const r = await safeAction(deleteJerseyProduct(product.id))
    if (r.error) return void toast.error(r.error)
    setDirty(false)
    router.push('/admin/shop/jerseys')
  }

  const shirt = p.colours[look.shirt] ?? p.colours[0]
  const tick = 'flex min-h-10 items-center gap-2 text-sm text-gray-700'

  return (
    <form onSubmit={save} className="space-y-5">
      <div className="grid gap-5 lg:grid-cols-[1fr_20rem] lg:items-start">
        <div className="space-y-5">
          <section className="space-y-4 rounded-lg border bg-white p-4 sm:p-5">
            <div><label htmlFor="jp-name" className={label}>Jersey name</label>
              <input id="jp-name" value={p.name} onChange={(e) => change({ name: e.target.value })} maxLength={80} required placeholder="e.g. Performance tee" className={field} /></div>
            <div><label htmlFor="jp-desc" className={label}>Description <span className="font-normal text-gray-500">(optional)</span></label>
              <textarea id="jp-desc" rows={2} value={p.description ?? ''} onChange={(e) => change({ description: e.target.value })} maxLength={1000} className={field} /></div>
            <div className="grid gap-4 sm:grid-cols-3">
              <div><label htmlFor="jp-price" className={label}>Price per shirt ($)</label>
                <input id="jp-price" inputMode="decimal" value={price} onChange={(e) => { setPrice(e.target.value); setDirty(true) }} className={field} /></div>
              <div><label htmlFor="jp-min" className={label}>Fewest shirts</label>
                <input id="jp-min" inputMode="numeric" value={minimum} onChange={(e) => { setMinimum(e.target.value); setDirty(true) }} className={field} /></div>
              <div><label htmlFor="jp-deadline" className={label}>Order by</label>
                <input id="jp-deadline" type="date" value={p.orderDeadline ?? ''} onChange={(e) => change({ orderDeadline: e.target.value || null })} className={field} /></div>
            </div>
            <div><label htmlFor="jp-chart" className={label}>Size chart link <span className="font-normal text-gray-500">(optional)</span></label>
              <input id="jp-chart" inputMode="url" value={p.sizeChartUrl ?? ''} onChange={(e) => change({ sizeChartUrl: e.target.value })} className={field} /></div>
          </section>

          <section className="space-y-5 rounded-lg border bg-white p-4 sm:p-5">
            <Colours title="Shirt colours" hint="The colours your supplier stocks." rows={p.colours} onChange={(colours) => change({ colours })} />
            <Colours title="Print colours" hint="For the names and numbers. The logo keeps its own colours." rows={p.printColours} onChange={(printColours) => change({ printColours })} />
          </section>

          <section className="rounded-lg border bg-white p-4 sm:p-5">
            <h2 className="text-sm font-medium text-gray-700">Sizes</h2>
            <p className="mb-2 text-xs text-gray-500">Add an extra charge where a size costs more. Sizes named XS to XXL are filled in from players’ profiles.</p>
            <ul className="grid gap-2 sm:grid-cols-2">
              {sizes.map((s, i) => (
                <li key={i} className="flex items-center gap-2">
                  <input value={s.label} onChange={(e) => changeSizes(sizes.map((r, j) => (j === i ? { ...r, label: e.target.value } : r)))} maxLength={20} placeholder="Size" aria-label="Size name" className={field} />
                  <span className="text-sm text-gray-500">+$</span>
                  <input value={s.extra} onChange={(e) => changeSizes(sizes.map((r, j) => (j === i ? { ...r, extra: e.target.value } : r)))} inputMode="decimal" placeholder="0" aria-label={`Extra charge for ${s.label || 'this size'}`} className={`${field} max-w-20`} />
                  <button type="button" onClick={() => changeSizes(sizes.filter((_, j) => j !== i))} aria-label={`Remove ${s.label || 'size'}`} className="press inline-flex min-h-10 min-w-10 items-center justify-center text-gray-500 hover:text-red-600"><X className="h-4 w-4" /></button>
                </li>
              ))}
            </ul>
            <div className="mt-2 flex flex-wrap gap-2">
              <button type="button" onClick={() => changeSizes([...sizes, { label: '', extra: '' }])} className={chip}><Plus className="h-4 w-4" /> Add a size</button>
              {SIZE_SETS.filter((set) => !set.labels.every((l) => sizes.some((s) => s.label === l))).map((set) => (
                <button key={set.name} type="button" onClick={() => changeSizes([...sizes.filter((s) => s.label.trim()), ...set.labels.filter((l) => !sizes.some((s) => s.label === l)).map((l) => ({ label: l, extra: '' }))])} className={chip}><Plus className="h-4 w-4" /> {set.name} sizes</button>
              ))}
            </div>
          </section>

          <section className="rounded-lg border bg-white p-4 sm:p-5">
            <h2 className="mb-1 text-sm font-medium text-gray-700">What gets printed</h2>
            {LOGO_SPOTS.map((spot: LogoSpot) => (
              <label key={spot} className={tick}>
                <input type="checkbox" className="h-4 w-4" checked={p.logoSpots.includes(spot)}
                  onChange={(e) => { change({ logoSpots: e.target.checked ? [...p.logoSpots, spot] : p.logoSpots.filter((s) => s !== spot) }); if (e.target.checked) setLook((l) => ({ ...l, spot })) }} />
                Logo on the {LOGO_SPOT_LABEL[spot].toLowerCase()}
              </label>
            ))}
            <label className={tick}><input type="checkbox" className="h-4 w-4" checked={p.hasFrontNumber} onChange={(e) => change({ hasFrontNumber: e.target.checked })} /> Number on the front</label>
            <label className={tick}><input type="checkbox" className="h-4 w-4" checked={p.hasBackName} onChange={(e) => change({ hasBackName: e.target.checked })} /> Name on the back</label>
            <label className={tick}><input type="checkbox" className="h-4 w-4" checked={p.hasBackNumber} onChange={(e) => change({ hasBackNumber: e.target.checked })} /> Number on the back</label>
          </section>

          <section className="rounded-lg border bg-white p-4 sm:p-5">
            <h2 className="text-sm font-medium text-gray-700">Shirts ordered one at a time</h2>
            <label className={tick}><input type="checkbox" checked={single !== null} onChange={(e) => { setSingle(e.target.checked ? price : null); setDirty(true) }} className="h-4 w-4" /> Players can order and pay for their own</label>
            {single !== null && (
              <div className="mt-1 max-w-48"><label htmlFor="jp-single" className={label}>Price of a single shirt ($)</label>
                <input id="jp-single" inputMode="decimal" value={single} onChange={(e) => { setSingle(e.target.value); setDirty(true) }} className={field} /></div>
            )}
            <p className="mb-5 mt-1 text-xs text-gray-500">For a team where only a few want one, or a shirt after the team’s order. The extra charge for a size still applies. The fewest shirts and the deadline don’t.</p>

            <h2 className="text-sm font-medium text-gray-700">Paying</h2>
            <p className="mb-3 text-xs text-gray-500">
              The captain pays for the team’s order. {takesCards ? 'They can pay by card in the app.' : 'Cards aren’t set up for your shop, so they pay you directly.'}
            </p>
            <label htmlFor="jp-pay" className={label}>How to pay by e-transfer or cash {takesCards && <span className="font-normal text-gray-500">(leave blank for card only)</span>}</label>
            <textarea id="jp-pay" rows={3} value={p.payInstructions ?? ''} onChange={(e) => change({ payInstructions: e.target.value })} maxLength={1000} placeholder="e.g. E-transfer to payments@yourclub.ca with your team name in the message." className={field} />
          </section>

          <section className="rounded-lg border bg-white p-4 sm:p-5">
            <h2 className="mb-1 text-sm font-medium text-gray-700">Who can order it</h2>
            <label className={tick}><input type="radio" name="jp-events" checked={p.leagueIds === null} onChange={() => change({ leagueIds: null })} /> Teams in every event</label>
            <label className={tick}><input type="radio" name="jp-events" checked={p.leagueIds !== null} onChange={() => change({ leagueIds: [] })} /> Only some events</label>
            {p.leagueIds !== null && (
              <div className="ml-6 max-h-64 overflow-y-auto border-l pl-3">
                {events.length === 0 && <p className="text-sm text-gray-500">No current events.</p>}
                {events.map((ev) => (
                  <label key={ev.id} className={tick}>
                    <input type="checkbox" className="h-4 w-4" checked={p.leagueIds!.includes(ev.id)}
                      onChange={(e) => change({ leagueIds: e.target.checked ? [...p.leagueIds!, ev.id] : p.leagueIds!.filter((id) => id !== ev.id) })} /> {ev.name}
                  </label>
                ))}
              </div>
            )}
            <label className={`${tick} mt-3 border-t pt-2`}><input type="checkbox" className="h-4 w-4" checked={p.isActive} onChange={(e) => change({ isActive: e.target.checked })} /> Teams can order this jersey now</label>
          </section>

          {product && !used && <button type="button" onClick={remove} className="press min-h-10 text-sm font-medium text-red-600 hover:underline">Delete this jersey</button>}
        </div>

        <aside className="rounded-lg border bg-white p-4 lg:sticky lg:top-4 max-lg:order-first" aria-label="Preview">
          <JerseyPreview
            name="SMITH" number="12"
            look={{
              shirtHex: shirt?.hex ?? '#e5e7eb',
              printHex: p.printColours.find((c) => c.hex.toLowerCase() !== shirt?.hex.toLowerCase())?.hex ?? '#111111',
              logoSpot: p.logoSpots.includes(look.spot) ? look.spot : p.logoSpots[0] ?? null,
              logoUrl: null, logoUndrawn: true, frontNumber: p.hasFrontNumber, backName: p.hasBackName, backNumber: p.hasBackNumber,
            }}
          />
          <div className="mt-3 flex flex-wrap justify-center gap-1.5">
            {p.colours.map((c, i) => (
              <button key={i} type="button" onClick={() => setLook((l) => ({ ...l, shirt: i }))} aria-label={`Show it in ${c.name || 'this colour'}`} aria-pressed={c === shirt}
                className={`press h-10 w-10 rounded-full border-2 ${c === shirt ? 'border-gray-900' : 'border-gray-300'}`} style={{ backgroundColor: c.hex }} />
            ))}
          </div>
        </aside>
      </div>
      <SaveBar dirty={dirty} saving={saving} error={error} label={product ? 'Save changes' : 'Add jersey'} idleNote={product ? 'No changes yet' : ''} />
    </form>
  )
}
