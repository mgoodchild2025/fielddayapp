'use client'

import { useRef, useState } from 'react'
import { toast } from 'sonner'
import { removeHeroPhoto, uploadHeroPhoto } from '@/actions/website'
import { HeroPhoto, HeroPhotoOpen } from '@/components/site-themes/shared/hero-photo'
import { UploadStatus } from '@/components/ui/upload-status'
import { undoableRemove } from '@/components/ui/use-undoable-remove'
import { safeAction } from '@/lib/action-errors'

/** Saves by itself, as soon as a photo is picked — it isn't part of the form around it. */
export function HeroPhotoField({ initialUrl, tint, title, open = false }: { initialUrl: string | null; tint: string; title: string; open?: boolean }) {
  const [url, setUrl] = useState(initialUrl)
  const [file, setFile] = useState<File | null>(null)
  const [error, setError] = useState<string | null>(null)
  const input = useRef<HTMLInputElement>(null)

  async function pick(picked: File | undefined) {
    if (!picked) return
    setError(null)
    if (picked.size > 10 * 1024 * 1024) { setError('That photo is over 10 MB. Please pick a smaller one.'); return }
    setFile(picked)
    const fd = new FormData()
    fd.append('photo', picked)
    const res = await safeAction(uploadHeroPhoto(fd))
    setFile(null)
    if (input.current) input.current.value = ''
    if (res.error || !('url' in res) || !res.url) { setError(res.error ?? 'The photo wasn’t saved. Please try again.'); return }
    setUrl(res.url)
    toast.success('Home page photo saved')
  }

  function remove() {
    if (!url) return
    const was = url
    setUrl(null)
    undoableRemove({ label: 'Home page photo removed', restore: () => setUrl(was), commit: () => removeHeroPhoto(was) })
  }

  const stop = (e: React.SyntheticEvent) => e.stopPropagation() // not an unsaved edit of the form

  return (
    <div onInput={stop}>
      <p className="text-sm font-medium text-gray-700 mb-1">Photo</p>
      <div className={`relative overflow-hidden rounded-lg aspect-[16/7] flex ${open && url ? 'items-end justify-start' : 'items-center justify-center'}`} style={{ backgroundColor: tint }}>
        {open && url ? <HeroPhotoOpen url={url} preview /> : <HeroPhoto url={url} tint={tint} />}
        <p className="relative p-4 text-center text-xl sm:text-2xl font-bold uppercase text-white" style={{ fontFamily: 'var(--brand-heading-font)' }}>{title}</p>
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <input
          ref={input} type="file" accept="image/jpeg,image/png,image/webp" className="hidden" aria-label="Home page photo"
          onChange={(e) => { stop(e); pick(e.target.files?.[0]) }}
        />
        <button type="button" data-no-dirty="" disabled={!!file} onClick={() => input.current?.click()}
          className="press inline-flex items-center min-h-10 px-4 text-sm font-medium border rounded-md hover:bg-gray-50 disabled:opacity-60">
          {url ? 'Change photo' : 'Add a photo'}
        </button>
        {url && !file && (
          <button type="button" data-no-dirty="" onClick={remove} className="press inline-flex items-center min-h-10 px-3 text-sm font-medium text-red-600 rounded-md hover:bg-red-50">
            Remove
          </button>
        )}
        <UploadStatus active={!!file} label="Uploading photo" file={file ?? undefined} />
      </div>
      {error && <p role="alert" className="mt-1 text-sm text-red-600">{error}</p>}
      <p className="text-xs text-gray-500 mt-1">{open
        ? 'A wide photo works best, with faces in the top half: the words go along the bottom.'
        : 'A wide photo works best, with people near the middle: phones crop the sides.'} Up to 10 MB. Saves right away.</p>
    </div>
  )
}
