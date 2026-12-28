'use client'

import { useEffect, useState } from 'react'
import type { Lettering, LetteringId } from '@/lib/jersey-lettering'

const got = new Map<LetteringId, Lettering>()
const loading = new Map<LetteringId, Promise<Lettering | null>>()

function load(id: LetteringId): Promise<Lettering | null> {
  let p = loading.get(id)
  if (!p) {
    p = fetch(`/api/jerseys/lettering/${id}`).then(async (r) => {
      if (!r.ok) return null
      const f = (await r.json()) as Lettering
      got.set(id, f)
      return f
    }).catch(() => null)
    loading.set(id, p)
    // A dropped connection isn't remembered: the next look tries again.
    void p.then((f) => { if (!f) loading.delete(id) })
  }
  return p
}

/** A style's outlines: undefined while they load, null when they can't be had. */
export function useLettering(id: LetteringId): Lettering | null | undefined {
  // The page is drawn on the server without them, so the first drawing here must match.
  const [state, setState] = useState<{ id: LetteringId; font: Lettering | null } | null>(null)
  useEffect(() => {
    let gone = false
    void load(id).then((font) => { if (!gone) setState({ id, font }) })
    return () => { gone = true }
  }, [id])
  return state?.id === id ? state.font : state ? got.get(id) : undefined
}
