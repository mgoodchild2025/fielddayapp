'use client'

import { useId } from 'react'
import { useLettering } from '@/components/jerseys/use-lettering'
import { artLayout, JERSEY_LETTERING, placeText, plainSize, safeHex, SHIRT, SHIRT_H, SHIRT_W, shirtInk } from '@/lib/jersey-art'
import type { ArtBox } from '@/lib/jersey-art'
import type { LogoSpot, NumberOutline, PrintSizes } from '@/lib/jersey'
import type { Lettering, LetteringId } from '@/lib/jersey-lettering'

export interface JerseyLook {
  shirtHex: string
  printHex: string
  logoSpot: LogoSpot | null
  /** Null = no logo, or one that can't be drawn (a PDF). */
  logoUrl: string | null
  /** A logo that's there but can't be drawn shows as a dashed box. */
  logoUndrawn?: boolean
  frontNumber: boolean
  backName: boolean
  backNumber: boolean
  lettering: LetteringId
  print: PrintSizes
  /** Round the numbers; `outlineHex` is the second colour. */
  outline: NumberOutline
  outlineHex: string
}

function Letters({ font, text, box, number }: { font: Lettering | null | undefined; text: string; box: ArtBox; number?: JerseyLook }) {
  if (font === undefined) return null // a moment; better than letters that change shape
  if (!font) return <text x={box.cx} y={box.top + box.h / 2} dominantBaseline="central" fontSize={plainSize(text, box)}>{text}</text>
  const t = placeText(font, text, box, number && { kind: number.outline, print: number.print })
  const letters = t && <g transform={`translate(${t.x} ${t.y}) scale(${t.scaleX} ${t.scaleY})`}>{t.glyphs.map((g, i) => <path key={i} d={g.d} transform={`translate(${g.x} 0)`} />)}</g>
  if (!t?.outline || !number) return letters
  return <><path d={t.outline} transform={`translate(${t.x} ${t.y})`} {...(number.outline === 'second' && { fill: safeHex(number.outlineHex, '#111111') })} />{letters}</>
}

/** One side of the shirt, drawn. */
export function JerseySide({ side, look, name, number, className }: {
  side: 'front' | 'back'
  look: JerseyLook
  name: string | null
  number: string | null
  className?: string
}) {
  const clip = useId()
  const shirt = safeHex(look.shirtHex, '#e5e7eb')
  const print = safeHex(look.printHex, '#111111')
  const ink = shirtInk(shirt)
  const font = useLettering(look.lettering)
  const at = artLayout({ logoSpot: look.logoSpot, hasLogo: !!(look.logoUrl || look.logoUndrawn), hasName: look.backName, print: look.print })
  const box = at.logo
  const parts = side === 'front'
    ? [look.logoUrl || look.logoUndrawn ? 'the logo' : null, look.frontNumber && number ? `number ${number}` : null]
    : [look.backName && name ? name : null, look.backNumber && number ? `number ${number}` : null]
  const says = parts.filter(Boolean).join(' and ')

  return (
    <svg
      viewBox={`0 0 ${SHIRT_W} ${SHIRT_H}`}
      role="img"
      aria-label={`${side === 'front' ? 'Front' : 'Back'} of the shirt${says ? ` with ${says}` : ''}`}
      className={className}
    >
      <defs><clipPath id={clip}><path d={SHIRT[side]} /></clipPath></defs>
      <path d={SHIRT[side]} fill={shirt} stroke={ink.outline} strokeWidth={2} strokeLinejoin="round" />
      <path d={side === 'front' ? SHIRT.frontCollar : SHIRT.backCollar} fill={ink.line} fillOpacity={0.14} />
      <path d={SHIRT.seams} fill="none" stroke={ink.line} strokeOpacity={ink.lineOpacity} strokeWidth={2} />
      <path d={SHIRT.hems} fill="none" stroke={ink.line} strokeOpacity={ink.lineOpacity} strokeWidth={2} strokeDasharray="4 3" />
      <g clipPath={`url(#${clip})`}>
        <path d={SHIRT.folds} fill="none" stroke="#000" strokeOpacity={0.05} strokeWidth={7} strokeLinecap="round" />
        <g fill={print} fontFamily={JERSEY_LETTERING} fontWeight={900} textAnchor="middle">
          {side === 'front' && box && look.logoUrl && (
            <image
              href={look.logoUrl}
              x={box.cx - box.w / 2} y={box.top} width={box.w} height={box.h}
              preserveAspectRatio="xMidYMid meet"
            />
          )}
          {side === 'front' && box && !look.logoUrl && look.logoUndrawn && (
            <>
              <rect x={box.cx - box.w / 2} y={box.top} width={box.w} height={box.h} rx={6} fill="none" stroke={print} strokeWidth={2} strokeDasharray="6 5" />
              <text x={box.cx} y={box.top + box.h / 2} dominantBaseline="central" fontSize={box.w / 5}>LOGO</text>
            </>
          )}
          {side === 'front' && look.frontNumber && number && (
            <Letters font={font} text={number} box={at.frontNumber} number={look} />
          )}
          {side === 'back' && look.backName && name && (
            <Letters font={font} text={name} box={at.name} />
          )}
          {side === 'back' && look.backNumber && number && (
            <Letters font={font} text={number} box={at.backNumber} number={look} />
          )}
        </g>
      </g>
    </svg>
  )
}

/** Front and back side by side. */
export function JerseyPreview(props: { look: JerseyLook; name: string | null; number: string | null; className?: string }) {
  return (
    <div className={`grid grid-cols-2 gap-2 ${props.className ?? ''}`}>
      {(['front', 'back'] as const).map((side) => (
        <figure key={side} className="min-w-0">
          <JerseySide side={side} look={props.look} name={props.name} number={props.number} className="w-full h-auto" />
          <figcaption className="text-center text-xs text-gray-500">{side === 'front' ? 'Front' : 'Back'}</figcaption>
        </figure>
      ))}
    </div>
  )
}
