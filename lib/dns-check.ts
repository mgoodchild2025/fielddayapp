import type { RailwayDnsRecord } from '@/lib/railway'

/**
 * Look up a CNAME record via Cloudflare's public DNS-over-HTTPS API.
 * Using DoH avoids relying on the Railway container's internal resolver,
 * which can't see public DNS the same way nslookup from outside does.
 */
export async function resolveCnameViaDoH(host: string): Promise<string[]> {
  try {
    const res = await fetch(
      `https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(host)}&type=CNAME`,
      { headers: { Accept: 'application/dns-json' }, signal: AbortSignal.timeout(5000) }
    )
    if (!res.ok) return []
    const json = await res.json() as { Answer?: Array<{ type: number; data: string }> }
    // DNS type 5 = CNAME
    return (json.Answer ?? []).filter(r => r.type === 5).map(r => r.data)
  } catch {
    return []
  }
}

/**
 * Look up TXT records via Cloudflare's public DNS-over-HTTPS API.
 * Returns all TXT record values for the given host.
 */
export async function resolveTxtViaDoH(host: string): Promise<string[]> {
  try {
    const res = await fetch(
      `https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(host)}&type=TXT`,
      { headers: { Accept: 'application/dns-json' }, signal: AbortSignal.timeout(5000) }
    )
    if (!res.ok) return []
    const json = await res.json() as { Answer?: Array<{ type: number; data: string }> }
    // DNS type 16 = TXT; Cloudflare wraps the value in quotes — strip them
    return (json.Answer ?? [])
      .filter(r => r.type === 16)
      .map(r => r.data.replace(/^"|"$/g, '').trim())
  } catch {
    return []
  }
}

/**
 * The public names a record could be under. Railway gives the host the way a
 * registrar's form wants it, relative to the registered domain: for
 * www.club.com that's "_railway-verify.www", which lives at
 * _railway-verify.www.club.com, not under www.club.com. So the host is tried
 * under the custom domain and each domain above it, then the domain itself.
 */
export function dnsLookupNames(hostlabel: string, customDomain?: string): string[] {
  const host = hostlabel.replace(/\.$/, '').toLowerCase()
  const domain = customDomain?.replace(/\.$/, '').toLowerCase()
  if (!domain) return [host]

  const labels = domain.split('.')
  const zones = labels.slice(0, -1).map((_, i) => labels.slice(i).join('.'))
  const full = zones.some((zone) => host === zone || host.endsWith(`.${zone}`))
  return [...new Set([...(full ? [host] : zones.map((zone) => `${host}.${zone}`)), domain])]
}

/**
 * Check each DNS record against public DNS and override PENDING → VALID
 * when the record resolves to the expected Railway target.
 *
 * Handles both CNAME and TXT records.
 */
export async function verifyCnameRecords(
  records: RailwayDnsRecord[],
  customDomain?: string,
): Promise<RailwayDnsRecord[]> {
  const normalize = (v: string) => v.replace(/\.$/, '').toLowerCase()

  return Promise.all(records.map(async (record) => {
    if (record.status === 'VALID') return record

    const { hostlabel, requiredValue, recordType } = record
    const expected = normalize(requiredValue)

    const candidates = dnsLookupNames(hostlabel, customDomain)

    if (recordType === 'CNAME') {
      for (const candidate of candidates) {
        const resolved = await resolveCnameViaDoH(candidate)
        console.log(`[dns-check] CNAME lookup "${candidate}" → [${resolved.join(', ')}] (expected: "${expected}")`)
        if (resolved.some(v => normalize(v) === expected)) {
          console.log(`[dns-check] ✓ CNAME VALID match on "${candidate}"`)
          return { ...record, status: 'VALID' as const }
        }
      }
      console.log(`[dns-check] ✗ CNAME no match — hostlabel="${hostlabel}" requiredValue="${requiredValue}" customDomain="${customDomain}"`)
    }

    if (recordType === 'TXT') {
      for (const candidate of candidates) {
        const resolved = await resolveTxtViaDoH(candidate)
        console.log(`[dns-check] TXT lookup "${candidate}" → [${resolved.join(', ')}] (expected: "${expected}")`)
        if (resolved.some(v => normalize(v) === expected)) {
          console.log(`[dns-check] ✓ TXT VALID match on "${candidate}"`)
          return { ...record, status: 'VALID' as const }
        }
      }
      console.log(`[dns-check] ✗ TXT no match — hostlabel="${hostlabel}" requiredValue="${requiredValue}" customDomain="${customDomain}"`)
    }

    return record
  }))
}
