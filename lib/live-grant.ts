import { createECDH, createHmac, createPrivateKey, sign, type KeyObject } from 'crypto'
import { GRANT_TTL_MS, grantText, type GrantReply, type KeyReply, type LiveGrant } from '@/lib/live-board'

/**
 * The server's half of trusted live scores (see lib/live-board.ts): one P-256
 * key pair, derived from the service-role key so there's nothing to set up.
 * Screens get the public half from /api/live-score-key.
 */
let cached: { from: string; priv: KeyObject; pub: string } | null = null

function serverKeys(env: Record<string, string | undefined> = process.env) {
  const from = env.SUPABASE_SERVICE_ROLE_KEY
  if (!from) return null
  if (cached?.from === from) return cached
  const seed = createHmac('sha256', from).update('live-score-grant/v1').digest()
  const ecdh = createECDH('prime256v1')
  ecdh.setPrivateKey(seed)
  const pub = ecdh.getPublicKey() // 0x04 | x | y
  const priv = createPrivateKey({
    format: 'jwk',
    key: {
      kty: 'EC', crv: 'P-256', d: seed.toString('base64url'),
      x: pub.subarray(1, 33).toString('base64url'), y: pub.subarray(33).toString('base64url'),
    },
  })
  return (cached = { from, priv, pub: pub.toString('base64url') })
}

export function liveScoreKey(env?: Record<string, string | undefined>): KeyReply | null {
  const k = serverKeys(env)
  return k && { key: k.pub, now: Date.now() }
}

/** A P-256 public key as the browser exports it: 65 bytes, starting 0x04. */
export const isDeviceKey = (v: unknown): v is string => typeof v === 'string' && /^B[A-Za-z0-9_-]{86}$/.test(v)

/** Only call this once the caller is known to be allowed to score this game. */
export function issueLiveGrant(
  input: { leagueId: string; gameId: string; deviceKey: string },
  env?: Record<string, string | undefined>,
): GrantReply | null {
  const k = serverKeys(env)
  if (!k) return null
  const now = Date.now()
  const exp = now + GRANT_TTL_MS
  const grant: LiveGrant = { l: input.leagueId, g: input.gameId, e: exp, k: input.deviceKey }
  const payload = Buffer.from(JSON.stringify(grant)).toString('base64url')
  const sig = sign('sha256', Buffer.from(grantText(payload)), { key: k.priv, dsaEncoding: 'ieee-p1363' })
  return { grant: `${payload}.${sig.toString('base64url')}`, exp, now }
}
