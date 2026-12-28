'use client'

import type { JerseyLook } from '@/components/jerseys/jersey-preview'
import { useLettering } from '@/components/jerseys/use-lettering'
import type { NumberOutline } from '@/lib/jersey'
import { placeText } from '@/lib/jersey-art'

/** A number with one kind of outline, in the shirt's own colours. A little small, so the line shows. */
export function OutlineSample({ look, outline, outlineHex, number, className }: { look: JerseyLook; outline: NumberOutline; outlineHex: string; number: string; className?: string }) {
  const font = useLettering(look.lettering)
  const t = font ? placeText(font, number, { cx: 50, top: 6, w: 92, h: 44 }, { kind: outline, print: look.print }) : null
  return (
    <svg viewBox="0 0 100 56" aria-hidden="true" className={className} style={{ backgroundColor: look.shirtHex }} fill={look.printHex}>
      {t?.outline && <path d={t.outline} transform={`translate(${t.x} ${t.y})`} fill={outline === 'second' ? outlineHex : look.printHex} />}
      {t && <g transform={`translate(${t.x} ${t.y}) scale(${t.scaleX} ${t.scaleY})`}>{t.glyphs.map((g, i) => <path key={i} d={g.d} transform={`translate(${g.x} 0)`} />)}</g>}
    </svg>
  )
}
