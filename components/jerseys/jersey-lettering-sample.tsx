'use client'

import { useLettering } from '@/components/jerseys/use-lettering'
import { setText, type LetteringId } from '@/lib/jersey-lettering'

/** A few words in one lettering style, filling its box. */
export function LetteringSample({ id, text, className }: { id: LetteringId; text: string; className?: string }) {
  const font = useLettering(id)
  const set = font ? setText(font, text, 26, 196) : null
  return (
    <svg viewBox="0 0 200 44" aria-hidden="true" className={`overflow-visible ${className ?? ''}`} fill="currentColor">
      {set && (
        <g transform={`translate(${(200 - set.width) / 2} ${27 + set.height / 2}) scale(${set.scaleX} ${set.scaleY})`}>
          {set.glyphs.map((g, i) => <path key={i} d={g.d} transform={`translate(${g.x} 0)`} />)}
        </g>
      )}
    </svg>
  )
}
