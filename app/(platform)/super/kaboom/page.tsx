import { redirect } from 'next/navigation'
import { createServerClient } from '@/lib/supabase/server'
import { createServiceRoleClient } from '@/lib/supabase/service'
import { redirectToLogin } from '@/lib/auth'
import { rollupPlays, type PlayRow } from '@/lib/rally-stats'

export const dynamic = 'force-dynamic'
export const metadata = { title: 'KABOOM game' }

/**
 * Super console → KABOOM game: who plays KABOOM Volleyball (/rally-point) and how often. Play counts are anonymous
 * and per DEVICE (migration 221, a random id the game keeps in the browser — most people play signed out); the
 * account numbers come from the signed-in tables (rally_point_players, rally_point_records).
 */

const DAYS = 30

/** Query window, computed outside the component body (render must stay pure). */
function window30(now = Date.now()) {
  return { today: new Date(now).toISOString().slice(0, 10), since: new Date(now - (DAYS - 1) * 86400_000).toISOString().slice(0, 10) }
}

function pct(n: number, d: number): string {
  return d > 0 ? `${Math.round((n / d) * 100)}%` : '—'
}

export default async function KaboomStatsPage() {
  // guard before any data loads (the layout and the page render in parallel)
  const supabase = await createServerClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return redirectToLogin()
  const db = createServiceRoleClient()
  const { data: me } = await db.from('profiles').select('platform_role').eq('id', user.id).single()
  if (me?.platform_role !== 'platform_admin') redirect('/')

  const { today, since } = window30()
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- migration 221's table isn't in the generated types yet
  const anyDb = db as any
  const [plays, accounts, records] = await Promise.all([
    anyDb.from('rally_point_play_logs')
      .select('device_id, day, platform, standalone, signed_in, launches, matches, online_matches, practice, beach_matches')
      .gte('day', since).limit(50000) as Promise<{ data: PlayRow[] | null; error: { message: string } | null }>,
    db.from('rally_point_players').select('user_id', { count: 'exact', head: true }),
    db.from('rally_point_records').select('matches, wins').gt('matches', 0).limit(20000),
  ])

  const missing = !!plays.error
  const r = rollupPlays(plays.data ?? [], today, DAYS)
  const onlinePlayers = records.data?.length ?? 0
  const confirmed = Math.round((records.data ?? []).reduce((n, x) => n + (x.matches ?? 0), 0) / 2)
  const peak = Math.max(1, ...r.daily.map((d) => d.devices))
  const allMatches = r.totals.matches + r.totals.online

  return (
    <div>
      <h1 className="text-2xl font-bold text-white mb-2">KABOOM game</h1>
      <p className="text-sm text-gray-400 mb-6">
        Who plays KABOOM Volleyball and how often. Play counts are anonymous and count <span className="font-semibold">devices</span>,
        not people — a random id the game keeps in the browser, with no account behind it. Last {DAYS} days (UTC days).
      </p>

      {missing && (
        <p className="mb-6 rounded-lg bg-yellow-500/10 text-yellow-300 text-sm p-3">
          Play counts aren&apos;t recorded yet: apply migration 221 (<code>221_rally_point_play_logs.sql</code>).
        </p>
      )}

      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 sm:gap-4 mb-6">
        {[
          { label: 'Today', value: String(r.today), sub: 'devices', color: 'text-white' },
          { label: 'Last 7 days', value: String(r.week), sub: 'devices', color: 'text-white' },
          { label: `Last ${DAYS} days`, value: String(r.month), sub: `${r.returning} came back on another day`, color: 'text-white' },
          { label: 'Matches', value: String(allMatches), sub: `${r.totals.online} online · ${pct(r.totals.beach, allMatches)} on the sand`, color: 'text-green-400' },
          { label: 'Signed in', value: String(r.signedIn), sub: pct(r.signedIn, r.month) + ' of devices', color: 'text-blue-400' },
          { label: 'Installed', value: String(r.installed), sub: pct(r.installed, r.month) + ' opened from an icon', color: 'text-white' },
        ].map((s) => (
          <div key={s.label} className="bg-gray-800 rounded-lg p-4">
            <p className="text-xs text-gray-400 uppercase tracking-wider mb-1">{s.label}</p>
            <p className={`text-3xl font-bold ${s.color}`}>{s.value}</p>
            <p className="text-xs text-gray-500 mt-0.5">{s.sub}</p>
          </div>
        ))}
      </div>

      <div className="bg-gray-800 rounded-lg p-4 mb-6">
        <p className="text-xs text-gray-400 uppercase tracking-wider mb-3">Devices per day</p>
        <div className="flex items-end gap-[3px] h-32" role="img" aria-label={`Devices per day for the last ${DAYS} days, most ${peak}`}>
          {r.daily.map((d) => (
            <div key={d.day} className="flex-1 flex flex-col justify-end h-full" title={`${d.day}: ${d.devices} devices, ${d.launches} opens, ${d.matches + d.online} matches`}>
              <div className="bg-green-500/80 rounded-t-sm" style={{ height: `${(d.devices / peak) * 100}%`, minHeight: d.devices ? 2 : 0 }} />
            </div>
          ))}
        </div>
        <div className="flex justify-between text-[11px] text-gray-500 mt-1">
          <span>{r.daily[0]?.day}</span><span>most {peak}</span><span>{today}</span>
        </div>
      </div>

      <div className="overflow-x-auto bg-gray-800 rounded-lg mb-6">
        <table className="w-full text-sm text-gray-300 whitespace-nowrap">
          <thead className="text-xs text-gray-400 uppercase">
            <tr>{['Day', 'Devices', 'Opens', 'Matches', 'Online', 'Lessons & drills'].map((h) => <th key={h} className="text-left font-medium px-4 py-2">{h}</th>)}</tr>
          </thead>
          <tbody>
            {[...r.daily].reverse().filter((d) => d.devices > 0).map((d) => (
              <tr key={d.day} className="border-t border-gray-700">
                <td className="px-4 py-2">{d.day}</td><td className="px-4 py-2">{d.devices}</td><td className="px-4 py-2">{d.launches}</td>
                <td className="px-4 py-2">{d.matches}</td><td className="px-4 py-2">{d.online}</td><td className="px-4 py-2">{d.practice}</td>
              </tr>
            ))}
            {r.month === 0 && <tr><td colSpan={6} className="px-4 py-6 text-center text-gray-500">No plays recorded yet.</td></tr>}
          </tbody>
        </table>
      </div>

      <p className="text-xs text-gray-400 mb-1">
        Platforms ({DAYS} days): {Object.entries(r.platforms).sort((a, b) => b[1] - a[1]).map(([p, n]) => `${p} ${n}`).join(' · ') || '—'}
      </p>
      <p className="text-xs text-gray-400">
        Fieldday accounts: {accounts.count ?? 0} have saved a player or team · {onlinePlayers} have a confirmed online record · about {confirmed} confirmed online matches all-time.
      </p>
    </div>
  )
}
