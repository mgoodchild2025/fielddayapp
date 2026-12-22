import sharp from 'sharp'

export interface WebPOptions {
  /** Maximum width in px. Image is scaled down proportionally if wider. Default 1600. */
  maxWidth?: number
  /** Maximum height in px. Image is scaled down proportionally if taller. Default 1600. */
  maxHeight?: number
  /** WebP quality 1–100. Default 82. */
  quality?: number
}

/**
 * Convert an image buffer to WebP.
 *
 * Returns null (skip conversion) for GIFs — they may be animated, and sharp
 * can't preserve animation reliably. An SVG is drawn at the full target size.
 *
 * Also returns null when sharp fails (corrupt file, unsupported codec such as
 * HEIC bytes mislabelled as JPEG, or a decode that blows the memory budget) —
 * `prepareImage` then keeps the original bytes, so a bad conversion degrades to
 * an un-optimised upload instead of a thrown server action.
 */
export async function convertToWebP(
  input: ArrayBuffer | Buffer,
  mimeType: string,
  options: WebPOptions = {},
): Promise<{ buffer: Buffer; contentType: 'image/webp' } | null> {
  // Types we intentionally leave untouched
  if (mimeType === 'image/gif') return null

  const { maxWidth = 1600, maxHeight = 1600, quality = 82 } = options
  const buf = Buffer.isBuffer(input) ? input : Buffer.from(input)

  try {
    const webpBuffer = await sharp(buf)
      .rotate()  // auto-orient from EXIF before stripping metadata
      .resize(maxWidth, maxHeight, { fit: 'inside', withoutEnlargement: mimeType !== 'image/svg+xml' })
      .webp({ quality })
      .toBuffer()
    return { buffer: webpBuffer, contentType: 'image/webp' }
  } catch (err) {
    console.warn('[image-utils] WebP conversion failed, keeping original bytes:', err)
    return null
  }
}

const EXT: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif' }

export const UNREADABLE_IMAGE = 'We couldn’t read that image. Please upload a PNG or JPEG instead.'

/**
 * What to store for an uploaded image — the one path into our public buckets.
 *
 * An SVG can carry script, so it is only ever stored as the picture drawn from
 * it: null when it can't be drawn (tell the person UNREADABLE_IMAGE). The
 * extension comes from the vetted type, never from the file's name.
 */
export async function prepareImage(
  input: ArrayBuffer | Buffer,
  mimeType: string,
  options: WebPOptions = {},
): Promise<{ uploadBytes: Buffer; uploadType: string; ext: string } | null> {
  const converted = await convertToWebP(input, mimeType, options)
  if (converted) return { uploadBytes: converted.buffer, uploadType: converted.contentType, ext: 'webp' }
  const ext = EXT[mimeType]
  if (!ext) return null
  return { uploadBytes: Buffer.isBuffer(input) ? input : Buffer.from(input), uploadType: mimeType, ext }
}

/**
 * Rotate an image by the given degrees and return as WebP.
 * Degrees must be 90, 180, or 270 (clockwise).
 */
export async function rotateImage(
  input: ArrayBuffer | Buffer,
  degrees: 90 | 180 | 270,
): Promise<{ buffer: Buffer; contentType: 'image/webp' }> {
  const buf = Buffer.isBuffer(input) ? input : Buffer.from(input)
  const rotated = await sharp(buf)
    .rotate(degrees)
    .webp({ quality: 82 })
    .toBuffer()
  return { buffer: rotated, contentType: 'image/webp' }
}
