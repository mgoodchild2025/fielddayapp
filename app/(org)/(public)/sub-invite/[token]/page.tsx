import { Ban, CirclePause, SearchX, Timer } from 'lucide-react'
import { InlineIcon } from '@/components/ui/inline-icon'
import { headers } from 'next/headers'
import { getCurrentOrg } from '@/lib/tenant'
import { createServerClient } from '@/lib/supabase/server'
import { createServiceRoleClient } from '@/lib/supabase/service'
import { OrgNav } from '@/components/layout/org-nav'
import { Footer } from '@/components/layout/footer'
import { GameSubClient } from '@/components/schedule/game-sub-client'
import { getGameSubInviteDetails } from '@/actions/game-subs'
import { formatGameTime } from '@/lib/format-time'
import Link from 'next/link'
import { ExhibitionBadge } from '@/components/schedule/game-kind-badge'
import type { Metadata } from 'next'

export const metadata: Metadata = { title: 'Sub invite' }

export default async function SubInvitePage({
  params,
}: {
  params: Promise<{ token: string }>
}) {
  const { token } = await params
  const headersList = await headers()
  const org = await getCurrentOrg(headersList)
  const db = createServiceRoleClient()

  const [invite, { data: branding }, supabase] = await Promise.all([
    getGameSubInviteDetails(token),

    db.from('org_branding').select('logo_url, timezone').eq('organization_id', org.id).single(),
    createServerClient(),
  ])

  const logoUrl  = (branding as { logo_url?: string | null } | null)?.logo_url ?? null
  const timezone = (branding as { timezone?: string | null } | null)?.timezone ?? 'America/Toronto'

  // ── Not found ─────────────────────────────────────────────────────────────
  if (!invite) {
    return (
      <div className="min-h-dvh" style={{ backgroundColor: 'var(--brand-bg)' }}>
        <OrgNav org={org} logoUrl={logoUrl} />
        <main id="main" tabIndex={-1} className="flex-1 flex flex-col focus:outline-none">
        <div className="max-w-md mx-auto px-4 py-16 text-center space-y-3">
          <p className="text-4xl"><InlineIcon icon={SearchX} alone className="text-gray-400" /></p>
          <p className="text-2xl font-bold">Invite Not Found</p>
          <p className="text-gray-500 text-sm">This invitation link is invalid or has expired. Ask whoever sent it for a new one.</p>
          <div className="pt-3 flex flex-wrap items-center justify-center gap-2">
            <Link href="/events" className="press inline-flex items-center justify-center min-h-11 px-5 rounded-lg font-semibold text-sm bg-brand-primary text-on-brand">Browse events</Link>
            <Link href="/" className="press inline-flex items-center justify-center min-h-11 px-4 text-sm font-medium text-gray-600 hover:text-gray-900">Home</Link>
          </div>
        </div>
        </main>
        <Footer org={org} />
      </div>
    )
  }

  // ── Expired ───────────────────────────────────────────────────────────────
  if (new Date(invite.expiresAt) < new Date()) {
    return (
      <div className="min-h-dvh" style={{ backgroundColor: 'var(--brand-bg)' }}>
        <OrgNav org={org} logoUrl={logoUrl} />
        <main id="main" tabIndex={-1} className="flex-1 flex flex-col focus:outline-none">
        <div className="max-w-md mx-auto px-4 py-16 text-center space-y-3">
          <p className="text-4xl"><InlineIcon icon={Timer} alone className="text-gray-400" /></p>
          <p className="text-2xl font-bold">Invite Expired</p>
          <p className="text-gray-500 text-sm">This sub invite has expired. Ask your captain for a new one.</p>
          <div className="pt-3 flex flex-wrap items-center justify-center gap-2">
            <Link href="/events" className="press inline-flex items-center justify-center min-h-11 px-5 rounded-lg font-semibold text-sm bg-brand-primary text-on-brand">Browse events</Link>
            <Link href="/" className="press inline-flex items-center justify-center min-h-11 px-4 text-sm font-medium text-gray-600 hover:text-gray-900">Home</Link>
          </div>
        </div>
        </main>
        <Footer org={org} />
      </div>
    )
  }

  const { date: gameDate, time: gameTime } = formatGameTime(invite.scheduledAt, timezone)

  // ── Game called off ───────────────────────────────────────────────────────
  // The invite link outlives the game's status; don't offer Accept for a game
  // that isn't happening.
  if (invite.gameStatus === 'cancelled' || invite.gameStatus === 'postponed') {
    const cancelled = invite.gameStatus === 'cancelled'
    return (
      <div className="min-h-dvh" style={{ backgroundColor: 'var(--brand-bg)' }}>
        <OrgNav org={org} logoUrl={logoUrl} />
        <main id="main" tabIndex={-1} className="flex-1 flex flex-col focus:outline-none">
        <div className="max-w-md mx-auto px-4 py-16 text-center space-y-3">
          <p className="text-4xl">{cancelled ? <InlineIcon icon={Ban} alone className="text-red-500" /> : <InlineIcon icon={CirclePause} alone className="text-amber-500" />}</p>
          <p className="text-2xl font-bold">Game {cancelled ? 'Cancelled' : 'Postponed'}</p>
          <p className="text-gray-500 text-sm">
            {invite.teamName}{invite.opponentName ? ` vs ${invite.opponentName}` : ''} on {gameDate} {cancelled ? 'was cancelled, so no sub is needed.' : 'was postponed. Your captain will send a new invite once it’s rescheduled.'}
          </p>
          <div className="pt-3 flex flex-wrap items-center justify-center gap-2">
            <Link href={invite.leagueSlug ? `/events/${invite.leagueSlug}` : '/events'} className="press inline-flex items-center justify-center min-h-11 px-5 rounded-lg font-semibold text-sm bg-brand-primary text-on-brand">{invite.leagueSlug ? 'See the event' : 'Browse events'}</Link>
            <Link href="/" className="press inline-flex items-center justify-center min-h-11 px-4 text-sm font-medium text-gray-600 hover:text-gray-900">Home</Link>
          </div>
        </div>
        </main>
        <Footer org={org} />
      </div>
    )
  }

  // ── Not logged in ─────────────────────────────────────────────────────────
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) {
    const returnPath = `/sub-invite/${token}`
    const teamColor  = invite.teamColor ?? '#6b7280'

    return (
      <div className="min-h-dvh" style={{ backgroundColor: 'var(--brand-bg)' }}>
        <OrgNav org={org} logoUrl={logoUrl} />
        <main id="main" tabIndex={-1} className="flex-1 flex flex-col focus:outline-none">
        <div className="max-w-md mx-auto px-4 py-12">
          <div className="bg-white rounded-2xl border shadow-sm overflow-hidden">
            <div className="h-1.5" style={{ backgroundColor: teamColor }} />
            <div className="px-6 py-8 text-center space-y-1">
              {invite.teamLogoUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={invite.teamLogoUrl} alt=""
                  className="mx-auto w-16 h-16 rounded-full object-cover border border-gray-100 mb-4" />
              ) : (
                <div
                  className="mx-auto w-16 h-16 rounded-full flex items-center justify-center text-2xl font-bold text-white mb-4"
                  style={{ backgroundColor: teamColor }}
                >
                  {invite.teamName.charAt(0).toUpperCase()}
                </div>
              )}
              <p className="text-xs font-semibold text-gray-500 uppercase tracking-wide">{org.name}</p>
              <h1 className="text-xl font-bold text-gray-900">Sub Invite — {invite.teamName}</h1>
              {invite.opponentName && (
                <p className="text-sm text-gray-500">
                  vs {invite.opponentName}
                  <ExhibitionBadge isExhibition={invite.isExhibition} className="ml-1.5 align-middle" />
                </p>
              )}
              <p className="text-sm text-gray-500 mt-1">{gameDate} · {gameTime}{invite.court ? ` · ${invite.court}` : ''}</p>
              {invite.leagueName && <p className="text-xs text-gray-500">{invite.leagueName}</p>}
            </div>

            <div className="px-6 pb-8 space-y-3">
              <p className="text-center text-sm text-gray-500">Sign in to accept or decline this invite.</p>
              <Link
                href={`/login?redirect=${encodeURIComponent(returnPath)}`}
                className="block w-full py-3 rounded-lg font-bold text-white text-sm text-center transition-opacity hover:opacity-90 active:opacity-75"
                style={{ backgroundColor: 'var(--brand-primary)' }}
              >
                Sign in to respond
              </Link>
              <Link
                href={`/register?redirect=${encodeURIComponent(returnPath)}`}
                className="block w-full py-2.5 rounded-lg font-semibold text-sm text-center border border-gray-200 text-gray-600 hover:bg-gray-50 transition-colors"
              >
                Create account
              </Link>
              <p className="text-center text-xs text-gray-500">
                You need an account to respond to this invitation.
              </p>
            </div>
          </div>
        </div>
        </main>
        <Footer org={org} />
      </div>
    )
  }

  // ── Logged in — check for existing waiver signature ───────────────────────
  const [existingSigRes, waiverRes] = await Promise.all([

    // limit(1): a returning player has several signatures, and maybeSingle()
    // errors (→ null) on more than one row — so repeat subs re-signed every time.
    db.from('waiver_signatures')
      .select('id')
      .eq('organization_id', org.id)
      .eq('user_id', user.id)
      .limit(1)
      .maybeSingle(),
    // Fetch the org's active waiver (if any)

    db.from('waivers')
      .select('id, title, content')
      .eq('organization_id', org.id)
      .eq('is_active', true)
      .maybeSingle(),
  ])

  const hasExistingWaiver = !!existingSigRes.data

  const waiver = (waiverRes.data as { id: string; title: string; content: string } | null) ?? null

  return (
    <div className="min-h-dvh" style={{ backgroundColor: 'var(--brand-bg)' }}>
      <OrgNav org={org} logoUrl={logoUrl} />
      <main id="main" tabIndex={-1} className="flex-1 flex flex-col focus:outline-none">
      <div className="max-w-md mx-auto px-4 py-10">
        <GameSubClient
          token={token}
          invite={invite}
          gameDate={gameDate}
          gameTime={gameTime}
          waiver={waiver}
          hasExistingWaiver={hasExistingWaiver}
        />
      </div>
      </main>
      <Footer org={org} />
    </div>
  )
}
