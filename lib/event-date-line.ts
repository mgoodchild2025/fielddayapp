/** The next session of a drop-in event, as its card shows it. */
export interface NextSession {
  startsAt: string
  /** null = the session has no cap. */
  spotsLeft: number | null
}

/**
 * How full one session is. Full-pass holders attend every session; in
 * season mode session sign-ups are the same people, so they aren't added again.
 * The event page and the event cards both count with this.
 */
export function sessionOccupancy(input: {
  fullPass: number
  sessionSignUps: number
  dropIns: number
  registrationMode: string
  sessionCapacity: number | null
  eventCapacity: number | null
}): { registeredCount: number; capacity: number | null; isFull: boolean } {
  const season = input.registrationMode === 'season'
  const registeredCount = input.fullPass + (season ? 0 : input.sessionSignUps) + input.dropIns
  const capacity = input.sessionCapacity ?? (season ? input.eventCapacity : null)
  return { registeredCount, capacity, isFull: capacity !== null && registeredCount >= capacity }
}

const sessionDay = (iso: string, timeZone: string) =>
  new Date(iso).toLocaleDateString('en-CA', { weekday: 'long', month: 'short', day: 'numeric', timeZone })

/**
 * The date line on an event card. A drop-in that has run since September says
 * when it's next on: "Starts Sep 20, 2026" in January read as over.
 */
export function eventDateLine(input: {
  startDate: string | null
  next: NextSession | null
  timeZone: string
  now: Date
}): string | null {
  const { startDate, next, timeZone, now } = input
  if (next) {
    const spots = next.spotsLeft === null ? ''
      : next.spotsLeft <= 0 ? ' · Full'
      : ` · ${next.spotsLeft} spot${next.spotsLeft === 1 ? '' : 's'} left`
    return `Next: ${sessionDay(next.startsAt, timeZone)}${spots}`
  }
  if (!startDate) return null
  const day = startDate.slice(0, 10)
  const today = new Intl.DateTimeFormat('en-CA', { timeZone }).format(now)
  const label = new Date(`${day}T12:00:00Z`).toLocaleDateString('en-CA', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' })
  return `${day < today ? 'Started' : 'Starts'} ${label}`
}

const DAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const
const DAY_NAME: Record<string, string> = {
  mon: 'Monday', tue: 'Tuesday', wed: 'Wednesday', thu: 'Thursday', fri: 'Friday', sat: 'Saturday', sun: 'Sunday',
}

const clock = (t: string) => {
  const [h, m] = t.split(':').map(Number)
  return `${h % 12 || 12}${m ? `:${String(m).padStart(2, '0')}` : ''} ${h >= 12 ? 'PM' : 'AM'}`
}

/** "Fridays, 6:30 PM – 10 PM" · "Tuesdays and Thursdays, from 7 PM" · null when nothing is set. */
export function weeklyTimes(days: string[] | null, start: string | null, end: string | null): string | null {
  const names = DAYS.filter((d) => days?.includes(d)).map((d) => `${DAY_NAME[d]}s`)
  const dayText = names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}` : names[0] ?? ''
  const time = start && end ? `${clock(start)} – ${clock(end)}` : start ? `from ${clock(start)}` : end ? `until ${clock(end)}` : ''
  const text = [dayText, time].filter(Boolean).join(', ')
  return text ? text.charAt(0).toUpperCase() + text.slice(1) : null
}
