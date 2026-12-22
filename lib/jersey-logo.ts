/**
 * Jersey logos. Unlike a team logo (shrunk to 800px), the file is kept exactly
 * as uploaded, privately, because the printer needs it; a PNG of it is made
 * for the previews. An SVG may carry script, so the original is stored as
 * octet-stream and only ever handed out as a download.
 */
import sharp from 'sharp'

export const JERSEY_BUCKET = 'jersey-logos'
export const JERSEY_LOGO_MAX = 10 * 1024 * 1024

export type LogoType = 'png' | 'jpeg' | 'webp' | 'svg' | 'pdf'
export const LOGO_CONTENT_TYPE: Record<LogoType, string> = {
  png: 'image/png', jpeg: 'image/jpeg', webp: 'image/webp', svg: 'application/octet-stream', pdf: 'application/pdf',
}
export const LOGO_EXT: Record<LogoType, string> = { png: 'png', jpeg: 'jpg', webp: 'webp', svg: 'svg', pdf: 'pdf' }

export interface ProcessedLogo {
  type: LogoType
  width: number | null
  height: number | null
  hasBackground: boolean | null
  preview: Buffer | null
}

/** Reads what the file really is (never the browser's word for it). Null = not a logo we can take. */
export async function processLogo(bytes: Buffer): Promise<ProcessedLogo | null> {
  if (bytes.subarray(0, 5).toString('latin1') === '%PDF-') {
    return { type: 'pdf', width: null, height: null, hasBackground: null, preview: null }
  }
  try {
    const meta = await sharp(bytes).metadata()
    const type = meta.format as LogoType
    if (!['png', 'jpeg', 'webp', 'svg'].includes(type)) return null
    const preview = await sharp(bytes)
      .rotate()
      .resize(1000, 1000, { fit: 'inside', withoutEnlargement: type !== 'svg' })
      .png()
      .toBuffer()
    const { isOpaque } = await sharp(preview).stats()
    const turned = (meta.orientation ?? 1) >= 5
    return {
      type,
      width: (turned ? meta.height : meta.width) ?? null,
      height: (turned ? meta.width : meta.height) ?? null,
      hasBackground: isOpaque,
      preview,
    }
  } catch {
    return null
  }
}

/** A download name that can't break out of the header or a zip folder. */
export function safeFileName(name: string): string {
  return name.normalize('NFKD').replace(/[^A-Za-z0-9 ._-]/g, '').replace(/\.{2,}/g, '.').trim().slice(0, 80) || 'file'
}
