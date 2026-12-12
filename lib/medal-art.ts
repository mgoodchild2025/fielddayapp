/**
 * Medal and trophy drawings for generated images (the share card). SVG, as
 * data URIs, because the image renderer draws SVG through <img> and has no
 * emoji font. Our own drawings: a medal on a two-colour ribbon with a
 * shaded disc and its place number, and a gold cup for a division title.
 */

export type MedalKind = 'gold' | 'silver' | 'bronze' | 'title'

const METAL: Record<Exclude<MedalKind, 'title'>, { hi: string; mid: string; lo: string; rim: string; ink: string; num: string }> = {
  gold:   { hi: '#fff3b0', mid: '#e8b923', lo: '#a8740a', rim: '#8a5d05', ink: '#7a4f00', num: '1' },
  silver: { hi: '#ffffff', mid: '#c4cad3', lo: '#7d8592', rim: '#646b77', ink: '#4b525d', num: '2' },
  bronze: { hi: '#ffd2a8', mid: '#c27a3c', lo: '#7d4519', rim: '#6a3a14', ink: '#5a2f0f', num: '3' },
}

/** One medal or trophy, 80 × 112, as an SVG string. `ribbon` is the strap colour (the org's brand colour). */
export function medalSvg(kind: MedalKind, ribbon: string): string {
  const safeRibbon = /^#[0-9a-f]{6}$/i.test(ribbon) ? ribbon : '#2563eb'
  if (kind === 'title') return trophySvg()
  const m = METAL[kind]
  return `<svg xmlns="http://www.w3.org/2000/svg" width="80" height="112" viewBox="0 0 80 112">
<defs>
<radialGradient id="d" cx="0.35" cy="0.3" r="0.8"><stop offset="0" stop-color="${m.hi}"/><stop offset="0.45" stop-color="${m.mid}"/><stop offset="1" stop-color="${m.lo}"/></radialGradient>
<linearGradient id="r" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#000" stop-opacity="0.25"/><stop offset="0.5" stop-color="#fff" stop-opacity="0.15"/><stop offset="1" stop-color="#000" stop-opacity="0.25"/></linearGradient>
</defs>
<path d="M14 0 L34 0 L48 50 L30 54 Z" fill="${safeRibbon}"/>
<path d="M14 0 L34 0 L48 50 L30 54 Z" fill="url(#r)"/>
<path d="M66 0 L46 0 L32 50 L50 54 Z" fill="${safeRibbon}"/>
<path d="M66 0 L46 0 L32 50 L50 54 Z" fill="#000" fill-opacity="0.22"/>
<path d="M22 0 L26 0 L40 50 L37 51 Z" fill="#fff" fill-opacity="0.55"/>
<path d="M58 0 L54 0 L43 50 L46 51 Z" fill="#fff" fill-opacity="0.35"/>
<rect x="30" y="44" width="20" height="10" rx="2" fill="${m.rim}"/>
<circle cx="40" cy="80" r="30" fill="${m.rim}"/>
<circle cx="40" cy="80" r="27" fill="url(#d)"/>
<circle cx="40" cy="80" r="20" fill="none" stroke="${m.ink}" stroke-opacity="0.45" stroke-width="2"/>
<path d="M40 66 l3.2 6.6 7.2 1 -5.2 5 1.3 7.2 -6.5 -3.4 -6.5 3.4 1.3 -7.2 -5.2 -5 7.2 -1 Z" fill="${m.ink}" fill-opacity="0.18"/>
<text x="40" y="91" text-anchor="middle" font-family="Arial, Helvetica, sans-serif" font-weight="700" font-size="28" fill="${m.ink}">${m.num}</text>
<ellipse cx="31" cy="66" rx="9" ry="5" fill="#fff" fill-opacity="0.35" transform="rotate(-30 31 66)"/>
</svg>`
}

function trophySvg(): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="80" height="112" viewBox="0 0 80 112">
<defs>
<linearGradient id="g" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#a8740a"/><stop offset="0.35" stop-color="#fff3b0"/><stop offset="0.6" stop-color="#e8b923"/><stop offset="1" stop-color="#8a5d05"/></linearGradient>
</defs>
<path d="M16 28 C2 28 2 54 22 56" fill="none" stroke="#c9961a" stroke-width="5"/>
<path d="M64 28 C78 28 78 54 58 56" fill="none" stroke="#a8740a" stroke-width="5"/>
<path d="M14 18 L66 18 L62 48 C60 62 50 70 40 70 C30 70 20 62 18 48 Z" fill="url(#g)"/>
<rect x="12" y="14" width="56" height="7" rx="3" fill="#c9961a"/>
<rect x="35" y="70" width="10" height="14" fill="url(#g)"/>
<path d="M26 84 L54 84 L58 94 L22 94 Z" fill="url(#g)"/>
<rect x="18" y="94" width="44" height="12" rx="2" fill="#3b2a12"/>
<rect x="26" y="97" width="28" height="5" rx="1" fill="#e8b923" fill-opacity="0.8"/>
<path d="M40 30 l3.6 7.4 8.1 1.2 -5.9 5.7 1.4 8.1 -7.2 -3.8 -7.2 3.8 1.4 -8.1 -5.9 -5.7 8.1 -1.2 Z" fill="#7a4f00" fill-opacity="0.45"/>
<path d="M22 22 C22 40 26 52 32 60" fill="none" stroke="#fff" stroke-opacity="0.5" stroke-width="3"/>
</svg>`
}

export function medalDataUri(kind: MedalKind, ribbon: string): string {
  return `data:image/svg+xml;base64,${Buffer.from(medalSvg(kind, ribbon)).toString('base64')}`
}
