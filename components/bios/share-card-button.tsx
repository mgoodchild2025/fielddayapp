'use client'

import { useState, useSyncExternalStore } from 'react'
import { toast } from 'sonner'
import { Share2, Download } from 'lucide-react'
import { shareImage } from '@/lib/share-image'

const noSubscribe = () => () => {}

/**
 * "Share card": the player's own card as a 1080×1350 picture
 * (`<cardHref>/image`), handed to the phone's share sheet (Instagram,
 * Messages, Save Image), or downloaded where the browser can't share files.
 * On the card page and the dashboard's My card strip.
 */
export function ShareCardButton({ cardHref, name, className = '' }: { cardHref: string; name: string; className?: string }) {
  const [busy, setBusy] = useState(false)
  // Browser-only: the server renders "Share card" too, so the HTML matches on phones.
  const canShareFiles = useSyncExternalStore(noSubscribe, () => typeof navigator.canShare === 'function', () => true)
  const fileName = `${name.replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '').toLowerCase() || 'player'}-card.png`

  async function share() {
    setBusy(true)
    try {
      await shareImage(`${cardHref}/image`, fileName, `${name} — player card`, 'Card downloaded')
    } catch {
      toast.error("Couldn't make your card picture. Try again in a moment.")
    } finally {
      setBusy(false)
    }
  }

  return (
    <button
      type="button"
      onClick={share}
      disabled={busy}
      className={`press flex w-full items-center justify-center gap-2 min-h-11 rounded-lg bg-brand-primary text-on-brand text-sm font-semibold disabled:opacity-60 ${className}`}
    >
      {canShareFiles ? <Share2 className="w-4 h-4" aria-hidden /> : <Download className="w-4 h-4" aria-hidden />}
      {busy ? 'Getting it ready…' : canShareFiles ? 'Share card' : 'Download card'}
    </button>
  )
}
