import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * Next renders a layout and its page at the same time, so a layout's redirect does not protect the page's data.
 * Every admin page must check who's asking BEFORE it loads anything.
 */
function pages(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? pages(path.join(dir, e.name)) : e.name === 'page.tsx' ? [path.join(dir, e.name)] : [])
}
const LOADS = /\.from\(|\.rpc\(|createServiceRoleClient\(|canAccess\(|searchParams;?\s*\.then/

/** Where the check is, or -1. `loadPrintableStation` (door sign, staff card) makes the check itself. */
function problem(file: string, guard: RegExp): string | null {
  const src = fs.readFileSync(file, 'utf8')
  const body = src.slice(src.indexOf('export default'))
  if (!/await|createServiceRoleClient/.test(body)) return null // a plain redirect or static page
  const at = body.search(guard)
  if (at < 0) return `${file}: no check`
  const before = body.slice(0, at).replace(/\/\/.*$/gm, '')
  // Event overview runs its check beside one lookup that only returns whether the event is the org's.
  if (LOADS.test(before) && !file.endsWith(path.join('events', '[id]', 'page.tsx'))) return `${file}: loads data before its check`
  return null
}

describe('admin pages check who is asking before loading data', () => {
  it('club admin', () => {
    const files = pages('app/(org)/admin')
    expect(files.length).toBeGreaterThan(40)
    expect(files.map((f) => problem(f, /requireOrgMember\(|requireEventAdmin\(|loadPrintableStation\(/)).filter(Boolean)).toEqual([])
  })
  it('platform console', () => {
    const files = pages('app/(platform)/super')
    expect(files.length).toBeGreaterThan(8)
    expect(files.map((f) => problem(f, /requirePlatformPage\(|platform_role/)).filter(Boolean)).toEqual([])
  })
})

/**
 * League admins manage only the events they organize (lib/event-access.ts). Their role is org-wide in the database, so
 * anything that lets the role in without asking WHICH event lets them into everyone's.
 */
describe('league admins stay in their own events', () => {
  it('every event page asks about that event', () => {
    const files = pages(path.join('app', '(org)', 'admin', 'events', '[id]'))
    expect(files.length).toBeGreaterThan(15)
    // Finances are the club's: org admins only.
    expect(files.filter((f) => !/requireEventAdmin\(|requireOrgMember\(org, \['org_admin'\]\)/.test(fs.readFileSync(f, 'utf8')))).toEqual([])
  })

  it('every action that lets league admins in asks about the event, or is on this list', () => {
    // Each of these was looked at: why the role alone is enough.
    const ROLE_IS_ENOUGH = new Set([
      'createLeague', // they become its organizer
      'uploadContentImage', // a picture for an event's text
      'getMerchandiseItems', // the catalogue their event picks from
      'recordInPersonSale', // selling at the door (club's decision, 2026-09-27)
      'listPlayoffTemplates', 'savePlayoffTemplate',
      'pairMyDeviceForDoor', // letting people in on the night
      'requestToJoinTeam', 'notifyAdminsOfPendingMedia', 'notifyRsvpChange', // who gets told, not who may act
      'guard', // door alert: org admins unless the caller says otherwise
    ])
    const LETS_THEM_IN = /\['org_admin', 'league_admin'\]|assertOrgAdmin\(org\)|requireCurrentOrgAdmin\(/
    const ASKS = /EventAdmin\(|organizesAll\(|requireScoringRole\(|requireCurrentOrgAdmin\(\{[^)]*leagueId[^)]*\}|, \['org_admin'\]\)/
    const loose: string[] = []
    for (const file of fs.readdirSync('actions').filter((f) => f.endsWith('.ts') && !f.includes('.test.'))) {
      const src = fs.readFileSync(path.join('actions', file), 'utf8').replace(/^import[\s\S]*?from '.*'$/gm, '')
      const starts = [...src.matchAll(/^(?:export )?(?:async )?function (\w+)/gm)]
      starts.forEach((m, i) => {
        const body = src.slice(m.index, starts[i + 1]?.index)
        if (LETS_THEM_IN.test(body) && !ASKS.test(body) && !ROLE_IS_ENOUGH.has(m[1])) loose.push(`${file}: ${m[1]}`)
      })
    }
    expect(loose).toEqual([])
  })
})
