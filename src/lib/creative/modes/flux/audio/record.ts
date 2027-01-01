/** A voice recorded over the picture (30.9), as the browser records it. */
export interface Recording {
  /** The file, once it is stopped; null when nothing was said. */
  stop(): Promise<File | null>
}

const TYPES = ['audio/webm;codecs=pcm', 'audio/webm;codecs=opus', 'audio/mp4']

export async function record(name: string): Promise<Recording> {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: false, autoGainControl: false } })
  const mimeType = TYPES.find((t) => MediaRecorder.isTypeSupported(t))
  const recorder = new MediaRecorder(stream, { ...(mimeType ? { mimeType } : {}), audioBitsPerSecond: 192_000 })
  const parts: Blob[] = []
  recorder.ondataavailable = (e) => void (e.data.size && parts.push(e.data))
  const ended = new Promise<void>((r) => (recorder.onstop = () => r()))
  recorder.start(1000)
  return {
    async stop() {
      if (recorder.state !== 'inactive') recorder.stop()
      await ended
      // the light of the microphone goes out with it
      for (const track of stream.getTracks()) track.stop()
      const type = (recorder.mimeType || mimeType || 'audio/webm').split(';')[0]
      return parts.length ? new File(parts, `${name}.${type.endsWith('mp4') ? 'm4a' : 'webm'}`, { type }) : null
    },
  }
}
