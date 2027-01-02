'use client'

import Link from 'next/link'

export function StickyRegisterBar({
  href,
  label,
  price,
  note,
}: {
  href: string
  label: string
  price?: string | null
  /** Currency and tax, e.g. "CAD · incl. HST 13%". */
  note?: string | null
}) {
  return (
    // data-above-tab-bar: when the logged-in tab bar is also on screen,
    // globals.css stacks this bar directly above it (both are pinned to the
    // bottom; without that the tab bar covered the Register button).
    <div data-above-tab-bar="" className="fd-bar-light fd-register-bar md:hidden fixed bottom-0 inset-x-0 z-50">
      <div className="fd-register-bar__inner flex items-center gap-4 px-4 pt-3 max-w-3xl mx-auto">
        {price && (
          <div className="flex-1 min-w-0">
            <p className="text-base font-bold leading-tight text-gray-900">{price}</p>
            {note && <p className="text-xs leading-tight text-gray-600">{note}</p>}
          </div>
        )}
        <Link
          href={href}
          className="press shrink-0 px-5 py-2.5 rounded-md font-bold text-sm text-white tracking-wide uppercase hover:opacity-90"
          style={{
            backgroundColor: 'var(--brand-primary)',
            fontFamily: 'var(--brand-heading-font)',
          }}
        >
          {label}
        </Link>
      </div>
    </div>
  )
}
