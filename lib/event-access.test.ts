import { beforeEach, describe, expect, it, vi } from 'vitest'

/** A tiny stand-in for the database: enough of the client for the questions event-access asks. */
const db: Record<string, Record<string, unknown>[]> = {}
let me: { id: string } | null = null
let asked: string[] = []

function query(table: string) {
  asked.push(table)
  const tests: ((r: Record<string, unknown>) => boolean)[] = []
  const q = {
    select: () => q,
    eq: (k: string, v: unknown) => { tests.push((r) => r[k] === v); return q },
    in: (k: string, v: unknown[]) => { tests.push((r) => v.includes(r[k])); return q },
    maybeSingle: async () => ({ data: rows()[0] ?? null }),
    then: (ok: (v: unknown) => unknown) => Promise.resolve({ data: rows(), error: null }).then(ok),
  }
  const rows = () => (db[table] ?? []).filter((r) => tests.every((t) => t(r))).map((r) => ({ ...r, rowId: r.id }))
  return q
}
vi.mock('next/headers', () => ({ headers: async () => new Headers() }))
vi.mock('@/lib/supabase/server', () => ({ createServerClient: async () => ({ auth: { getUser: async () => ({ data: { user: me } }) } }) }))
vi.mock('@/lib/supabase/service', () => ({ createServiceRoleClient: () => ({ from: query }) }))

const { assertEventAdmin, isEventAdmin } = await import('./event-access')
const org = { id: 'org' }
const o = { organization_id: 'org' }

beforeEach(() => {
  asked = []
  Object.assign(db, {
    org_members: [
      { ...o, user_id: 'boss', role: 'org_admin', status: 'active' },
      { ...o, user_id: 'lee', role: 'league_admin', status: 'active' },
      { ...o, user_id: 'gone', role: 'league_admin', status: 'suspended' },
      { ...o, user_id: 'pat', role: 'player', status: 'active' },
    ],
    league_organizers: [
      { ...o, id: 'o1', user_id: 'lee', league_id: 'mine', status: 'active' },
      { ...o, id: 'o2', user_id: 'lee', league_id: 'left', status: 'removed' },
      { ...o, id: 'o3', user_id: 'gone', league_id: 'mine', status: 'active' },
    ],
    leagues: [{ ...o, id: 'mine' }, { ...o, id: 'other' }, { ...o, id: 'left' }, { organization_id: 'org2', id: 'far' }],
    brackets: [{ ...o, id: 'b-mine', league_id: 'mine' }, { ...o, id: 'b-other', league_id: 'other' }],
    bracket_matches: [{ ...o, id: 'm-mine', bracket: { league_id: 'mine' } }, { ...o, id: 'm-other', bracket: { league_id: 'other' } }],
    merchandise_orders: [{ ...o, id: 'shop-order', league_id: null }],
  })
  me = { id: 'lee' }
})

describe('managing an event', () => {
  it('lets a league admin manage their own event', async () => {
    expect(await assertEventAdmin(org, { league: 'mine', bracket: 'b-mine', match: ['m-mine', null, undefined] }))
      .toEqual({ userId: 'lee', role: 'league_admin' })
  })
  it('refuses another event, and one they no longer organize', async () => {
    expect(await isEventAdmin(org, { league: 'other' })).toBe(false)
    expect(await isEventAdmin(org, { league: 'left' })).toBe(false)
  })
  it('refuses another event’s bracket or match sent with their own event’s id', async () => {
    expect(await isEventAdmin(org, { league: 'mine', bracket: 'b-other' })).toBe(false)
    expect(await isEventAdmin(org, { league: 'mine', match: ['m-mine', 'm-other'] })).toBe(false)
  })
  it('refuses unknown ids, another club’s, the shop’s orders, nothing, and ids that aren’t text', async () => {
    for (const refs of [{ league: 'nope' }, { league: 'far' }, { merchOrder: 'shop-order' }, {}, { league: undefined }, { league: '' }]) {
      expect(await isEventAdmin(org, refs)).toBe(false)
    }
    expect(await isEventAdmin(org, { league: 'mine', bracket: [['b-other']] as never })).toBe(false)
    expect(await isEventAdmin(org, { league: 'mine', bracket: { toString: 'b-other' } as never })).toBe(false)
  })
  it('lets org admins through without looking anything up', async () => {
    me = { id: 'boss' }
    expect((await assertEventAdmin(org, { league: 'other' })).role).toBe('org_admin')
    expect(asked).toEqual(['org_members'])
  })
  it('refuses players, suspended league admins and signed-out visitors', async () => {
    for (const who of [{ id: 'pat' }, { id: 'gone' }, null]) {
      me = who
      expect(await isEventAdmin(org, { league: 'mine' })).toBe(false)
    }
  })
})
