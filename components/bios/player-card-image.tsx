import type { CardImageModel } from '@/lib/player-card-image'

/**
 * The shareable player card, drawn for next/og (Satori: flexbox only, every
 * div with more than one child is display:flex, no emoji).
 *  - `post`: 1080×1350, the Instagram portrait size people save and post.
 *  - `preview`: 1200×630, what a pasted link unfurls to.
 */

const GOLD = '#e9c96a'
/** The photo box on the 1080×1350 card (the server crops the photo to it). */
export const POST_PHOTO = { width: 980, height: 660 } as const
const MEDAL_COLOURS = { gold: '#e9c96a', silver: '#c9ced6', bronze: '#c98a55', titles: '#8fb3ff' }

function Photo({ photo, initial, accent, width, height, fontSize }: {
  photo: string | null; initial: string; accent: string; width: number; height: number; fontSize: number
}) {
  return photo ? (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={photo} width={width} height={height} alt="" style={{ width, height, objectFit: 'cover' }} />
  ) : (
    <div style={{ display: 'flex', width, height, alignItems: 'center', justifyContent: 'center', background: `linear-gradient(160deg, ${accent}, #0b1220)`, fontSize, fontWeight: 900, color: 'rgba(255,255,255,0.35)' }}>
      {initial}
    </div>
  )
}

function Ribbon({ m, size }: { m: CardImageModel; size: number }) {
  const label = m.champion ? 'Champion' : m.rookie ? 'Rookie' : null
  if (!label) return null
  return (
    <div style={{ display: 'flex', padding: `${size * 0.3}px ${size * 0.8}px`, borderRadius: 999, background: m.champion ? GOLD : 'white', color: '#0b1220', fontSize: size, fontWeight: 800, letterSpacing: size * 0.15, textTransform: 'uppercase' }}>
      {label}
    </div>
  )
}

function MedalDots({ m, size }: { m: CardImageModel; size: number }) {
  const kinds = (['gold', 'silver', 'bronze', 'titles'] as const).filter((k) => m.medals[k] > 0)
  if (kinds.length === 0) return null
  return (
    <div style={{ display: 'flex', gap: size * 0.6 }}>
      {kinds.map((k) => (
        <div key={k} style={{ display: 'flex', alignItems: 'center', gap: size * 0.25 }}>
          <div style={{ display: 'flex', width: size, height: size, borderRadius: size, background: MEDAL_COLOURS[k], border: '3px solid rgba(255,255,255,0.5)' }} />
          <div style={{ display: 'flex', fontSize: size * 0.9, fontWeight: 800 }}>{`×${m.medals[k]}`}</div>
        </div>
      ))}
    </div>
  )
}

