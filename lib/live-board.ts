/**
 * Live score broadcasts that can be trusted.
 *
 * The Realtime channel (`scoreboard:<leagueId>`) is public: the key that opens
 * it ships to every browser, so anyone can SEND on it. A screen therefore only
 * believes a board that carries two signatures:
 *
 *   g  a grant from our server (lib/live-grant.ts): "this device's key may
 *      broadcast this game of this event until e" — given only to someone who
 *      may enter that game's score
 *   s  the device's signature over d, the board itself (JSON text)
 *
 * Signing on the device keeps every point instant, with no trip to our server.
 * ts is on the server's clock, must go up for each game and must be recent, so
 * a recorded message can't be played back later.
 */

export type BoardData = {
  gameId: string
  court: string | null
  mode: 'free' | 'sets'
  teamA: { name: string; color: string | null }
  teamB: { name: string; color: string | null }
  a: number
  b: number
  setsWonA: number
  setsWonB: number
  setNumber: number
  final: boolean
  ts: number
}

export type LiveGrant = { l: string; g: string; e: number; k: string }
export type SignedBoard = { d: string; s: string; g: string }
/** The server's answers carry its clock, so a phone or TV with the wrong time still works. */
export type GrantReply = { grant: string; exp: number; now: number }
export type KeyReply = { key: string; now: number }

export const GRANT_TTL_MS = 12 * 60 * 60 * 1000
/** How far a board's time may be from the server's. */
export const MAX_SKEW_MS = 2 * 60 * 1000
const RETRY_MS = 10_000
const RENEW_BEFORE_MS = 60 * 60 * 1000

const CURVE = { name: 'ECDSA', namedCurve: 'P-256' } as const
const SIGN = { name: 'ECDSA', hash: 'SHA-256' } as const
const text = new TextEncoder()

