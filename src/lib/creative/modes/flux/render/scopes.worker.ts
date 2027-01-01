import { read, type Reading } from './scopes'

/** Measures a picture's colours apart from what draws the page (30.8). */
export interface ScopeRequest {
  id: number
  data: Uint8ClampedArray
  width: number
  height: number
}
export interface ScopeAnswer {
  id: number
  reading: Reading
}

self.onmessage = (e: MessageEvent<ScopeRequest>) => {
  const { id, data, width, height } = e.data
  const reading = read(data, width, height)
  const { luma, red, green, blue, chroma, histogram } = reading
  const answer: ScopeAnswer = { id, reading }
  ;(self as unknown as Worker).postMessage(answer, [luma, red, green, blue, chroma, histogram.red, histogram.green, histogram.blue].map((a) => a.buffer))
}
