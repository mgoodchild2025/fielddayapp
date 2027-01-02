import type { ReactNode } from 'react'
import { CalendarClock, CalendarDays, MapPin, Trophy, Users, type LucideIcon } from 'lucide-react'
import { MapLink } from '@/components/ui/map-link'

export interface EventFact {
  kind: 'when' | 'where' | 'level' | 'spots' | 'deadline'
  label: string
  /** The line people look for. */
  main: ReactNode
  /** Smaller lines under it. */
  more?: (string | null | undefined | false)[]
  /** Few spots left / full. */
  urgent?: boolean
  address?: string | null
}

const ICON: Record<EventFact['kind'], LucideIcon> = {
  when: CalendarDays, where: MapPin, level: Trophy, spots: Users, deadline: CalendarClock,
}

/** When, where, level, spots, deadline: one short list, so the description starts on the first screen or two. */
export function EventFacts({ facts }: { facts: EventFact[] }) {
  if (facts.length === 0) return null
  return (
    <dl className="bg-white rounded-xl border divide-y divide-gray-100">
      {facts.map((f) => {
        const Icon = ICON[f.kind]
        return (
          <div key={f.kind} className="flex items-start gap-3 px-4 py-3 sm:px-5">
            <Icon className="w-5 h-5 mt-0.5 shrink-0 text-gray-400" aria-hidden="true" />
            <dt className="sr-only">{f.label}</dt>
            <dd className="flex-1 min-w-0">
              <p className={`font-semibold ${f.urgent ? 'text-amber-700' : 'text-gray-900'}`}>{f.main}</p>
              {(f.more ?? []).filter(Boolean).map((line) => (
                <p key={String(line)} className="text-sm text-gray-600 break-words">{line}</p>
              ))}
            </dd>
            {f.address && (
              <MapLink
                address={f.address}
                title="Get directions"
                className="press shrink-0 inline-flex items-center min-h-10 px-3 rounded-md border text-sm font-medium text-brand-ink hover:bg-gray-50"
              >
                Directions
              </MapLink>
            )}
          </div>
        )
      })}
    </dl>
  )
}
