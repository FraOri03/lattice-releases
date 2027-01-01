/**
 * What may be put in the bucket, how large, and for how long a signature lives
 * (27.3.3, #565).
 *
 * Shared verbatim by the browser — which refuses before it hashes a byte — and
 * the transfer endpoints, which refuse regardless. A figure here is a policy a
 * reviewer can read in one place, not a constant in three.
 */

/** The objects a member puts in the bucket. Results are written by the worker, models by the operator. */
export type UploadKind = 'input' | 'asset'

export interface UploadPolicy {
  /** The largest object of this kind, in bytes. */
  readonly maxBytes: number
  /** The content types it may be. Anything else is refused by name. */
  readonly mime: readonly string[]
}

const MiB = 1024 * 1024

/**
 * Per kind. **No SVG, no HTML, no XML, no script** in either list — the F4
 * rule: a document with scripting is not a picture, and a bucket that served
 * one from a URL a browser opens would be a script host.
 */
export const UPLOAD_POLICY: Readonly<Record<UploadKind, UploadPolicy>> = {
  // An AI job's input: the formats an action takes (27.3.4 lifts the 3 MB inline cap).
  input: { maxBytes: 64 * MiB, mime: ['image/png', 'image/jpeg', 'image/webp'] },
  // A project asset's remote copy (27.3.8).
  asset: {
    maxBytes: 64 * MiB,
    mime: [
      'image/png',
      'image/jpeg',
      'image/webp',
      'image/gif',
      'image/avif',
      'application/pdf',
      'video/mp4',
      'video/webm',
      'audio/mpeg',
      'audio/wav',
      'audio/ogg',
    ],
  },
}

/** A presigned PUT: minutes, enough for a large upload on a slow line, never more. */
export const PUT_URL_SECONDS = 10 * 60
/**
 * A presigned GET for a browser: a minute (27.5.1, F16). The browser fetches
 * the moment it is answered, and a bucket checks a URL's expiry when a request
 * starts, so a slow download still finishes. What the minute bounds is the
 * same URL fetched again: the egress window counts a signing once, however
 * many times its URL is used while it lives. A worker's URL is bounded by its
 * job's deadline instead (27.3.4), and only the provider holds it.
 */
export const GET_URL_SECONDS = 60

/**
 * How long a job's stored input is kept after the job's deadline (27.3.4).
 *
 * The retention rule 27.4.3 (#573) wrote down for job inputs — "until the job
 * closes plus a grace period" — with the grace decided here, because the
 * disclosure has to quote it before anything is stored. A job closes at the
 * latest at its deadline, so the deadline is the bound used: the floor is
 * recorded on the object (`retainedUntil`) when a job is submitted on it, and
 * an object several jobs used keeps the latest of their floors. Removing what
 * is past its floor, and a day's grace, is the sweeper's (27.4.3,
 * `storageRetention.ts`), which an administrator applies — nothing here
 * deletes anything.
 */
export const INPUT_RETENTION_GRACE_MS = 24 * 60 * 60 * 1000

/** Until when an input a job runs on is kept, for a job that must end by `deadlineAt`. */
export function inputRetainedUntil(deadlineAt: number): number {
  return deadlineAt + INPUT_RETENTION_GRACE_MS
}

/**
 * What a hosted worker may file as a job's result (27.3.5, #567) — the one
 * object a member never writes. The worker holds no bucket key: it is handed a
 * PUT per result, signed for its key and this type, valid until the job's
 * deadline, and what arrives is checked when the job closes (its size and type,
 * by `HEAD`) and again when it is collected (its SHA-256, in the browser).
 *
 * PNG only, because that is what every shipped graph's output node saves and
 * what every manifest declares; `comfy/pipeline.test.ts` holds the manifests
 * to it. 64 MiB is the manifests' own ceiling.
 */
export const RESULT_POLICY = { maxBytes: 64 * MiB, mime: ['image/png'] as readonly string[] } as const

/**
 * How long a job's stored result is kept after the job (27.3.5).
 *
 * Long enough that a collection which failed — a closed tab, a dropped
 * connection, a full disk — can be tried again later at no cost; short enough
 * that the bucket is a transit and not a second library. The user's copy is
 * the one collected into the project, which outlives this. Recorded on the
 * object as its `retainedUntil` when the job closes; removing what is past it
 * is the sweeper's planned, audited apply (27.4.3).
 */
export const RESULT_RETENTION_MS = 7 * 24 * 60 * 60 * 1000

/** Until when a result filed by a job that closed at `closedAt` is kept. */
export function resultRetainedUntil(closedAt: number): number {
  return closedAt + RESULT_RETENTION_MS
}

/** Above this, an upload goes in parts — resumable, and retried a part at a time. */
export const MULTIPART_THRESHOLD = 16 * MiB
/** The size of every part but the last. S3's minimum is 5 MiB. */
export const PART_BYTES = 8 * MiB

/** Why an upload is refused before anything is signed, by name. */
export type UploadRefusal = 'too-large' | 'empty' | 'mime' | 'invalid'

/** The refusal for a declared upload, or null when the policy admits it. */
export function uploadRefusal(kind: UploadKind, size: unknown, contentType: unknown): UploadRefusal | null {
  const policy = UPLOAD_POLICY[kind]
  if (!policy) return 'invalid'
  if (typeof size !== 'number' || !Number.isInteger(size) || size < 0) return 'invalid'
  if (size === 0) return 'empty'
  if (size > policy.maxBytes) return 'too-large'
  if (typeof contentType !== 'string' || !policy.mime.includes(contentType.toLowerCase())) return 'mime'
  return null
}

/** How many parts an object of this size is uploaded in. */
export function partCount(size: number): number {
  return size > MULTIPART_THRESHOLD ? Math.ceil(size / PART_BYTES) : 1
}
