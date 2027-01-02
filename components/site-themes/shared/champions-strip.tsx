import Link from 'next/link'
import { Trophy } from 'lucide-react'
import { InlineIcon } from '@/components/ui/inline-icon'
import { TeamAvatar } from '@/components/ui/team-avatar'
import { cardColumns } from '@/lib/home-page'
import type { LatestChampion } from '@/lib/latest-champions'

/** The latest title winners, each a way into the Hall of Champions. */
export function ChampionsStrip({ champions }: { champions: LatestChampion[] }) {
  return (
    <section className="max-w-5xl mx-auto w-full px-6 py-10">
      <div className="flex items-baseline justify-between gap-4 mb-6">
        <h2 className="text-2xl sm:text-3xl font-bold uppercase" style={{ fontFamily: 'var(--brand-heading-font)' }}>
          Champions
        </h2>
        <Link href="/champions" className="press shrink-0 inline-flex items-center min-h-10 text-sm font-semibold text-brand-ink hover:underline">
          See them all
        </Link>
      </div>
      <div className={`grid gap-4 ${cardColumns(champions.length)}`}>
        {champions.map((c) => (
          <Link
            key={c.id} href="/champions" prefetch={false}
            className="press flex items-center gap-4 rounded-xl bg-white border border-gray-100 shadow-sm p-5 hover:shadow-md"
          >
            <TeamAvatar logoUrl={c.logoUrl} color={c.color} name={c.teamName} size="lg" />
            <span className="min-w-0">
              <span className="block text-sm font-semibold text-amber-700">
                <InlineIcon icon={Trophy} /> {c.year} champions
              </span>
              <span className="block text-lg font-bold leading-snug break-words" style={{ fontFamily: 'var(--brand-heading-font)' }}>{c.teamName}</span>
              <span className="block text-sm text-gray-600">{c.leagueName}</span>
            </span>
          </Link>
        ))}
      </div>
    </section>
  )
}
