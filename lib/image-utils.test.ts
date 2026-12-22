import { describe, expect, it } from 'vitest'
import sharp from 'sharp'
import { prepareImage } from './image-utils'

const svg = (inner: string) => Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="40" height="20" viewBox="0 0 40 20">${inner}</svg>`)

describe('prepareImage', () => {
  it('stores an SVG as a picture drawn at full size, never as SVG', async () => {
    const r = await prepareImage(svg('<script>alert(1)</script><rect width="40" height="20" fill="red"/>'), 'image/svg+xml', { maxWidth: 800, maxHeight: 800 })
    expect(r).toMatchObject({ uploadType: 'image/webp', ext: 'webp' })
    expect(await sharp(r!.uploadBytes).metadata()).toMatchObject({ format: 'webp', width: 800, height: 400 })
    expect(r!.uploadBytes.includes('script')).toBe(false)
  })

  it('refuses an SVG it cannot draw', async () => {
    expect(await prepareImage(Buffer.from('<svg><script>alert(1)</script>'), 'image/svg+xml')).toBeNull()
  })

  it('never enlarges a photo, and leaves a GIF alone', async () => {
    const png = await sharp({ create: { width: 30, height: 10, channels: 3, background: 'blue' } }).png().toBuffer()
    const r = await prepareImage(png, 'image/png')
    expect((await sharp(r!.uploadBytes).metadata()).width).toBe(30)
    expect(await prepareImage(Buffer.from('GIF89a'), 'image/gif')).toMatchObject({ uploadType: 'image/gif', ext: 'gif' })
  })
})
