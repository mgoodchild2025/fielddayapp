import type { LucideIcon } from 'lucide-react'

/**
 * A line icon that sits in a run of text the way an emoji did: it takes the
 * text's size and colour. Decorative, so the words beside it must say it.
 * `alone` when nothing follows it.
 */
export function InlineIcon({ icon: Icon, alone = false, className = '' }: { icon: LucideIcon; alone?: boolean; className?: string }) {
  return <Icon aria-hidden="true" className={`inline-block h-[1.1em] w-[1.1em] shrink-0 align-[-0.15em] ${alone ? '' : 'mr-[0.35em]'} ${className}`} />
}
