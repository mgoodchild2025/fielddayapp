/* eslint-disable @next/next/no-img-element -- drawn by next/og, not a page */
import { BACK_NAME, BACK_NUMBER, frontNumber, LOGO_BOX, nameSize, SHIRT_H, SHIRT_W, shirtSvg } from '@/lib/jersey-art'
import type { LogoSpot } from '@/lib/jersey'

const K = 1.7 // picture pixels per shirt unit
export const DESIGN_W = 1600
export const DESIGN_H = 1080

/** The design picture for the supplier (next/og: flexbox and absolute boxes only). */
export function JerseyDesignImage(p: {
  title: string; subtitle: string; facts: string[]
  shirtHex: string; printHex: string
  logoSpot: LogoSpot | null; logoSrc: string | null; logoUndrawn: boolean
  frontNumber: boolean; backNumber: boolean; name: string | null; number: string | null
}) {
  const box = p.logoSpot ? LOGO_BOX[p.logoSpot] : null
  const front = frontNumber(p.logoSpot)
  const text = (s: string, y: number, size: number) => (
    <div style={{ position: 'absolute', left: 0, top: (y - size) * K, width: SHIRT_W * K, height: size * 2 * K, display: 'flex', alignItems: 'center', justifyContent: 'center', color: p.printHex, fontSize: size * K, fontWeight: 900, lineHeight: 1 }}>{s}</div>
  )
  const side = (which: 'front' | 'back') => (
    <div style={{ display: 'flex', position: 'relative', width: SHIRT_W * K, height: SHIRT_H * K }}>
      <img alt="" src={`data:image/svg+xml;base64,${Buffer.from(shirtSvg(which, p.shirtHex)).toString('base64')}`} width={SHIRT_W * K} height={SHIRT_H * K} style={{ position: 'absolute', left: 0, top: 0 }} />
      {which === 'front' && box && (p.logoSrc || p.logoUndrawn) ? (
        <div style={{ position: 'absolute', left: (box.cx - box.w / 2) * K, top: (box.cy - box.h / 2) * K, width: box.w * K, height: box.h * K, display: 'flex', alignItems: 'center', justifyContent: 'center', ...(p.logoSrc ? {} : { border: `3px dashed ${p.printHex}`, color: p.printHex, fontSize: 26 }) }}>
          {p.logoSrc ? <img alt="" src={p.logoSrc} width={box.w * K} height={box.h * K} style={{ objectFit: 'contain' }} /> : 'LOGO'}
        </div>
      ) : null}
      {which === 'front' && p.frontNumber && p.number ? text(p.number, front.y, front.size) : null}
      {which === 'back' && p.name ? text(p.name, BACK_NAME.y, nameSize(p.name)) : null}
      {which === 'back' && p.backNumber && p.number ? text(p.number, BACK_NUMBER.y, BACK_NUMBER.size) : null}
    </div>
  )
  return (
    <div style={{ width: DESIGN_W, height: DESIGN_H, display: 'flex', flexDirection: 'column', background: '#ffffff', color: '#111827', padding: '40px 60px', fontFamily: 'Inter' }}>
      <div style={{ display: 'flex', fontSize: 46, fontWeight: 800 }}>{p.title}</div>
      <div style={{ display: 'flex', fontSize: 26, color: '#4b5563', marginTop: 4 }}>{p.subtitle}</div>
      <div style={{ display: 'flex', justifyContent: 'space-around', marginTop: 22 }}>{side('front')}{side('back')}</div>
      <div style={{ display: 'flex', justifyContent: 'center', gap: 40, marginTop: 24, fontSize: 24 }}>
        {p.facts.map((f) => <div key={f} style={{ display: 'flex' }}>{f}</div>)}
      </div>
    </div>
  )
}
