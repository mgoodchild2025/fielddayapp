'use client'

import { useState, useSyncExternalStore } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { Share2, Download } from 'lucide-react'
import { shareImage } from '@/lib/share-image'
import { ShowCardPrompt } from './show-card-prompt'

const noSubscribe = () => () => {}

/**
 * The card page's share controls. The owner gets "Share card": the card as a
 * 1080×1350 picture handed to the share sheet (Instagram, Messages, Save
 * Image), or downloaded where the browser can't share files. An owner whose card is off is told the link only opens for
 * signed-in members, with the one-tap switch to change that.
 */
export function CardShareBar({ userId, name, isOwner, isPublic }: {
  userId: string; name: string; isOwner: boolean; isPublic: boolean
}) {
  const router = useRouter()
  const [busy, setBusy] = useState(false)
  const canShareFiles = useSyncExternalStore(noSubscribe, () => typeof navigator.canShare === 'function', () => true)
  const fileName = `${name.replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '').toLowerCase() || 'player'}-card.png`

  async function share() {
    setBusy(true)
    try {
      await shareImage(`/players/${userId}/card/image`, fileName, `${name} — player card`, 'Card downloaded')
    } catch {
      toast.error("Couldn't make your card picture. Try again in a moment.")
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="mt-4 space-y-3 empty:hidden">
      {isOwner && (
        <button
          type="button"
          onClick={share}
          disabled={busy}
          className="press flex w-full items-center justify-center gap-2 min-h-11 rounded-lg bg-brand-primary text-on-brand text-sm font-semibold disabled:opacity-60"
        >
          {canShareFiles ? <Share2 className="w-4 h-4" aria-hidden /> : <Download className="w-4 h-4" aria-hidden />}
          {busy ? 'Getting it ready…' : canShareFiles ? 'Share card' : 'Download card'}
        </button>
      )}
      {isOwner && !isPublic && (
        <div className="space-y-2">
          <p className="text-xs text-gray-600">
            Your card&rsquo;s link only opens for people signed in here. The picture can go anywhere.
          </p>
          <ShowCardPrompt onShown={() => router.refresh()} />
        </div>
      )}
    </div>
  )
}