export function toB64url(bytes: ArrayBuffer | Uint8Array): string {
  let s = ''
  for (const b of new Uint8Array(bytes)) s += String.fromCharCode(b)
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

export function fromB64url(s: string): Uint8Array<ArrayBuffer> {
  const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/'))
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

const importPublic = (key: string) => crypto.subtle.importKey('raw', fromB64url(key), CURVE, false, ['verify'])
const check = (key: CryptoKey, sig: string, data: string) =>
  crypto.subtle.verify(SIGN, key, fromB64url(sig), text.encode(data))

/** What a grant's signature covers (named, so it can never double as anything else). */
export const grantText = (payload: string) => `live-grant/v1.${payload}`

// ── Scorer's side ─────────────────────────────────────────────────────────────

/** Signs this device's boards, fetching and renewing its grant as needed. */
export function createBoardSigner(getGrant: (publicKey: string) => Promise<GrantReply | null>) {
  let keys: Promise<{ priv: CryptoKey; pub: string }> | null = null
  let grant: { text: string; exp: number; offset: number } | null = null
  let triedAt = -Infinity
  let lastTs = 0
  let queue: Promise<unknown> = Promise.resolve()

  const makeKeys = async () => {
    const pair = await crypto.subtle.generateKey(CURVE, false, ['sign', 'verify'])
    return { priv: pair.privateKey, pub: toB64url(await crypto.subtle.exportKey('raw', pair.publicKey)) }
  }

  async function signNow(board: Omit<BoardData, 'ts'>): Promise<SignedBoard | null> {
    keys ??= makeKeys()
    const { priv, pub } = await keys
    const left = grant ? grant.exp - (Date.now() + grant.offset) : 0
    if (left < RENEW_BEFORE_MS && Date.now() - triedAt >= RETRY_MS) {
      triedAt = Date.now()
      const r = await getGrant(pub).catch(() => null)
      if (r) grant = { text: r.grant, exp: r.exp, offset: r.now - Date.now() }
    }
    if (!grant) return null
    const ts = Math.max(Date.now() + grant.offset, lastTs + 1)
    if (ts >= grant.exp) return null
    lastTs = ts
    const d = JSON.stringify({ ...board, ts })
    return { d, s: toB64url(await crypto.subtle.sign(SIGN, priv, text.encode(d))), g: grant.text }
  }

  return {
    /** One at a time, so boards leave in the order they happened. Null = can't vouch for it right now. */
    sign(board: Omit<BoardData, 'ts'>): Promise<SignedBoard | null> {
      const next = queue.then(() => signNow(board)).catch(() => null)
      queue = next
      return next
    },
  }
}

// ── Screens' side ─────────────────────────────────────────────────────────────

const str = (v: unknown, max: number) => (typeof v === 'string' ? v.slice(0, max) : null)
const count = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? Math.max(0, Math.min(999, Math.floor(v))) : 0)
const team = (v: unknown) => {
  const t = (v && typeof v === 'object' ? v : {}) as { name?: unknown; color?: unknown }
  const color = str(t.color, 9)
  return { name: str(t.name, 80) ?? '', color: color && /^#[0-9a-f]{3,8}$/i.test(color) ? color : null }
}

/** The board as we'll draw it: known fields, sane values. */
export function cleanBoard(v: unknown): BoardData | null {
  if (!v || typeof v !== 'object') return null
  const b = v as Record<string, unknown>
  if (typeof b.gameId !== 'string' || typeof b.ts !== 'number' || !Number.isFinite(b.ts)) return null
  return {
    gameId: b.gameId,
    court: str(b.court, 60),
    mode: b.mode === 'sets' ? 'sets' : 'free',
    teamA: team(b.teamA), teamB: team(b.teamB),
    a: count(b.a), b: count(b.b),
    setsWonA: count(b.setsWonA), setsWonB: count(b.setsWonB),
    setNumber: count(b.setNumber),
    final: b.final === true,
    ts: b.ts,
  }
}

/** Reads one event's channel: hands back a board only when it can be believed. */
export function createBoardVerifier(leagueId: string, getKey: () => Promise<KeyReply | null>) {
  let server: { key: CryptoKey; offset: number } | null = null
  let triedAt = -Infinity
  let loading: Promise<void> | null = null
  const grants = new Map<string, Promise<{ grant: LiveGrant; key: CryptoKey } | null>>()
  const lastTs = new Map<string, number>()
  let pending = 0

  /** Fetch the server's key and clock, at most every RETRY_MS. */
  function load(): Promise<void> {
    if (loading) return loading
    if (Date.now() - triedAt < RETRY_MS) return Promise.resolve()
    triedAt = Date.now()
    loading = (async () => {
      const r = await getKey().catch(() => null)
      if (r) server = { key: await importPublic(r.key), offset: r.now - Date.now() }
    })().catch(() => {}).finally(() => { loading = null })
    return loading
  }

  async function readGrant(g: string) {
    try {
      const [payload, sig] = g.split('.')
      if (!server || !sig || !(await check(server.key, sig, grantText(payload)))) return null
      const grant = JSON.parse(new TextDecoder().decode(fromB64url(payload))) as LiveGrant
      return grant.l === leagueId ? { grant, key: await importPublic(grant.k) } : null
    } catch {
      return null
    }
  }

  async function verify(msg: unknown): Promise<BoardData | null> {
    const m = msg as Partial<SignedBoard> | null
    if (typeof m?.d !== 'string' || typeof m.s !== 'string' || typeof m.g !== 'string') return null
    if (m.d.length > 2000 || m.s.length > 200 || m.g.length > 1000) return null
    if (!server) await load()
    if (!server) return null

    let known = grants.get(m.g)
    if (!known) {
      if (grants.size >= 200) grants.clear()
      known = readGrant(m.g)
      grants.set(m.g, known)
    }
    const g = await known
    if (!g) return null
    const signed = await check(g.key, m.s, m.d).catch(() => false)
    if (!signed) return null

    let board: BoardData | null = null
    try { board = cleanBoard(JSON.parse(m.d)) } catch { return null }
    if (!board || board.gameId !== g.grant.g || board.ts > g.grant.e) return null

    // Off by more than the allowance: this device's clock may have been
    // corrected since we compared it, so look again before turning it away.
    const recent = () => Math.abs(Date.now() + server!.offset - board!.ts) <= MAX_SKEW_MS
    if (!recent()) { await load(); if (!recent()) return null }
    if (board.ts <= (lastTs.get(board.gameId) ?? 0)) return null
    lastTs.set(board.gameId, board.ts)
    return board
  }

  return {
    async read(msg: unknown): Promise<BoardData | null> {
      if (pending >= 50) return null // a flood: don't let it pile up
      pending++
      try { return await verify(msg) } catch { return null } finally { pending-- }
    },
  }
}
