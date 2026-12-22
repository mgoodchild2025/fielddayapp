import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanBoard, createBoardSigner, createBoardVerifier, GRANT_TTL_MS, MAX_SKEW_MS, type SignedBoard } from './live-board'
import { isDeviceKey, issueLiveGrant, liveScoreKey } from './live-grant'

const env = { SUPABASE_SERVICE_ROLE_KEY: 'test-key' }
const board = (over = {}) => ({
  gameId: 'g1', court: '2', mode: 'sets' as const,
  teamA: { name: 'Spikers', color: '#ff0000' }, teamB: { name: 'Diggers', color: null },
  a: 5, b: 3, setsWonA: 1, setsWonB: 0, setNumber: 2, final: false, ...over,
})
const signer = (gameId = 'g1', leagueId = 'l1', e = env) =>
  createBoardSigner(async (deviceKey) => (isDeviceKey(deviceKey) ? issueLiveGrant({ leagueId, gameId, deviceKey }, e) : null))
const screen = (leagueId = 'l1') => createBoardVerifier(leagueId, async () => liveScoreKey(env))
const signed = async (s = signer(), over = {}) => (await s.sign(board(over))) as SignedBoard

afterEach(() => { vi.useRealTimers() })

describe('live board signatures', () => {
  it('shows a board from an allowed scorer', async () => {
    expect(await screen().read(await signed())).toMatchObject({ gameId: 'g1', a: 5, b: 3, teamA: { name: 'Spikers', color: '#ff0000' } })
  })

  it('ignores a plain board, the way anyone could send one', async () => {
    const v = screen()
    expect(await v.read({ ...board(), ts: Date.now() })).toBeNull()
    expect(await v.read(null)).toBeNull()
  })

  it('ignores a changed score, a borrowed grant and a made-up server', async () => {
    const v = screen()
    const m = await signed()
    expect(await v.read({ ...m, d: m.d.replace('"a":5', '"a":25') })).toBeNull()
    const other = await signed(signer('g1', 'l1', { SUPABASE_SERVICE_ROLE_KEY: 'attacker' }))
    expect(await v.read(other)).toBeNull()
    expect(await v.read({ ...other, g: m.g })).toBeNull()
  })

  it('keeps a scorer to their own game and event', async () => {
    expect(await screen().read(await signed(signer('g1'), { gameId: 'g2' }))).toBeNull()
    expect(await screen('l2').read(await signed())).toBeNull()
  })

  it('never goes back: a replayed or older board is dropped', async () => {
    const v = screen(); const s = signer()
    const first = await signed(s); const second = await signed(s, { a: 6 })
    expect(await v.read(second)).toMatchObject({ a: 6 })
    expect(await v.read(first)).toBeNull()
    expect(await v.read(second)).toBeNull()
  })

  it('drops a recording played later to a fresh screen', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    const m = await signed()
    vi.setSystemTime(Date.now() + MAX_SKEW_MS + 1000)
    expect(await screen().read(m)).toBeNull()
  })

  it('works when a phone or TV has the wrong time', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    const real = Date.now()
    vi.setSystemTime(real + 3 * 3600_000) // the phone is three hours ahead
    const s = createBoardSigner(async (deviceKey) => {
      const g = issueLiveGrant({ leagueId: 'l1', gameId: 'g1', deviceKey }, env)!
      return { ...g, now: real, exp: g.exp }
    })
    const m = await signed(s)
    vi.setSystemTime(real)
    expect(await screen().read(m)).toMatchObject({ a: 5 })
  })

  it('renews its grant before it runs out, and stays quiet without one', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    let asks = 0
    const s = createBoardSigner(async (deviceKey) => { asks++; return issueLiveGrant({ leagueId: 'l1', gameId: 'g1', deviceKey }, env) })
    await s.sign(board()); await s.sign(board())
    expect(asks).toBe(1)
    vi.setSystemTime(Date.now() + GRANT_TTL_MS - 60_000)
    await s.sign(board())
    expect(asks).toBe(2)
    expect(await createBoardSigner(async () => null).sign(board())).toBeNull()
  })

  it('recovers when the key could not be fetched at first', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    let up = false
    const v = createBoardVerifier('l1', async () => (up ? liveScoreKey(env) : null))
    const s = signer()
    expect(await v.read(await signed(s))).toBeNull()
    up = true
    vi.setSystemTime(Date.now() + 11_000)
    expect(await v.read(await signed(s))).toMatchObject({ a: 5 })
  })
})

describe('cleanBoard', () => {
  it('keeps only drawable values', () => {
    expect(cleanBoard({ ...board({ a: 1e9, b: -4, teamA: { name: 'x', color: 'url(//evil)' } }), ts: 1, extra: 1 }))
      .toEqual({ ...board({ a: 999, b: 0, teamA: { name: 'x', color: null } }), ts: 1 })
    expect(cleanBoard({ gameId: 'g1' })).toBeNull()
  })
})
