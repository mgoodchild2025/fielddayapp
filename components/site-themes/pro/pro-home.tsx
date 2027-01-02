import Image from 'next/image'
import Link from 'next/link'
import { OrgNav } from '@/components/layout/org-nav'
import { Footer } from '@/components/layout/footer'
import { EventAvatar } from '@/components/ui/event-avatar'
import { HeroSocialLinks } from '@/components/ui/social-links'
import type { OrgContext } from '@/lib/tenant'
import { HeroPhoto } from '@/components/site-themes/shared/hero-photo'
import { formatEventPrice } from '@/lib/event-price'
import { UpcomingEventsSection } from '@/components/site-themes/shared/upcoming-events-section'
import { ExhibitionBadge } from '@/components/schedule/game-kind-badge'
import { canOptimizeImage } from '@/lib/image-src'
import { safeHttpUrl } from '@/lib/safe-url'

type League = {
  id: string; name: string; slug: string; event_type: string | null; status: string
  sport: string | null; logo_url: string | null
  season_start_date: string | null; date_line?: string | null; price_cents: number; drop_in_price_cents: number | null; currency: string | null
  max_teams: number | null; payment_mode: string | null; skill_level: string | null
  days_of_week: string[] | null; game_start_time: string | null; game_end_time: string | null
  registration_opens_at?: string | null; teaser_text?: string | null; featured?: boolean | null
}

function fmtTimePro(t: string): string {
  const [h, m] = t.split(':').map(Number)
  const period = h >= 12 ? 'PM' : 'AM'
  const hr = h % 12 || 12
  return `${hr}${m ? `:${String(m).padStart(2, '0')}` : ''} ${period}`
}
function timeRangePro(s: string | null, e: string | null): string | null {
  if (!s && !e) return null
  if (s && e) return `${fmtTimePro(s)} – ${fmtTimePro(e)}`
  return s ? fmtTimePro(s) : fmtTimePro(e!)
}

type RecentResult = {
  id: string; home_score: number | null; away_score: number | null
  home_team_name: string; away_team_name: string
  league_name: string | null; scheduled_at: string
  /** Played and scored but excluded from the standings. */
  is_exhibition?: boolean
}
type Sponsor = { id: string; name: string; logo_url: string | null; website_url: string | null; tier: string }
type StaffMember = { id: string; name: string; role: string | null; bio: string | null; avatar_url: string | null }

interface Branding {
  tagline: string | null
  hero_image_url: string | null
  logo_url: string | null
  contact_email?: string | null
  social_instagram?: string | null
  social_facebook?: string | null
  social_x?: string | null
  social_tiktok?: string | null
  social_youtube?: string | null
}

const DEFAULT_SECTION_ORDER = ['results', 'events', 'staff', 'sponsors']
const TIER_ORDER = ['gold', 'silver', 'bronze', 'standard']

interface ProHomeProps {
  /** Schedule/standings need sign-in: visitors get a Sign in link instead. */
  signedIn?: boolean
  org: OrgContext & { name: string; slug: string }
  branding: Branding | null
  heroContent: { headline?: string; subheadline?: string; cta_label?: string; cta_href?: string }
  sponsors: Sponsor[]
  staff: StaffMember[]
  recentResults: RecentResult[]
  openEvents: League[]
  inSeasonEvents: League[]
  upcomingEvents: League[]
  timezone?: string
  spotsMap: Map<string, { filled: number; max: number | null; unit: 'team' | 'player' }>
  sectionLayout: { key: string; visible: boolean }[] | null
}

function SponsorLogo({ sponsor, size }: { sponsor: Sponsor; size: 'sm' | 'lg' }) {
  const el = sponsor.logo_url ? (
    <Image
      src={sponsor.logo_url} alt={sponsor.name}
      width={size === 'lg' ? 160 : 100} height={size === 'lg' ? 60 : 40}
      className={`${size === 'lg' ? 'max-h-14' : 'max-h-9'} w-auto object-contain opacity-60 hover:opacity-100 transition-opacity`}
      unoptimized={!canOptimizeImage(sponsor.logo_url)}
    />
  ) : (
    <span className={`font-semibold text-white/60 hover:text-white transition-colors ${size === 'lg' ? 'text-base' : 'text-sm'}`}>
      {sponsor.name}
    </span>
  )
  const site = safeHttpUrl(sponsor.website_url)
  return site
    ? <a href={site} target="_blank" rel="noopener noreferrer">{el}</a>
    : <div>{el}</div>
}

