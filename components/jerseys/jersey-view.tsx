'use client'

import { useState } from 'react'
import { Rotate3d } from 'lucide-react'
import { Jersey3D } from '@/components/jerseys/jersey-3d'
import { JerseyPreview, type JerseyLook } from '@/components/jerseys/jersey-preview'

/** The shirt, flat (front and back) or in 3D. The 3D parts load only when asked for. */
export function JerseyView({ look, name, number, className }: { look: JerseyLook; name: string | null; number: string | null; className?: string }) {
  const [mode, setMode] = useState<'flat' | '3d' | 'none'>('flat')
  return (
    <div className={className}>
      {mode === '3d'
        ? <Jersey3D look={look} name={name} number={number} onFail={() => setMode('none')} />
        : <JerseyPreview look={look} name={name} number={number} />}
      {mode === 'none'
        ? <p role="status" className="mt-2 text-center text-xs text-gray-500">The 3D view isn’t available on this device right now.</p>
        : (
          <div className="mt-2 text-center">
            <button type="button" onClick={() => setMode(mode === '3d' ? 'flat' : '3d')} className="press inline-flex min-h-10 items-center gap-1.5 rounded-md px-3 text-sm font-medium text-brand-ink hover:bg-gray-50">
              {mode === '3d' ? 'Show it flat' : <><Rotate3d className="h-4 w-4" aria-hidden="true" /> See it in 3D</>}
            </button>
          </div>
        )}
    </div>
  )
}
