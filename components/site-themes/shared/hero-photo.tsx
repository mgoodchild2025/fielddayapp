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
