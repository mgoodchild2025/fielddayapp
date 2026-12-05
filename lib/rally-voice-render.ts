/**
 * Renders a Rally Point announcer clip with Kokoro (kokoro-js on onnxruntime-node — glibc only, which is why the app's
 * image is Debian, not Alpine). The model (~90 MB, q8) is fetched from Hugging Face on first use into /tmp, loaded once,
 * and let go after a few idle minutes so it doesn't sit in memory. One render at a time.
 */
import { finishClip, toWav, VOICE_IDS, VOICE_SPEED, type VoiceRequest } from './rally-voice'

type Audio = { audio: Float32Array; sampling_rate: number }
type Tts = {
  generate: (text: string, o: { voice: string; speed: number }) => Promise<Audio>
}
let model: Promise<Tts> | null = null
let idle: ReturnType<typeof setTimeout> | null = null
let chain: Promise<unknown> = Promise.resolve()
const IDLE_MS = 4 * 60_000

async function load(): Promise<Tts> {
  const tf = await import('@huggingface/transformers')
  tf.env.cacheDir = '/tmp/kokoro-cache'
  const { KokoroTTS } = await import('kokoro-js')
  return (await KokoroTTS.from_pretrained('onnx-community/Kokoro-82M-v1.0-ONNX', { dtype: 'q8', device: 'cpu' })) as unknown as Tts
}

export function renderVoice(req: VoiceRequest): Promise<Uint8Array> {
  const job = chain.then(async () => {
    if (idle) clearTimeout(idle)
    if (!model) { model = load(); model.catch(() => { model = null }) }
    const tts = await model
    try {
      const out = await tts.generate(req.text, { voice: VOICE_IDS[req.voice], speed: VOICE_SPEED[req.voice] })
      const clip = finishClip(out.audio, out.sampling_rate)
      if (!clip.length) throw new Error('silent render')
      return toWav(clip, out.sampling_rate)
    } finally {
      idle = setTimeout(() => { model = null }, IDLE_MS)
    }
  })
  chain = job.catch(() => {})
  return job
}
