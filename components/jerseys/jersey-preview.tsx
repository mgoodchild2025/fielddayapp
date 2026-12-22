import { useId } from 'react'
import { BACK_NAME, BACK_NUMBER, frontNumber, LOGO_BOX, nameSize, safeHex, SHIRT, SHIRT_H, SHIRT_W, shirtInk } from '@/lib/jersey-art'
import type { LogoSpot } from '@/lib/jersey'

const LETTERING = "'Arial Black', 'Helvetica Neue', 'HelveticaNeue-CondensedBlack', Arial, sans-serif"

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
}

/** One side of the shirt, drawn. Works in server and client components. */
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
  const box = look.logoSpot ? LOGO_BOX[look.logoSpot] : null
  const front = frontNumber(look.logoSpot)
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
        <g fill={print} fontFamily={LETTERING} fontWeight={900} textAnchor="middle">
          {side === 'front' && box && look.logoUrl && (
            <image
              href={look.logoUrl}
              x={box.cx - box.w / 2} y={box.cy - box.h / 2} width={box.w} height={box.h}
              preserveAspectRatio="xMidYMid meet"
            />
          )}
          {side === 'front' && box && !look.logoUrl && look.logoUndrawn && (
            <>
              <rect x={box.cx - box.w / 2} y={box.cy - box.h / 2} width={box.w} height={box.h} rx={6} fill="none" stroke={print} strokeWidth={2} strokeDasharray="6 5" />
              <text x={box.cx} y={box.cy} dominantBaseline="central" fontSize={box.w > 100 ? 22 : 13}>LOGO</text>
            </>
          )}
          {side === 'front' && look.frontNumber && number && (
            <text x={200} y={front.y} dominantBaseline="central" fontSize={front.size}>{number}</text>
          )}
          {side === 'back' && look.backName && name && (
            <text x={200} y={BACK_NAME.y} dominantBaseline="central" fontSize={nameSize(name)}>{name}</text>
          )}
          {side === 'back' && look.backNumber && number && (
            <text x={200} y={BACK_NUMBER.y} dominantBaseline="central" fontSize={BACK_NUMBER.size}>{number}</text>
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
