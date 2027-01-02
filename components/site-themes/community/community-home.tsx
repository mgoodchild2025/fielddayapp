import Image from 'next/image'
import Link from 'next/link'
import { OrgNav } from '@/components/layout/org-nav'
import { Footer } from '@/components/layout/footer'
import { EventAvatar } from '@/components/ui/event-avatar'
import { HeroSocialLinks } from '@/components/ui/social-links'
import type { OrgContext } from '@/lib/tenant'
import { HeroPhotoOpen, heroShade } from '@/components/site-themes/shared/hero-photo'
import { ChampionsStrip } from '@/components/site-themes/shared/champions-strip'
import { AboutText } from '@/components/site-themes/shared/about-text'
import { cardColumns, mergeSections } from '@/lib/home-page'
import type { LatestChampion } from '@/lib/latest-champions'
import { EventCard } from '@/components/events/event-card'
import { UpcomingEventsSection } from '@/components/site-themes/shared/upcoming-events-section'
import { canOptimizeImage } from '@/lib/image-src'

type Photo = { id: string; url: string; caption: string | null; display_order: number }
type StaffMember = { id: string; name: string; role: string | null; bio: string | null; avatar_url: string | null; display_order: number }

type League = {
  id: string
  name: string
  slug: string
  event_type: string | null
  status: string
  logo_url: string | null
  sport: string | null
  season_start_date: string | null; date_line?: string | null
  price_cents: number
  drop_in_price_cents: number | null
  currency: string | null
  max_teams: number | null
  payment_mode: string | null
  skill_level: string | null
  days_of_week: string[] | null
  game_start_time: string | null
  game_end_time: string | null
  registration_opens_at?: string | null
  teaser_text?: string | null
  featured?: boolean | null
}



type HeroContent = {
  headline?: string
  subheadline?: string
  intro?: string
  cta_label?: string
  cta_href?: string
}

type AboutContent = {
  title?: string
  body?: string
}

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

const DEFAULT_SECTION_ORDER = ['events', 'champions', 'about', 'staff', 'photos']

interface CommunityHomeProps {
  org: OrgContext & { name: string; slug: string }
  branding: Branding | null
  heroContent: HeroContent
  aboutContent: AboutContent
  photos: Photo[]
  champions: LatestChampion[]
  staff: StaffMember[]
  openEvents: League[]
  inSeasonEvents: League[]
  upcomingEvents: League[]
  completedEvents: League[]
  timezone?: string
  spotsMap: Map<string, { filled: number; max: number | null; unit: 'team' | 'player' }>
  sectionLayout: { key: string; visible: boolean }[] | null
}

const EVENT_TYPE_LABELS: Record<string, string> = {
  league: 'League',
  tournament: 'Tournament',
  pickup: 'Pickup',
  drop_in: 'Drop-in',
}

function StaffCard({ member }: { member: StaffMember }) {
  return (
    <div>
      <div className="flex items-center gap-4">
        <div className="w-16 h-16 shrink-0 rounded-full overflow-hidden ring-2 ring-white shadow-sm" style={{ backgroundColor: 'var(--brand-secondary)' }}>
          {member.avatar_url ? (
            <Image src={member.avatar_url} alt="" width={64} height={64} className="w-full h-full object-cover" unoptimized={!canOptimizeImage(member.avatar_url)} />
          ) : (
            <div className="w-full h-full flex items-center justify-center text-2xl font-bold text-white" aria-hidden="true">
              {member.name.charAt(0).toUpperCase()}
            </div>
          )}
        </div>
        <div className="min-w-0">
          <p className="font-semibold text-base">{member.name}</p>
          {member.role && <p className="text-sm text-gray-600">{member.role}</p>}
        </div>
      </div>
      {member.bio && <p className="mt-3 text-sm text-gray-600 leading-relaxed">{member.bio}</p>}
    </div>
  )
}

