'use client'

import { useRouter } from 'next/navigation'
import { ShowCardPrompt } from './show-card-prompt'
import { ShareCardButton } from './share-card-button'

/**
 * The card page's share controls. The owner gets "Share card" (the card as a
 * picture for the share sheet). An owner whose card is off is told the link
 * only opens for signed-in members, with the one-tap switch to change that.
 */
export function CardShareBar({ userId, name, isOwner, isPublic }: {
  userId: string; name: string; isOwner: boolean; isPublic: boolean
}) {
  const router = useRouter()
  if (!isOwner) return null
  return (
    <div className="mt-4 space-y-3">
      <ShareCardButton cardHref={`/players/${userId}/card`} name={name} />
      {!isPublic && (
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
