import type { createServiceRoleClient } from '@/lib/supabase/service'
import { createNotifications, type NotificationInsert } from '@/lib/notify'
import { newsDue, RALLY_NEWS_PUSHES } from '@/lib/rally-news'

type Db = ReturnType<typeof createServiceRoleClient>

/**
 * Sends each fresh, not-yet-sent major KABOOM feature (lib/rally-news.ts) to everyone who has signed in to the game
 * (`rally_point_players`) and has phone alerts on somewhere: one bell row + push each, to the org of their newest push
 * subscription (pushes are per club site), linking to /rally-point there, where they're signed in. "Sent" = a
 * `rally_point_news` notification with that news_id exists. Run from the reminders cron; returns lines for its log.
 */
export async function sendRallyNews(db: Db, now = new Date()): Promise<string[]> {
  const out: string[] = []
  if (RALLY_NEWS_PUSHES.length === 0) return out
  const sent = new Set<number>()
  for (const p of RALLY_NEWS_PUSHES) {
    const { data } = await db.from('notifications').select('id').eq('type', 'rally_point_news').eq('data->>news_id', String(p.id)).limit(1)
    if (data?.length) sent.add(p.id)
  }
  const due = newsDue(RALLY_NEWS_PUSHES, sent, now.toISOString().slice(0, 10))
  if (due.length === 0) return out
  // everyone signed in to the game, in pages
  const users: string[] = []
  for (let from = 0; from < 20000; from += 1000) {
    const { data, error } = await db.from('rally_point_players').select('user_id').order('user_id').range(from, from + 999)
    if (error) { out.push(`rally news: players error ${error.message}`); return out }
    users.push(...(data ?? []).map((r) => r.user_id))
    if (!data || data.length < 1000) break
  }
  const orgOf = new Map<string, string>()
  for (let i = 0; i < users.length; i += 300) {
    const { data } = await db.from('push_subscriptions').select('user_id, organization_id, created_at')
      .in('user_id', users.slice(i, i + 300)).order('created_at', { ascending: false })
    for (const s of data ?? []) if (!orgOf.has(s.user_id)) orgOf.set(s.user_id, s.organization_id)
  }
  for (const p of due) {
    const rows: NotificationInsert[] = [...orgOf].map(([userId, orgId]) => ({
      organization_id: orgId, user_id: userId, type: 'rally_point_news', title: p.title, body: p.body,
      data: { href: '/rally-point', link_label: 'Play now', news_id: String(p.id) },
    }))
    for (let i = 0; i < rows.length; i += 500) {
      const { error } = await createNotifications(rows.slice(i, i + 500))
      if (error) { out.push(`rally news ${p.id}: insert error ${error.message}`); break }
    }
    out.push(`rally news ${p.id}: ${rows.length} player(s)`)
  }
  return out
}
