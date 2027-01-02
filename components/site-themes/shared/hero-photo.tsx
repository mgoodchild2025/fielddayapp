import Image from 'next/image'
import { canOptimizeImage } from '@/lib/image-src'

/**
 * The club's photo behind the home page banner, under a wash of the banner's
 * own colour so white text stays readable on any picture (darkest at the
 * bottom, where the small text is). The section needs `relative overflow-hidden`.
 */
export function HeroPhoto({ url, tint = 'var(--brand-secondary)' }: { url: string | null | undefined; tint?: string }) {
  if (!url) return null
  const wash = (share: number) => `color-mix(in srgb, color-mix(in srgb, ${tint} 75%, black) ${share}%, transparent)`
  return (
    <div aria-hidden="true" className="absolute inset-0">
      <Image src={url} alt="" fill priority sizes="100vw" className="object-cover" unoptimized={!canOptimizeImage(url)} />
      <div className="absolute inset-0" style={{ background: `linear-gradient(to bottom, ${wash(58)}, ${wash(82)})` }} />
    </div>
  )
}

/** The colour the banner fades into: the club's own, darkened so white text reads on it. */
export const heroShade = (tint = 'var(--brand-secondary)') => `color-mix(in srgb, ${tint} 75%, black)`

/**
 * The photo as the star: only the corner behind the text is darkened. On phones
 * and tablets it sits above the text, nearly whole; from `lg` it fills the banner with the
 * text at the bottom left. Cropped a little above centre, where faces are.
 */
export function HeroPhotoOpen({ url, preview = false }: { url: string; preview?: boolean }) {
  const shade = (share: number) => `color-mix(in srgb, ${heroShade()} ${share}%, transparent)`
  return (
    <div aria-hidden="true" className={preview ? 'absolute inset-0' : 'relative aspect-[4/3] sm:aspect-[16/9] lg:absolute lg:inset-0 lg:aspect-auto'}>
      <Image src={url} alt="" fill priority sizes="100vw" className="object-cover object-[50%_25%]" unoptimized={!canOptimizeImage(url)} />
      {!preview && <div className="absolute inset-x-0 bottom-0 h-1/4 lg:hidden" style={{ background: `linear-gradient(to top, ${shade(100)}, transparent)` }} />}
      <div
        className={`absolute inset-0 ${preview ? '' : 'hidden lg:block'}`}
        style={{ background: `linear-gradient(to top, ${shade(92)}, ${shade(66)} 28%, ${shade(30)} 50%, transparent 68%), radial-gradient(ellipse 75% 70% at 0% 100%, ${shade(75)} 30%, transparent)` }}
      />
    </div>
  )
}
