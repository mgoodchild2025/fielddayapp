/* eslint-disable @next/next/no-img-element -- drawn by next/og, not a page */
import { artLayout, placeText, SHIRT_H, SHIRT_W, shirtSvg } from '@/lib/jersey-art'
import type { LogoSpot, NumberOutline, PrintSizes } from '@/lib/jersey'
import type { Lettering } from '@/lib/jersey-lettering'

const K = 1.7 // picture pixels per shirt unit
export const DESIGN_W = 1600
export const DESIGN_H = 1080

/** The design picture for the supplier (next/og: flexbox and absolute boxes only). */
export function JerseyDesignImage(p: {
  title: string; subtitle: string; facts: string[]
  shirtHex: string; printHex: string
  logoSpot: LogoSpot | null; logoSrc: string | null; logoUndrawn: boolean
  frontNumber: boolean; backNumber: boolean; backName: boolean; name: string | null; number: string | null
  font: Lettering; print: PrintSizes; outline: NumberOutline; outlineHex: string
}) {
  const at = artLayout({ logoSpot: p.logoSpot, hasLogo: !!(p.logoSrc || p.logoUndrawn), hasName: p.backName, print: p.print })
  const box = at.logo
  const outlined = { kind: p.outline, print: p.print }
  const texts = {
    front: [p.frontNumber && p.number ? placeText(p.font, p.number, at.frontNumber, outlined) : null],
    back: [p.name ? placeText(p.font, p.name, at.name) : null, p.backNumber && p.number ? placeText(p.font, p.number, at.backNumber, outlined) : null],
  }
  const side = (which: 'front' | 'back') => (
    <div style={{ display: 'flex', position: 'relative', width: SHIRT_W * K, height: SHIRT_H * K }}>
      <img alt="" src={`data:image/svg+xml;base64,${Buffer.from(shirtSvg(which, p.shirtHex, p.printHex, p.outline === 'second' ? p.outlineHex : p.printHex, texts[which])).toString('base64')}`} width={SHIRT_W * K} height={SHIRT_H * K} style={{ position: 'absolute', left: 0, top: 0 }} />
      {which === 'front' && box ? (
        <div style={{ position: 'absolute', left: (box.cx - box.w / 2) * K, top: box.top * K, width: box.w * K, height: box.h * K, display: 'flex', alignItems: 'center', justifyContent: 'center', ...(p.logoSrc ? {} : { border: `3px dashed ${p.printHex}`, color: p.printHex, fontSize: (box.w * K) / 5 }) }}>
          {p.logoSrc ? <img alt="" src={p.logoSrc} width={box.w * K} height={box.h * K} style={{ objectFit: 'contain' }} /> : 'LOGO'}
        </div>
      ) : null}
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
