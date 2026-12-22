/**
 * Who may manage an event — pure, tested (lib/event-access-rule.test.ts).
 *
 * Org admins manage every event. A league admin manages only the events they
 * are an active organizer of: the role is org-wide in `org_members`, their
 * events are the `league_organizers` rows.
 *
 * `events` is the event each thing being changed really belongs to, looked up
 * in the database; null = not found in this org, or not part of any event.
 */
export function mayManageEvents(input: {
  orgRole: string | null
  events: (string | null)[]
  organizerOf: string[]
}): boolean {
  if (input.orgRole === 'org_admin') return true
  if (input.orgRole !== 'league_admin') return false
  if (input.events.length === 0) return false // nothing named: never "everything"
  const mine = new Set(input.organizerOf)
  return input.events.every((e) => e !== null && mine.has(e))
}