export function ProHome({ org, branding, heroContent, sponsors, staff, recentResults, openEvents, inSeasonEvents, upcomingEvents, timezone, spotsMap, sectionLayout, signedIn = false }: ProHomeProps) {
  const headline    = heroContent.headline    || org.name
  const subheadline = heroContent.subheadline || branding?.tagline || null
  const ctaLabel    = heroContent.cta_label   || 'Register'
  const ctaHref     = heroContent.cta_href    || '/events'

  const orderedKeys = (() => {
    if (!sectionLayout || sectionLayout.length === 0) return DEFAULT_SECTION_ORDER
    const visible = sectionLayout.filter(s => s.visible).map(s => s.key)
    for (const k of DEFAULT_SECTION_ORDER) {
      if (!sectionLayout.find(s => s.key === k)) visible.push(k)
    }
    return visible
  })()

  function renderSection(key: string) {
    switch (key) {
      case 'results':
        return recentResults.length > 0 ? (
          <section key="results" className="border-b" style={{ backgroundColor: 'var(--brand-secondary)' }}>
            <div className="max-w-5xl mx-auto px-6 py-4 overflow-x-auto">
              <div className="flex gap-4 min-w-max">
                {recentResults.map((r) => (
                  <div key={r.id} className="shrink-0 bg-white/5 rounded-lg px-4 py-3 text-white text-center min-w-[140px]">
                    {r.league_name && <p className="text-[10px] text-white/40 uppercase tracking-wider mb-1.5">{r.league_name}</p>}
                    {r.is_exhibition && <p className="mb-1.5"><ExhibitionBadge isExhibition /></p>}
                    <p className="text-xs text-white/60 truncate max-w-[120px] mx-auto">{r.home_team_name}</p>
                    <p className="text-2xl font-black my-1" style={{ fontFamily: 'var(--brand-heading-font)' }}>
                      {r.home_score ?? '—'} <span className="text-white/30 text-lg">·</span> {r.away_score ?? '—'}
                    </p>
                    <p className="text-xs text-white/60 truncate max-w-[120px] mx-auto">{r.away_team_name}</p>
                  </div>
                ))}
              </div>
            </div>
          </section>
        ) : null

      case 'events':
        return (openEvents.length > 0 || inSeasonEvents.length > 0 || upcomingEvents.length > 0) ? (
          <div key="events">
            <UpcomingEventsSection events={upcomingEvents} timezone={timezone} />
            {openEvents.length > 0 && (
              <section className="py-12">
                <div className="max-w-5xl mx-auto px-6">
                  <div className="flex items-baseline justify-between mb-5">
                    <h2 className="text-xl font-black uppercase tracking-wide" style={{ fontFamily: 'var(--brand-heading-font)' }}>
                      Open for Registration
                    </h2>
                    <Link href="/events" className="text-xs text-gray-400 hover:text-gray-600">All events →</Link>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                    {openEvents.map((league) => {
                      const spots = spotsMap.get(league.id)
                      const atCapacity = spots !== undefined && spots.max !== null && spots.filled >= spots.max
                      const spotsLeft = spots && spots.max !== null ? spots.max - spots.filled : null
                      const isLow = !atCapacity && spotsLeft !== null && spots !== undefined &&
                        (spotsLeft <= (spots.unit === 'team' ? 3 : 5) || (spots.max !== null && spots.filled / spots.max >= 0.8))
                      return (
                        <Link key={league.id} href={`/events/${league.slug}`}
                          className="group block rounded-xl border-l-4 bg-white border border-gray-100 hover:shadow-md transition-all p-5"
                          style={{ borderLeftColor: 'var(--brand-primary)' }}
                        >
                          <div className="flex items-center gap-3 mb-2">
                            <EventAvatar logoUrl={league.logo_url} name={league.name} sport={league.sport} size="sm" />
                            <h3 className="font-black text-base uppercase tracking-tight leading-tight" style={{ fontFamily: 'var(--brand-heading-font)' }}>
                              {league.name}
                            </h3>
                          </div>
                          <div className="flex items-center justify-between gap-2 text-xs text-gray-400">
                            <div className="flex items-center gap-2">
                              <span className="capitalize">{league.event_type ?? 'league'}</span>
                              {league.skill_level && <><span>·</span><span className="capitalize">{league.skill_level}</span></>}
                              {timeRangePro(league.game_start_time, league.game_end_time) && <><span>·</span><span>{timeRangePro(league.game_start_time, league.game_end_time)}</span></>}
                            </div>
                            {atCapacity
                              ? <span className="text-amber-600 font-medium">{spots?.unit === 'team' ? 'Teams Full' : 'Full'}</span>
                              : isLow
                                ? <span className="text-amber-500 font-medium">Only {spotsLeft} {spots?.unit} spot{spotsLeft !== 1 ? 's' : ''} left</span>
                                : null}
                          </div>
                          {league.date_line && <p className="text-xs text-gray-500 mt-1">{league.date_line}</p>}
                          <p className="mt-3 text-sm font-bold" style={{ color: 'var(--brand-primary-ink, var(--brand-primary))' }}>
                            {atCapacity
                              ? (spots?.unit === 'team' ? 'Join a team →' : 'Full')
                              : formatEventPrice(league)}
                          </p>
                        </Link>
                      )
                    })}
                  </div>
                </div>
              </section>
            )}
            {inSeasonEvents.length > 0 && (
              <section className="pb-12">
                <div className="max-w-5xl mx-auto px-6">
                  <h2 className="text-xl font-black uppercase tracking-wide mb-5" style={{ fontFamily: 'var(--brand-heading-font)' }}>
                    Active Leagues
                  </h2>
                  <div className="space-y-2">
                    {inSeasonEvents.map((league) => (
                      <Link key={league.id} href={`/events/${league.slug}?tab=standings`}
                        className="flex items-center justify-between bg-white border rounded-xl px-5 py-4 hover:shadow-sm transition-shadow"
                      >
                        <div className="flex items-center gap-3">
                          <EventAvatar logoUrl={league.logo_url} name={league.name} sport={league.sport} size="sm" />
                          <p className="font-bold text-sm uppercase tracking-tight" style={{ fontFamily: 'var(--brand-heading-font)' }}>{league.name}</p>
                        </div>
                        <span className="text-xs font-semibold px-2.5 py-1 rounded-full text-white" style={{ backgroundColor: 'var(--brand-primary)' }}>
                          Standings →
                        </span>
                      </Link>
                    ))}
                  </div>
                </div>
              </section>
            )}
          </div>
        ) : null

      case 'staff':
        return staff.length > 0 ? (
          <section key="staff" className="py-12" style={{ backgroundColor: 'var(--brand-bg)' }}>
            <div className="max-w-5xl mx-auto px-6">
              <h2 className="text-xl font-black uppercase tracking-wide mb-6" style={{ fontFamily: 'var(--brand-heading-font)' }}>
                The Team
              </h2>
              <div className="flex flex-wrap gap-4">
                {staff.map((member) => (
                  <div key={member.id} className="flex items-center gap-3 border rounded-xl px-4 py-3 bg-white">
                    <div className="shrink-0 w-9 h-9 rounded-full overflow-hidden" style={{ backgroundColor: 'var(--brand-secondary)' }}>
                      {member.avatar_url ? (
                        <Image src={member.avatar_url} alt={member.name} width={36} height={36} className="w-full h-full object-cover" unoptimized={!canOptimizeImage(member.avatar_url)} />
                      ) : (
                        <div className="w-full h-full flex items-center justify-center text-sm font-black text-white">
                          {member.name.charAt(0).toUpperCase()}
                        </div>
                      )}
                    </div>
                    <div>
                      <p className="font-bold text-sm uppercase tracking-tight leading-tight" style={{ fontFamily: 'var(--brand-heading-font)' }}>{member.name}</p>
                      {member.role && <p className="text-xs text-gray-500">{member.role}</p>}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </section>
        ) : null

      case 'sponsors': {
        if (sponsors.length === 0) return null
        const sorted = [...sponsors].sort((a, b) => TIER_ORDER.indexOf(a.tier) - TIER_ORDER.indexOf(b.tier))
        const gold = sorted.filter(s => s.tier === 'gold')
        const rest = sorted.filter(s => s.tier !== 'gold')
        return (
          <section key="sponsors" className="py-12" style={{ backgroundColor: 'var(--brand-secondary)' }}>
            <div className="max-w-5xl mx-auto px-6">
              <p className="text-xs font-semibold uppercase tracking-widest text-center text-white/40 mb-8">Partners & Sponsors</p>
              {gold.length > 0 && (
                <div className="mb-8">
                  <p className="text-xs text-center text-yellow-400/70 uppercase tracking-widest mb-4">Gold</p>
                  <div className="flex flex-wrap items-center justify-center gap-10">
                    {gold.map(s => <SponsorLogo key={s.id} sponsor={s} size="lg" />)}
                  </div>
                </div>
              )}
              {rest.length > 0 && (
                <div className="flex flex-wrap items-center justify-center gap-8">
                  {rest.map(s => <SponsorLogo key={s.id} sponsor={s} size="sm" />)}
                </div>
              )}
            </div>
          </section>
        )
      }

      default:
        return null
    }
  }

  const sections = orderedKeys.map(renderSection).filter(Boolean)
  const hasNoEvents = openEvents.length === 0 && inSeasonEvents.length === 0 && upcomingEvents.length === 0

  return (
    <div className="min-h-dvh flex flex-col" style={{ backgroundColor: 'var(--brand-bg)', color: 'var(--brand-text)' }}>
      <OrgNav org={org} logoUrl={branding?.logo_url ?? null} />

      {/* ── Dark dramatic hero (always first) ── */}
      <section className="relative py-20 sm:py-28 px-6 text-white overflow-hidden" style={{ backgroundColor: 'var(--brand-secondary)' }}>
        <HeroPhoto url={branding?.hero_image_url} />
        <div className="absolute left-0 top-0 bottom-0 w-1" style={{ backgroundColor: 'var(--brand-primary)' }} />
        <div className="relative max-w-4xl mx-auto flex flex-col sm:flex-row items-start gap-8">
          {branding?.logo_url && (
            <div className="shrink-0 w-16 h-16 sm:w-20 sm:h-20 rounded overflow-hidden opacity-90">
              <Image src={branding.logo_url} alt={org.name} width={80} height={80} className="w-full h-full object-contain" unoptimized={!canOptimizeImage(branding.logo_url)} />
            </div>
          )}
          <div>
            <h1 className="text-5xl sm:text-6xl font-black uppercase tracking-tight leading-none" style={{ fontFamily: 'var(--brand-heading-font)' }}>
              {headline}
            </h1>
            {subheadline && <p className="mt-3 text-white/60 text-base sm:text-lg max-w-xl">{subheadline}</p>}
            <div className="mt-6 flex flex-wrap gap-3">
              <Link href={ctaHref}
                className="px-6 py-2.5 rounded font-bold text-sm uppercase tracking-wide transition-opacity hover:opacity-90 active:opacity-75"
                style={{ backgroundColor: 'var(--brand-primary)', color: 'var(--brand-on-primary)', fontFamily: 'var(--brand-heading-font)' }}
              >
                {ctaLabel}
              </Link>
              {signedIn ? (
                <>
                  <Link href="/schedule" className="press px-6 py-2.5 rounded font-bold text-sm uppercase tracking-wide border border-white/20 text-white/80 hover:border-white/50">
                    Schedule
                  </Link>
                  <Link href="/standings" className="press px-6 py-2.5 rounded font-bold text-sm uppercase tracking-wide border border-white/20 text-white/80 hover:border-white/50">
                    Standings
                  </Link>
                </>
              ) : (
                <Link href="/login?redirect=%2Fschedule" className="press px-6 py-2.5 rounded font-bold text-sm uppercase tracking-wide border border-white/20 text-white/80 hover:border-white/50">
                  Sign in
                </Link>
              )}
            </div>
            <HeroSocialLinks social={branding} />
          </div>
        </div>
      </section>

      {/* ── Dynamic sections ── */}
      {sections}

      {hasNoEvents && orderedKeys.includes('events') && (
        <section className="py-20 text-center">
          <div className="max-w-5xl mx-auto px-6">
            <p className="text-gray-400">No active events. Stay tuned.</p>
          </div>
        </section>
      )}

      <div className="flex-1" />
      <Footer org={org} social={branding} />
    </div>
  )
}
