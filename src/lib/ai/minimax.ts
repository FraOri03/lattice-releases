/**
 * What MiniMax makes films and pictures from, and what it asks for them (30.13).
 *
 * Read by both sides: the browser shows the choices and the price before anything
 * is asked for, and the server checks the same table before it passes a request on.
 * Only what MiniMax publishes a price for is offered, so that nobody is ever shown
 * a button without one.
 *
 * From https://platform.minimax.io/docs/api-reference/video-generation-v2-create
 * and https://platform.minimax.io/docs/guides/pricing, as read on 2026-12-23.
 */

export const FILM_RATIOS = ['21:9', '16:9', '4:3', '1:1', '3:4', '9:16'] as const
export type FilmRatio = (typeof FILM_RATIOS)[number]

interface FilmModel {
  name: string
  /** Dollars for a second of film, by resolution. */
  price: Readonly<Record<string, number>>
  seconds: readonly [number, number]
}
export const FILM_MODELS: Readonly<Record<string, FilmModel>> = {
  'MiniMax-H3': { name: 'H3', price: { '768P': 0.08, '2K': 0.13 }, seconds: [4, 15] },
  'MiniMax-H3-Highspeed': { name: 'H3 Highspeed', price: { '480P': 0.04, '768P': 0.06 }, seconds: [4, 15] },
  'MiniMax-H3-Lite': { name: 'H3 Lite', price: { '480P': 0.025, '768P': 0.04 }, seconds: [4, 15] },
  'MiniMax-H3-Max': { name: 'H3 Max', price: { '480P': 0.05, '768P': 0.08, '1080P': 0.16 }, seconds: [5, 15] },
  'MiniMax-H3-Max-Turbo': { name: 'H3 Max Turbo', price: { '480P': 0.025, '768P': 0.04, '1080P': 0.08 }, seconds: [5, 15] },
}
export const PICTURE_MODEL = 'MiniMax-H3-Image'
/** Dollars for a picture, by how large it is. */
export const PICTURE_AREAS: Readonly<Record<string, number>> = { '1K': 0.022, '2K': 0.023, '4K': 0.069 }

export const PROMPT_MOST = 7000
/** Both frames, as they travel: a function takes a body of 4.5 MB and no more. */
export const FRAMES_MOST = 3_800_000

export interface FilmAsk {
  prompt: string
  model: string
  resolution: string
  seconds: number
  /** Not asked when there is a frame: the film has the frame's shape. */
  ratio: FilmRatio
  sound: boolean
  /** JPEG data addresses. */
  first?: string
  last?: string
}
export interface PictureAsk {
  prompt: string
  area: string
  ratio: FilmRatio
}

export const filmPrice = (o: Pick<FilmAsk, 'model' | 'resolution' | 'seconds'>): number => (FILM_MODELS[o.model]?.price[o.resolution] ?? 0) * o.seconds
export const picturePrice = (o: Pick<PictureAsk, 'area'>): number => PICTURE_AREAS[o.area] ?? 0

/** A choice made of what a model has: moving to another one keeps what can be kept. */
export function settledFilm<T extends Pick<FilmAsk, 'model' | 'resolution' | 'seconds'>>(o: T): T {
  const model = Object.hasOwn(FILM_MODELS, o.model) ? o.model : 'MiniMax-H3'
  const { price, seconds } = FILM_MODELS[model]
  const has = Object.keys(price)
  return { ...o, model, resolution: has.includes(o.resolution) ? o.resolution : has.includes('768P') ? '768P' : has[0], seconds: Math.min(seconds[1], Math.max(seconds[0], Math.round(o.seconds) || seconds[0])) }
}

/** The nearest of the shapes there are. */
export const nearestRatio = (width: number, height: number): FilmRatio => {
  const far = (r: FilmRatio) => {
    const [w, h] = r.split(':').map(Number)
    return Math.abs(Math.log(w / h) - Math.log(width / height))
  }
  return [...FILM_RATIOS].sort((a, b) => far(a) - far(b))[0]
}

const FRAME = /^data:image\/jpeg;base64,[A-Za-z0-9+/]+=*$/
const words = (v: unknown): string | null => (typeof v === 'string' && v.trim() && v.length <= PROMPT_MOST ? v.trim() : null)
const ratioOf = (v: unknown): FilmRatio | null => ((FILM_RATIOS as readonly unknown[]).includes(v) ? (v as FilmRatio) : null)

/** A request as the server takes it, or what is wrong with it. */
export function readFilmAsk(raw: unknown): FilmAsk | string {
  const o = (raw ?? {}) as Record<string, unknown>
  const [prompt, ratio] = [words(o.prompt), ratioOf(o.ratio)]
  if (!prompt) return `prompt: words, up to ${PROMPT_MOST} characters.`
  if (typeof o.model !== 'string' || !Object.hasOwn(FILM_MODELS, o.model)) return 'model: not one that is offered.'
  const { price, seconds } = FILM_MODELS[o.model]
  if (typeof o.resolution !== 'string' || !Object.hasOwn(price, o.resolution)) return 'resolution: this model does not have it.'
  if (!Number.isInteger(o.seconds) || (o.seconds as number) < seconds[0] || (o.seconds as number) > seconds[1]) return `seconds: from ${seconds[0]} to ${seconds[1]}.`
  if (!ratio) return 'ratio: not one that is offered.'
  const frames: { first?: string; last?: string } = {}
  let size = 0
  for (const k of ['first', 'last'] as const) {
    const v = o[k]
    if (v === undefined) continue
    if (typeof v !== 'string' || (size += v.length) > FRAMES_MOST || !FRAME.test(v)) return `${k}: a JPEG, and not too large.`
    frames[k] = v
  }
  return { prompt, model: o.model, resolution: o.resolution, seconds: o.seconds as number, ratio, sound: o.sound !== false, ...frames }
}
export function readPictureAsk(raw: unknown): PictureAsk | string {
  const o = (raw ?? {}) as Record<string, unknown>
  const [prompt, ratio] = [words(o.prompt), ratioOf(o.ratio)]
  if (!prompt) return `prompt: words, up to ${PROMPT_MOST} characters.`
  if (typeof o.area !== 'string' || !Object.hasOwn(PICTURE_AREAS, o.area)) return 'area: not one that is offered.'
  return ratio ? { prompt, area: o.area, ratio } : 'ratio: not one that is offered.'
}

export const TASK_ID = /^[A-Za-z0-9_-]{1,80}$/