export function CommunityHome({
  org,
  branding,
  heroContent,
  aboutContent,
  photos,
  champions,
  staff,
  openEvents,
  inSeasonEvents,
  upcomingEvents,
  completedEvents,
  timezone,
  spotsMap,
  sectionLayout,
}: CommunityHomeProps) {
  void completedEvents

  const headline   = heroContent.headline   || org.name
  const subheadline = heroContent.subheadline || branding?.tagline || null
  const intro      = heroContent.intro?.trim() || null
  const ctaLabel   = heroContent.cta_label  || 'View Events'
  const ctaHref    = heroContent.cta_href   || '/events'

  // Resolve ordered, visible section keys
  const orderedKeys = mergeSections(sectionLayout, DEFAULT_SECTION_ORDER.map((key) => ({ key, visible: true })))
    .filter((s) => s.visible)
    .map((s) => s.key)

  function renderSection(key: string) {
    switch (key) {
      case 'events':
        return (openEvents.length > 0 || inSeasonEvents.length > 0 || upcomingEvents.length > 0) ? (
          <div key="events">
            <UpcomingEventsSection events={upcomingEvents} timezone={timezone} />
            {openEvents.length > 0 && (
              <section className="max-w-5xl mx-auto w-full px-6 py-12">
                <h2 className="text-2xl sm:text-3xl font-bold mb-6 uppercase" style={{ fontFamily: 'var(--brand-heading-font)' }}>
                  Open for Registration
                </h2>
                <div className={`grid gap-4 ${cardColumns(openEvents.length)}`}>
                  {openEvents.map((league) => (
                    <EventCard key={league.id} league={league} spots={spotsMap.get(league.id)} />
                  ))}
                </div>
              </section>
            )}
            {inSeasonEvents.length > 0 && (
              <section className="max-w-5xl mx-auto w-full px-6 py-8">
                <h2 className="text-xl sm:text-2xl font-bold mb-4 uppercase" style={{ fontFamily: 'var(--brand-heading-font)' }}>
                  In Season
                </h2>
                <div className={`grid gap-4 ${cardColumns(inSeasonEvents.length)}`}>
                  {inSeasonEvents.map((league) => {
                    const et = league.event_type ?? 'league'
                    return (
                      <Link
                        key={league.id}
                        href={`/events/${league.slug}`}
                        className="block bg-white rounded-xl border border-gray-100 p-5 hover:shadow-sm transition-shadow"
                      >
                        <div className="flex items-start gap-1.5 flex-wrap mb-3">
                          <span className="text-xs font-medium px-2 py-0.5 rounded-full bg-gray-100 text-gray-600">
                            {EVENT_TYPE_LABELS[et] ?? et}
                          </span>
                          {league.sport && (
                            <span className="text-xs font-medium px-2 py-0.5 rounded-full bg-gray-100 text-gray-600 capitalize">
                              {league.sport.replace(/_/g, ' ')}
                            </span>
                          )}
                        </div>
                        <div className="flex items-start gap-3">
                          <EventAvatar logoUrl={league.logo_url} name={league.name} sport={league.sport} size="sm" className="shrink-0 mt-0.5 border border-gray-100" />
                          <div className="min-w-0">
                            <h3 className="font-bold leading-snug" style={{ fontFamily: 'var(--brand-heading-font)' }}>{league.name}</h3>
                            {(league.skill_level || (league.days_of_week?.length ?? 0) > 0) && (
                              <div className="flex flex-wrap gap-1 mt-1.5">
                                {league.skill_level && (
                                  <span className="px-2 py-0.5 rounded-full text-xs font-medium bg-gray-100 text-gray-600 capitalize">
                                    {league.skill_level}
                                  </span>
                                )}
                                {league.days_of_week?.map((d) => (
                                  <span key={d} className="px-2 py-0.5 rounded-full text-xs font-medium bg-gray-100 text-gray-600 capitalize">
                                    {d}
                                  </span>
                                ))}
                              </div>
                            )}
                          </div>
                        </div>
                      </Link>
                    )
                  })}
                </div>
              </section>
            )}
          </div>
        ) : null

      case 'champions':
        return champions.length > 0 ? <ChampionsStrip key="champions" champions={champions} /> : null

      case 'about':
        return aboutContent.body ? (
          <section key="about" className="max-w-5xl mx-auto w-full px-6 py-12">
            <h2
              className="text-2xl sm:text-3xl font-bold mb-6 uppercase"
              style={{ fontFamily: 'var(--brand-heading-font)' }}
            >
              {aboutContent.title || 'About Us'}
            </h2>
            <div className="bg-white rounded-2xl border border-gray-100 p-6 sm:p-10">
              <AboutText body={aboutContent.body} />
            </div>
          </section>
        ) : null

      case 'staff':
        return staff.length > 0 ? (
          <section key="staff" className="max-w-5xl mx-auto w-full px-6 py-12">
            <h2
              className="text-2xl sm:text-3xl font-bold mb-8 uppercase"
              style={{ fontFamily: 'var(--brand-heading-font)' }}
            >
              Meet the Team
            </h2>
            <div className={`grid gap-8 ${cardColumns(staff.length)}`}>
              {staff.map((member) => (
                <StaffCard key={member.id} member={member} />
              ))}
            </div>
          </section>
        ) : null

      case 'photos':
        return photos.length > 0 ? (
          <section key="photos" className="max-w-5xl mx-auto w-full px-6 py-12">
            <h2
              className="text-2xl sm:text-3xl font-bold mb-6 uppercase"
              style={{ fontFamily: 'var(--brand-heading-font)' }}
            >
              Gallery
            </h2>
            <div className="columns-2 sm:columns-3 gap-3 space-y-3">
              {photos.map((photo) => (
                <div key={photo.id} className="break-inside-avoid rounded-xl overflow-hidden group relative">
                  <Image
                    src={photo.url}
                    alt={photo.caption ?? 'Gallery photo'}
                    width={600}
                    height={400}
                    className="w-full object-cover"
                    unoptimized={!canOptimizeImage(photo.url)}
                  />
                  {photo.caption && (
                    <div className="absolute bottom-0 left-0 right-0 bg-black/50 px-3 py-2 translate-y-full group-hover:translate-y-0 transition-transform">
                      <p className="text-white text-xs">{photo.caption}</p>
                    </div>
                  )}
                </div>
              ))}
            </div>
          </section>
        ) : null

      default:
        return null
    }
  }

  const sections = orderedKeys.map(renderSection).filter(Boolean)
  const hasNoEvents = openEvents.length === 0 && inSeasonEvents.length === 0 && upcomingEvents.length === 0

  return (
    <div className="min-h-dvh flex flex-col" style={{ backgroundColor: 'var(--brand-bg)', color: 'var(--brand-text)' }}>
      <OrgNav org={org} logoUrl={branding?.logo_url ?? null} />

      {/* ── Hero (always first): the photo with the text clear of the faces, else a plain centred banner ── */}
      {branding?.hero_image_url ? (
        <section
          className="relative overflow-hidden flex flex-col lg:justify-end text-white lg:min-h-[clamp(30rem,min(42vw,78dvh),47.5rem)]"
          style={{ backgroundColor: heroShade() }}
        >
          <HeroPhotoOpen url={branding.hero_image_url} />
          <div className="relative max-w-5xl mx-auto w-full px-6 pt-2 pb-9 lg:pb-12">
            <h1 className="text-5xl md:text-6xl font-bold uppercase tracking-tight" style={{ fontFamily: 'var(--brand-heading-font)' }}>
              {headline}
            </h1>
            {subheadline && <p className="mt-2 text-xl md:text-2xl text-white/90">{subheadline}</p>}
            {intro && <p className="mt-2 max-w-xl text-base md:text-lg text-white/90">{intro}</p>}
            <div className="mt-6 flex flex-wrap items-center gap-x-8 gap-y-5">
              <Link
                href={ctaHref}
                className="press inline-block px-8 py-3 rounded-md font-semibold text-lg hover:opacity-90"
                style={{ backgroundColor: 'var(--brand-primary)', color: 'var(--brand-on-primary)', fontFamily: 'var(--brand-heading-font)' }}
              >
                {ctaLabel}
              </Link>
              <div className="[&>div]:mt-0"><HeroSocialLinks social={branding} /></div>
            </div>
          </div>
        </section>
      ) : (
        <section
          className="relative overflow-hidden py-24 px-6 text-white"
          style={{ backgroundColor: 'var(--brand-secondary)' }}
        >
          <div className="relative max-w-4xl mx-auto text-center">
            {branding?.logo_url && (
              <div className="mb-6 flex justify-center">
                <div className="w-24 h-24 sm:w-28 sm:h-28 rounded-full ring-4 ring-white/20 overflow-hidden">
                  <Image src={branding.logo_url} alt={org.name} width={112} height={112} className="w-full h-full object-contain" unoptimized={!canOptimizeImage(branding.logo_url)} />
                </div>
              </div>
            )}
            <h1 className="text-5xl md:text-7xl font-bold uppercase tracking-tight" style={{ fontFamily: 'var(--brand-heading-font)' }}>
              {headline}
            </h1>
            {subheadline && <p className="mt-4 text-xl md:text-2xl opacity-80">{subheadline}</p>}
            {intro && <p className="mt-3 max-w-2xl mx-auto text-base md:text-lg text-white/90">{intro}</p>}
            <Link
              href={ctaHref}
              className="inline-block mt-8 px-8 py-3 rounded-md font-semibold text-lg text-white press hover:opacity-90"
              style={{ backgroundColor: 'var(--brand-primary)', fontFamily: 'var(--brand-heading-font)' }}
            >
              {ctaLabel}
            </Link>
            <HeroSocialLinks social={branding} align="center" />
          </div>
        </section>
      )}

      {/* ── Dynamic sections in stored order ── */}
      {sections}

      {/* Empty state only when events section is visible but both lists are empty */}
      {hasNoEvents && orderedKeys.includes('events') && (
        <section className="max-w-5xl mx-auto w-full px-6 py-20 text-center">
          <p className="text-gray-500 text-lg">No events currently open.</p>
          <p className="text-gray-500 text-sm mt-1">Check back soon or contact the organizer.</p>
        </section>
      )}

      <div className="flex-1" />
      <Footer org={org} social={branding} />
    </div>
  )
}
