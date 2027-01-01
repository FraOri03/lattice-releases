import type { ModelKind, ModelLicence } from './modelRegistry.js'

/**
 * Bringing a model in from the app (41.4, #858): what the browser asks and
 * what it is shown. The work is `api/_lib/modelIntake.ts`.
 */

/** What an administrator says a file is. */
export interface IntakeRequest {
  readonly registryId: string
  readonly revision: string
  readonly kind: Exclude<ModelKind, 'workflow'>
  readonly displayName: string
  readonly licence: ModelLicence
}

export type IntakeState =
  /** Reading the file and hashing it; an import is sent to the bucket as it is read. */
  | 'reading'
  /** An adopted file whose digest is known, being copied inside the bucket. */
  | 'copying'
  | 'done'
  /** Refused, with nothing left under `models/`. */
  | 'refused'

/** An intake as the browser sees it. */
export interface IntakeView {
  readonly id: string
  readonly ref: string
  readonly source: string
  readonly state: IntakeState
  readonly bytesDone: number
  readonly bytesTotal: number
  /** Why it was refused, or what stopped the last slice; the next one tries again. */
  readonly detail?: string
}

/** A Hugging Face file link, read into its parts, or null. A page (`blob`) and a download (`resolve`) are the same file. */
export function parseHuggingFaceLink(link: unknown): { readonly repo: string; readonly at: string; readonly path: string } | null {
  if (typeof link !== 'string' || link.length > 500) return null
  let url: URL
  try {
    url = new URL(link.trim())
  } catch {
    return null
  }
  if (url.protocol !== 'https:' || url.hostname !== 'huggingface.co' || url.port || url.username || url.password) return null
  const found = /^\/([\w.-]+\/[\w.-]+)\/(?:resolve|blob)\/([\w.-]+)\/([\w./%()+-]+\.safetensors)$/.exec(url.pathname)
  return found ? { repo: found[1], at: found[2], path: found[3] } : null
}

export function huggingFaceUrl(file: { readonly repo: string; readonly at: string; readonly path: string }): string {
  return `https://huggingface.co/${file.repo}/resolve/${file.at}/${file.path}`
}
