'use client'

import { useState } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import type { JerseyLook } from '@/components/jerseys/jersey-preview'
import { JerseyView } from '@/components/jerseys/jersey-view'
import type { JerseyLine } from '@/lib/jersey'

/** The shirts, one at a time: flip through the whole team. */
export function JerseyGallery({ look, lines, startAt }: { look: JerseyLook; lines: JerseyLine[]; startAt?: string }) {
  const [id, setId] = useState(startAt ?? null)
  const at = Math.max(0, lines.findIndex((l) => l.id === id))
  const line = lines[at] ?? null
  const step = (by: number) => setId(lines[(at + by + lines.length) % lines.length].id)
  const arrow = 'press inline-flex min-h-11 min-w-11 items-center justify-center rounded-full border bg-white text-gray-700 hover:bg-gray-50'
  return (
    <div>
      <JerseyView look={look} name={line ? line.printName : 'NAME'} number={line ? line.number : '12'} />
      {lines.length > 1 && line && (
        <div className="mt-2 flex items-center justify-between gap-2">
          <button type="button" onClick={() => step(-1)} aria-label="Previous shirt" className={arrow}><ChevronLeft className="h-5 w-5" /></button>
          <p aria-live="polite" className="min-w-0 text-center text-sm">
            <span className="block truncate font-medium">{line.label}</span>
            <span className="text-xs text-gray-500">{at + 1} of {lines.length}{line.size ? ` · ${line.size}` : ''}</span>
          </p>
          <button type="button" onClick={() => step(1)} aria-label="Next shirt" className={arrow}><ChevronRight className="h-5 w-5" /></button>
        </div>
      )}
      <p className="mt-2 text-center text-xs text-gray-500">The real shirt’s lettering and shades may look a little different.</p>
    </div>
  )
}
