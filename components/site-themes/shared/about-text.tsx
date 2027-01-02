'use client'

import { useId, useState } from 'react'
import { splitAbout } from '@/lib/home-page'

/** The About text, folded after its first paragraph when it's long. All of it is in the page for search engines. */
export function AboutText({ body }: { body: string }) {
  const [open, setOpen] = useState(false)
  const id = useId()
  const { lead, rest } = splitAbout(body)
  return (
    <div className="text-gray-600 leading-relaxed text-base">
      <p className="whitespace-pre-wrap">{lead}</p>
      {rest && (
        <>
          <p id={id} hidden={!open} className="mt-6 whitespace-pre-wrap fd-fade-in">{rest}</p>
          <button
            type="button" aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)}
            className="press mt-2 inline-flex items-center min-h-10 text-sm font-semibold text-brand-ink hover:underline"
          >
            {open ? 'Show less' : 'Read more'}
          </button>
        </>
      )}
    </div>
  )
}
