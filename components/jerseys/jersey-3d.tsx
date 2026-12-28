'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import type { JerseyLook } from '@/components/jerseys/jersey-preview'
import { createShirtView, type ShirtView } from '@/lib/jersey-3d'
import { safeHex } from '@/lib/jersey-art'
import { useLettering } from '@/components/jerseys/use-lettering'
import { paintSide } from '@/lib/jersey-paint'

const TILT = 0.06
const MAX_TILT = 0.45
const reduced = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches

/**
 * The shirt in 3D: drag (or arrow keys) to turn it. Draws only when something
 * changes, so it costs nothing while it sits there. `onFail` = no 3D here.
 */
export function Jersey3D({ look, name, number, onFail }: { look: JerseyLook; name: string | null; number: string | null; onFail: () => void }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const view = useRef<ShirtView | null>(null)
  const pose = useRef({ yaw: 0, tilt: TILT, spin: 0, target: null as number | null, last: 0, frame: 0 })
  const [ready, setReady] = useState(false)
  const [logo, setLogo] = useState<{ url: string; img: HTMLImageElement | null } | null>(null)
  const fail = useRef(onFail)
  useEffect(() => { fail.current = onFail })

  const wake = useCallback(() => {
    const p = pose.current
    if (p.frame) return
    p.last = 0
    const step = (t: number) => {
      const dt = p.last ? Math.min(0.05, (t - p.last) / 1000) : 0.016
      p.last = t
      if (p.target !== null) {
        const gap = p.target - p.yaw
        p.yaw += gap * (1 - Math.exp(-dt * 7))
        if (Math.abs(gap) < 0.003) { p.yaw = p.target; p.target = null }
      } else {
        p.yaw += p.spin * dt
        p.spin *= Math.exp(-dt * 3.2)
        if (Math.abs(p.spin) < 0.03) p.spin = 0
      }
      view.current?.draw(p.yaw, p.tilt)
      p.frame = p.target !== null || p.spin !== 0 ? requestAnimationFrame(step) : 0
    }
    p.frame = requestAnimationFrame(step)
  }, [])

  useEffect(() => {
    const el = canvas.current!, p = pose.current
    let gone = false
    const lost = (e: Event) => { e.preventDefault(); if (!gone) fail.current() }
    createShirtView(el).then((v) => {
      if (gone) return v.destroy()
      view.current = v
      el.addEventListener('webglcontextlost', lost)
      // Comes round to the front once, so it's plain that it turns.
      p.yaw = reduced() ? 0 : -Math.PI * 1.1
      p.target = 0
      setReady(true)
    }).catch((e) => { console.error('[jerseys] 3D preview:', e); if (!gone) fail.current() })
    const size = new ResizeObserver(() => { if (view.current) wake() })
    size.observe(el)
    return () => {
      gone = true
      size.disconnect()
      cancelAnimationFrame(p.frame)
      p.frame = 0
      el.removeEventListener('webglcontextlost', lost)
      view.current?.destroy()
      view.current = null
    }
  }, [wake])

  const logoUrl = look.logoSpot ? look.logoUrl : null
  useEffect(() => {
    if (!logoUrl) return
    let gone = false
    const img = new Image()
    img.onload = () => { if (!gone) setLogo({ url: logoUrl, img }) }
    img.onerror = () => { if (!gone) setLogo({ url: logoUrl, img: null }) }
    img.src = logoUrl
    return () => { gone = true }
  }, [logoUrl])

  const logoImg = logo && logo.url === logoUrl ? logo.img : null
  // Hold the first picture for the logo, rather than show the shirt without it.
  const font = useLettering(look.lettering)
  const waiting = (!!logoUrl && logo?.url !== logoUrl) || font === undefined
  const { shirtHex, printHex, logoSpot, logoUndrawn, frontNumber, backName, backNumber, lettering, print, outline, outlineHex } = look
  useEffect(() => {
    if (!ready || waiting || font === undefined || !view.current) return
    const l = { shirtHex, printHex, logoSpot, logoUrl, logoUndrawn, frontNumber, backName, backNumber, lettering, print, outline, outlineHex }
    view.current.setArt(paintSide('front', l, name, number, logoImg, font), paintSide('back', l, name, number, null, font), safeHex(shirtHex, '#e5e7eb'))
    wake()
  }, [ready, waiting, logoImg, name, number, shirtHex, printHex, logoSpot, logoUrl, logoUndrawn, frontNumber, backName, backNumber, lettering, print, outline, outlineHex, font, wake])

  /** The nearest way round to a side. */
  const face = (back: boolean) => {
    const p = pose.current, want = back ? Math.PI : 0
    p.target = want + Math.round((p.yaw - want) / (2 * Math.PI)) * 2 * Math.PI
    p.tilt = TILT
    p.spin = 0
    if (reduced()) p.yaw = p.target
    wake()
  }
  const drag = useRef<{ id: number; x: number; y: number; t: number } | null>(null)
  const end = (e: React.PointerEvent) => {
    if (drag.current?.id !== e.pointerId) return
    if (e.timeStamp - drag.current.t > 80 || reduced()) pose.current.spin = 0
    drag.current = null
    wake()
  }

  const shows = [name && backName ? name : null, number && (backNumber || frontNumber) ? `number ${number}` : null].filter(Boolean).join(', ')
  return (
    <div>
      <div className="relative mx-auto aspect-[400/440] w-full max-w-sm">
        <canvas
          ref={canvas} tabIndex={0} role="img" data-no-drag
          aria-label={`The shirt in 3D${shows ? ` with ${shows}` : ''}. Left and right arrow keys turn it.`}
          className="absolute inset-0 h-full w-full cursor-grab touch-pan-y select-none rounded-lg active:cursor-grabbing"
          onPointerDown={(e) => {
            if (e.button !== 0 || drag.current) return
            e.currentTarget.setPointerCapture(e.pointerId)
            drag.current = { id: e.pointerId, x: e.clientX, y: e.clientY, t: e.timeStamp }
            pose.current.target = null
            pose.current.spin = 0
          }}
          onPointerMove={(e) => {
            const d = drag.current, p = pose.current
            if (!d || d.id !== e.pointerId) return
            const turn = ((e.clientX - d.x) / e.currentTarget.clientWidth) * Math.PI * 1.25
            const dt = Math.max(1, e.timeStamp - d.t) / 1000
            p.yaw += turn
            // Fingers scroll the page up and down; only a mouse tilts.
            if (e.pointerType === 'mouse') p.tilt = Math.max(-MAX_TILT, Math.min(MAX_TILT, p.tilt + (e.clientY - d.y) * 0.006))
            p.spin = Math.max(-7, Math.min(7, p.spin * 0.6 + (turn / dt) * 0.4))
            drag.current = { id: d.id, x: e.clientX, y: e.clientY, t: e.timeStamp }
            view.current?.draw(p.yaw, p.tilt)
          }}
          onPointerUp={end} onPointerCancel={end}
          onKeyDown={(e) => {
            if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return
            e.preventDefault()
            const p = pose.current
            p.target = (p.target ?? p.yaw) + (e.key === 'ArrowRight' ? 1 : -1) * (Math.PI / 6)
            if (reduced()) p.yaw = p.target
            wake()
          }}
        />
        {(!ready || waiting) && <p role="status" className="absolute inset-0 flex items-center justify-center text-sm text-gray-500">Loading the shirt…</p>}
      </div>
      <div className="mt-1 flex items-center justify-center gap-2">
        {([['Front', false], ['Back', true]] as const).map(([label, back]) => (
          <button key={label} type="button" onClick={() => face(back)} className="press min-h-10 rounded-md border bg-white px-4 text-sm font-medium text-gray-700 hover:bg-gray-50">{label}</button>
        ))}
      </div>
      <p className="mt-1 text-center text-xs text-gray-500">Drag to turn it</p>
    </div>
  )
}
