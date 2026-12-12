import { announce } from '@/lib/announce'

/**
 * Hands a generated PNG to the phone's share sheet (Instagram, Messages, Save
 * Image), or downloads it where the browser can't share files. Closing the
 * share sheet isn't a failure. Throws when the image couldn't be made.
 */
export async function shareImage(src: string, fileName: string, title: string, downloadedNote = 'Image downloaded'): Promise<void> {
  const res = await fetch(src, { cache: 'no-store' })
  if (!res.ok) throw new Error(String(res.status))
  const blob = await res.blob()
  const file = new File([blob], fileName, { type: 'image/png' })
  if (navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title })
    } catch (e) {
      if ((e as DOMException)?.name !== 'AbortError') throw e
    }
    return
  }
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = fileName
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 5000)
  announce(downloadedNote)
}
