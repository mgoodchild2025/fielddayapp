import type { Metadata, Viewport } from 'next'
import { ScoreboardApp } from '@/components/scoreboard/scoreboard-app'
import { loadAttached } from '@/lib/scoreboard-attached'

// Free standalone scoreboard — no login, works on every host (apex and org
// sites), installable as its own PWA, offline once visited. Canonical points
// at the apex so org-host copies never register as duplicate content.
//
// On an org host, ?game=<id> attaches the board to a real game: team names,
// colours, and scoring mode prefill, and captains/admins can save the result
// through the normal score pipeline (submitScore / adminSetScore).

export const metadata: Metadata = {
  title: 'Free Scoreboard App — Fieldday',
  description:
    'A free scoreboard for volleyball, basketball, and any court sport. Tap to score, swipe down to undo, set-by-set tracking. Works offline — add it to your home screen.',
  alternates: { canonical: 'https://fielddayapp.ca/scoreboard' },
  manifest: '/scoreboard/manifest',
  appleWebApp: { capable: true, statusBarStyle: 'black-translucent', title: 'Scoreboard' },
  // iOS ignores manifest icons — Add to Home Screen reads apple-touch-icon.
  icons: { apple: [{ url: '/scoreboard-icon-512.png', sizes: '512x512', type: 'image/png' }] },
  openGraph: {
    title: 'Free Scoreboard App — Fieldday',
    description: 'Tap to score, swipe down to undo, works offline. Free from Fieldday.',
    images: [{ url: '/opengraph-image.png', width: 1200, height: 630 }],
  },
}

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  // Zoom stays allowed (WCAG 1.4.4): the scoring panels are touch-action:none,
  // so a pinch there can't zoom the board — only the menu/sheet text zooms.
  themeColor: '#0B1210',
  // Fullscreen landscape board: keep it inside the safe area (no notch
  // under the score panels) rather than inheriting the app's "cover".
  viewportFit: 'auto',
}

const JSON_LD = {
  '@context': 'https://schema.org',
  '@type': 'WebApplication',
  name: 'Fieldday Scoreboard',
  url: 'https://fielddayapp.ca/scoreboard',
  applicationCategory: 'SportsApplication',
  operatingSystem: 'Any',
  description:
    'A free web scoreboard for volleyball, basketball, and any court sport. Tap to score, swipe down to undo, set-by-set tracking, works offline.',
  offers: { '@type': 'Offer', price: 0, priceCurrency: 'CAD' },
  publisher: { '@type': 'Organization', name: 'Fieldday Sports Technology Inc.', url: 'https://fielddayapp.ca' },
}

export default async function ScoreboardPage({ searchParams }: { searchParams: Promise<{ game?: string; match?: string }> }) {
  const { game, match } = await searchParams
  const attached = await loadAttached({ game, match })

  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(JSON_LD) }} />
      <ScoreboardApp attached={attached} />
    </>
  )
}
