import type { AudioCodec } from 'mediabunny'

/**
 * Sound the browser has no encoder for (30.15). Chromium has no FLAC, and of AAC
 * what the system has: up to 192 kb/s on Windows, none on Linux. So the app has its
 * own of both, which work in a process of their own. They are fetched when a film is
 * written that needs one, not before; docs/encoder-licensing.md says whose they are.
 */
const OWN: Partial<Record<AudioCodec, () => Promise<unknown>>> = {
  aac: () => import('@mediabunny/aac-encoder').then((m) => m.registerAacEncoder()),
  flac: () => import('@mediabunny/flac-encoder').then((m) => m.registerFlacEncoder()),
}
const fetched = new Map<AudioCodec, Promise<unknown>>()

type Asked = { numberOfChannels: number; sampleRate: number; bitrate: number }
const native = async (codec: AudioCodec, o: Asked) => (await import('./writing')).canEncodeAudio(codec, o).catch(() => false)

/** Whether a sound can be written in this, by the browser or by the app. */
export const canWriteSound = async (codec: AudioCodec, o: Asked): Promise<boolean> => (!!OWN[codec] && typeof WebAssembly !== 'undefined' && typeof Worker !== 'undefined') || native(codec, o)

/** The browser's own is quicker where there is one: where there is none, the app's is made ready. */
export async function readySound(codec: AudioCodec, o: Asked): Promise<void> {
  const own = OWN[codec]
  if (!own || (await native(codec, o))) return
  const coming = fetched.get(codec) ?? own()
  fetched.set(codec, coming)
  // a connection that failed is tried again the next time
  await coming.catch((e) => {
    fetched.delete(codec)
    throw e
  })
}
