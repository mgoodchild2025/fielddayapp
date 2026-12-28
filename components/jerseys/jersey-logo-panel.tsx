'use client'

import { useRef } from 'react'
import { FileText, ImagePlus } from 'lucide-react'
import { LOGO_SPOT_LABEL, logoWarnings, type LogoSpot } from '@/lib/jersey'
import type { JerseyOrder } from '@/lib/jersey-store'

const quiet = 'press inline-flex min-h-10 items-center justify-center rounded-md border bg-white px-3 text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-60'

/** The team's logo: a picture of it on the shirt's colour, or a box that's hard to miss when there isn't one. */
export function JerseyLogoPanel({ order, shirtHex, busy, error, hasTeamLogo, onUpload, onUseTeamLogo, onRemove, onSpot }: {
  order: JerseyOrder
  shirtHex: string
  busy: boolean
  error: string | null
  hasTeamLogo: boolean
  onUpload: (f: File | undefined) => void
  onUseTeamLogo: () => void
  onRemove: () => void
  onSpot: (spot: LogoSpot) => void
}) {
  const file = useRef<HTMLInputElement>(null)
  const { logo, product } = order
  const primary = 'press inline-flex min-h-11 items-center justify-center rounded-md bg-brand-primary px-4 text-sm font-semibold text-on-brand disabled:opacity-60'
  const pick = () => file.current?.click()
  const best = 'Best: the original SVG or PDF, or a large PNG with a transparent background. 10 MB at most.'
  const warnings = logoWarnings(logo, order.logoSpot, product.printSizes)

  return (
    <fieldset className="min-w-0">
      <legend className="text-sm font-medium text-gray-700">Logo</legend>
      <input ref={file} type="file" accept=".png,.svg,.pdf,.jpg,.jpeg,.webp,image/png,image/svg+xml,application/pdf,image/jpeg,image/webp" className="sr-only" tabIndex={-1} aria-label="Logo file"
        onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; onUpload(f) }} />
      {!logo ? (
        <div className="mt-1.5 rounded-lg border-2 border-dashed border-amber-400 bg-amber-50 p-4">
          <p className="flex items-center gap-2 font-semibold text-amber-900"><ImagePlus className="h-5 w-5 shrink-0" aria-hidden="true" /> No logo yet</p>
          <p className="mt-1 text-sm text-amber-900">The shirts will be printed without one.</p>
          <div className="mt-3 flex flex-wrap gap-2">
            {hasTeamLogo && <button type="button" disabled={busy} onClick={onUseTeamLogo} className={primary}>{busy ? 'Working…' : 'Use the team logo'}</button>}
            <button type="button" disabled={busy} onClick={pick} className={hasTeamLogo ? `${quiet} min-h-11` : primary}>{busy && !hasTeamLogo ? 'Working…' : 'Upload a logo'}</button>
          </div>
          <p className="mt-3 text-xs text-amber-900">{best}</p>
        </div>
      ) : (
        <div className="mt-1.5 rounded-lg border p-3">
          <div className="flex items-center gap-3">
            <div className="flex h-24 w-24 shrink-0 items-center justify-center rounded-md border p-2" style={{ backgroundColor: logo.canPreview ? shirtHex : '#f9fafb' }}>
              {logo.canPreview
                // eslint-disable-next-line @next/next/no-img-element -- private file, served by our own route
                ? <img src={`/api/jerseys/${order.id}/logo?v=${order.logoVersion}`} alt="Your logo" className="max-h-full max-w-full object-contain" />
                : <FileText className="h-8 w-8 text-gray-500" aria-hidden="true" />}
            </div>
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm text-gray-700" title={logo.fileName ?? undefined}>{logo.fileName ?? 'Your logo'}</p>
              <div className="mt-2 flex flex-wrap gap-2">
                <button type="button" disabled={busy} onClick={pick} className={quiet}>{busy ? 'Working…' : 'Change'}</button>
                <button type="button" disabled={busy} onClick={onRemove} className={quiet}>Remove</button>
              </div>
            </div>
          </div>
          {product.logoSpots.length > 1 && (
            <div className="mt-3 flex gap-2" role="group" aria-label="Where the logo goes">
              {product.logoSpots.map((s) => (
                <button key={s} type="button" aria-pressed={order.logoSpot === s} onClick={() => onSpot(s)}
                  className={`press min-h-10 flex-1 rounded-md border bg-white px-3 text-sm font-medium text-gray-700 ${order.logoSpot === s ? 'border-brand-primary ring-1 ring-brand-primary' : 'hover:bg-gray-50'}`}>{LOGO_SPOT_LABEL[s]}</button>
              ))}
            </div>
          )}
          {warnings.map((w) => <p key={w} className="mt-2 text-xs text-amber-800">{w}</p>)}
          {warnings.length > 0 && logo.type !== 'pdf' && <p className="mt-2 text-xs text-gray-500">{best}</p>}
        </div>
      )}
      {error && <p role="alert" className="mt-2 text-sm text-red-600">{error}</p>}
    </fieldset>
  )
}