export function PlayerCardImage({ m, photo, orgName, accent, onAccent, variant }: {
  m: CardImageModel; photo: string | null; orgName: string
  /** The org's brand colour, and the text colour that reads on it. */
  accent: string; onAccent: string
  variant: 'post' | 'preview'
}) {
  const frame = m.champion ? GOLD : accent
  if (variant === 'preview') {
    return (
      <div style={{ width: '100%', height: '100%', display: 'flex', background: '#0b1220', color: 'white', fontFamily: 'Inter, sans-serif' }}>
        <div style={{ display: 'flex', width: 460, height: 630, borderRight: `10px solid ${frame}` }}>
          <Photo photo={photo} initial={m.initial} accent={accent} width={450} height={630} fontSize={260} />
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', flex: 1, padding: '56px 60px' }}>
          <div style={{ display: 'flex', fontSize: 26, letterSpacing: 5, textTransform: 'uppercase', color: 'rgba(255,255,255,0.6)' }}>{orgName}</div>
          <div style={{ display: 'flex', marginTop: 22 }}><Ribbon m={m} size={22} /></div>
          <div style={{ display: 'flex', marginTop: 18, fontSize: m.name.length > 18 ? 58 : 72, fontWeight: 900, lineHeight: 1.02, letterSpacing: -2, textTransform: 'uppercase' }}>{m.name}</div>
          {(m.numberLine || m.teamName) && (
            <div style={{ display: 'flex', marginTop: 16, fontSize: 30, fontWeight: 600, color: 'rgba(255,255,255,0.85)' }}>
              {[m.numberLine, m.teamName].filter(Boolean).join(' · ')}
            </div>
          )}
          <div style={{ display: 'flex', marginTop: 'auto', gap: 40 }}>
            {m.stats.map((s) => (
              <div key={s.label} style={{ display: 'flex', flexDirection: 'column' }}>
                <div style={{ display: 'flex', fontSize: 56, fontWeight: 900, lineHeight: 1 }}>{s.value}</div>
                <div style={{ display: 'flex', marginTop: 6, fontSize: 20, letterSpacing: 3, textTransform: 'uppercase', color: 'rgba(255,255,255,0.6)' }}>{s.label}</div>
              </div>
            ))}
          </div>
        </div>
      </div>
    )
  }

  return (
    <div style={{ width: '100%', height: '100%', display: 'flex', flexDirection: 'column', background: '#0b1220', color: 'white', fontFamily: 'Inter, sans-serif', padding: 40 }}>
      <div style={{ display: 'flex', flexDirection: 'column', flex: 1, borderRadius: 36, border: `10px solid ${frame}`, overflow: 'hidden', background: '#111a2e' }}>
        {/* The photo, clear of text: a face can be anywhere in it. Only the
            badge and medals sit on it, in the top corners. */}
        <div style={{ display: 'flex', position: 'relative', width: 980, height: POST_PHOTO.height }}>
          <Photo photo={photo} initial={m.initial} accent={accent} width={980} height={POST_PHOTO.height} fontSize={380} />
          <div style={{ display: 'flex', position: 'absolute', left: 0, right: 0, bottom: 0, height: 90, background: 'linear-gradient(180deg, rgba(17,26,46,0) 0%, #111a2e 100%)' }} />
          <div style={{ display: 'flex', position: 'absolute', top: 36, left: 40, right: 40, justifyContent: 'space-between', alignItems: 'center' }}>
            <Ribbon m={m} size={30} />
            {/* Medals on a dark pill so they read over any picture. */}
            {(m.medals.gold + m.medals.silver + m.medals.bronze + m.medals.titles) > 0 && (
              <div style={{ display: 'flex', padding: '10px 20px', borderRadius: 999, background: 'rgba(11,18,32,0.72)' }}>
                <MedalDots m={m} size={30} />
              </div>
            )}
          </div>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', flex: 1, padding: '6px 48px 36px' }}>
          {(m.numberLine || m.teamName) && (
            <div style={{ display: 'flex' }}>
              <div style={{ display: 'flex', padding: '8px 18px', background: accent, color: onAccent, fontSize: 28, fontWeight: 700, letterSpacing: 4, textTransform: 'uppercase' }}>
                {[m.teamName, m.numberLine].filter(Boolean).join(' · ')}
              </div>
            </div>
          )}
          <div style={{ display: 'flex', marginTop: 14, fontSize: m.name.length > 16 ? 80 : 104, fontWeight: 900, lineHeight: 0.98, letterSpacing: -3, textTransform: 'uppercase' }}>{m.name}</div>
          {m.meta && <div style={{ display: 'flex', marginTop: 16, fontSize: 28, letterSpacing: 3, textTransform: 'uppercase', color: 'rgba(255,255,255,0.65)' }}>{m.meta}</div>}
          {m.tagline && <div style={{ display: 'flex', marginTop: 8, fontSize: 28, fontStyle: 'italic', color: 'rgba(255,255,255,0.85)', lineHeight: 1.3 }}>{`“${m.tagline}”`}</div>}
          <div style={{ display: 'flex', flexDirection: 'column', marginTop: 'auto', paddingTop: 16 }}>
            <div style={{ display: 'flex', gap: 56 }}>
              {m.stats.map((s) => (
                <div key={s.label} style={{ display: 'flex', flexDirection: 'column' }}>
                  <div style={{ display: 'flex', fontSize: 76, fontWeight: 900, lineHeight: 1 }}>{s.value}</div>
                  <div style={{ display: 'flex', marginTop: 6, fontSize: 22, letterSpacing: 3, textTransform: 'uppercase', color: 'rgba(255,255,255,0.6)' }}>{s.label}</div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
      <div style={{ display: 'flex', justifyContent: 'center', marginTop: 22, fontSize: 28, letterSpacing: 6, textTransform: 'uppercase', color: 'rgba(255,255,255,0.6)' }}>{orgName}</div>
    </div>
  )
}
