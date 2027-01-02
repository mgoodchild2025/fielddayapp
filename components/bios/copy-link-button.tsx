'use client'

import { Link2 } from 'lucide-react'
import { InlineIcon } from '@/components/ui/inline-icon'
import { useState } from 'react'
import { announce } from '@/lib/announce'

/**
 * Copies a card's link — the "share my card" link. With `href` (a path on
 * this site) it copies that page's full address; without, the current page's.
 * `variant="text"` is the small header link on the dashboard's My card strip.
 */
export function CopyLinkButton({ href, variant = 'button' }: { href?: string; variant?: 'button' | 'text' }) {
  const [copied, setCopied] = useState(false)
  return (
    <button
      type="button"
      onClick={() => {
        const url = href ? new URL(href, window.location.origin).href : window.location.href
        navigator.clipboard.writeText(url).then(() => {
          setCopied(true)
          announce('Link copied')
          setTimeout(() => setCopied(false), 2000)
        }).catch(() => {})
      }}
      className={variant === 'text'
        ? 'inline-flex items-center min-h-10 -my-3 text-xs font-medium text-gray-600 hover:text-gray-800'
        : 'rounded-md border px-3 py-1.5 text-sm font-medium text-gray-600 hover:bg-gray-50'}
    >
      {copied
        ? <span key="copied" className="fd-fade-in">✓ Link copied</span>
        : variant === 'text' ? 'Copy link' : <><InlineIcon icon={Link2} />Copy link</>}
    </button>
  )
}
