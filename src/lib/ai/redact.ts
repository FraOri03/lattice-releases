/**
 * Redaction by construction (21.11).
 *
 * The AI subsystem is the one surface of this app that holds a paid
 * credential, and it is also the one that produces the most diagnostic
 * text: an upstream's error body, a failure detail meant for a bug report,
 * a log line about a job that would not close. Every one of those is a
 * place a secret can end up by accident, and "we were careful" is not a
 * property anybody can check a year later.
 *
 * So the rule is inverted. Nothing formats a secret and then remembers to
 * strip it: every log line, every error body and every trace field goes
 * through {@link redactText} or {@link redactValue} on the way out, and
 * `redact.test.ts` asserts the shapes rather than trusting a review.
 *
 * ## What counts as a secret here
 *
 *  - **Provider credentials** — the RunPod key, and anything shaped like
 *    one of the vendor keys a user may paste (`sk-…`, `sk-ant-…`, `AIza…`).
 *  - **Our own capabilities** — the signed ticket that authorises polling a
 *    job, and the callback token in a webhook URL. Neither is a password,
 *    and both are enough to act on somebody else's job.
 *  - **Session material** — the session cookie, the CSRF token, a Google
 *    access token, anything shaped like a JWT.
 *  - **Inline input bytes** — the base64 of an uploaded image. Not a secret
 *    in the credential sense, and absolutely not something to write into a
 *    log: it is the user's picture, and it is megabytes long.
 *
 * ## What is deliberately NOT redacted
 *
 * The user's own prompt, in the places the user is the reader — the repro
 * kit they copy, the provenance shown on their own asset. Redaction here is
 * about *logs, errors and telemetry*: text that leaves the user's control
 * and lands somewhere they cannot see. Stripping a prompt out of the repro
 * kit would make the kit unable to reproduce anything, which is the whole
 * of its job. {@link redactValue} does drop prompts from log records,
 * because a log line is exactly the place a prompt should not appear.
 *
 * Dependency-free, and shared verbatim by the browser and the endpoints.
 */

export const AI_REDACTED = '[redacted]'

/**
 * Field names whose VALUE is never shown, whatever it looks like.
 *
 * Matched case-insensitively on the whole key and on a few suffixes, so
 * `apiKey`, `RUNPOD_API_KEY`, `googleToken` and `x-lattice-csrf` are all
 * caught by one list rather than by three spellings of each.
 */
export const AI_SECRET_KEYS: readonly string[] = [
  'key',
  'apikey',
  'api_key',
  /*
   * The RunPod pair a caller relays (BYOK). `providerKey` is not caught by
   * the suffix rule below — `key` is too short to be one safely — so it is
   * named here rather than left to a coincidence of spelling. The endpoint
   * id joins it: it is not a credential on its own, but it names a worker in
   * somebody's private account and a log has no use for it.
   */
  'providerkey',
  'providerendpoint',
  'secret',
  'password',
  'passwd',
  'token',
  /*
   * The field a BYOK key travels in on `/api/ai/language` (21.8). Named
   * here rather than left to the value patterns, because those recognise
   * the vendor shapes that exist today — `sk-…`, `sk-ant-…`, `AIza…` — and
   * a credential is a credential whatever the next vendor decides its keys
   * look like. The suffix rule cannot reach it: `key` is too short to match
   * on, by design (21.12, #267).
   */
  'vendorkey',
  'vendor_key',
  'accesstoken',
  'access_token',
  'refreshtoken',
  'refresh_token',
  'googletoken',
  'idtoken',
  'id_token',
  'authorization',
  'auth',
  'cookie',
  'csrf',
  'ticket',
  'cb',
  'callbacktoken',
  'session',
  'credential',
  'credentials',
  'signature',
  'base64',
  /*
   * The DIGESTS, added by 31.2 because the suffix rule cannot reach them:
   * `tokenHash` ends in `hash`, not in `token`, and `sessionId` ends in
   * `id`. A digest is not a usable credential, which is exactly why one
   * ends up pasted into a diff without a second thought — and a trail that
   * holds the hash of a live invitation token has recorded which row it
   * opens, permanently and for every reader of the trail.
   *
   * `sessionid` is here for a different reason: it is not secret at all, it
   * is a correlator. An audit entry carrying one lets anybody who can read
   * the trail tie an operator's actions to a specific device, and the trail
   * already says who they were.
   */
  'tokenhash',
  'csrfhash',
  'codehash',
  'sessionid',
  /*
   * Object-storage credentials (27.2.5). S3 calls the pair `accessKeyId` /
   * `secretAccessKey`; Backblaze's native API calls the secret half an
   * `applicationKey`. The key ID is not secret alone, but it names the account
   * and the role, and a log has no use for it — the same reasoning as
   * `providerendpoint` above.
   */
  'accesskeyid',
  'access_key_id',
  'secretaccesskey',
  'secret_access_key',
  'applicationkey',
  'application_key',
  'applicationkeyid',
  'sessiontoken',
]

/** Field names that carry the user's own words, which a log has no use for. */
export const AI_PRIVATE_KEYS: readonly string[] = [
  'prompt',
  'negativeprompt',
  'negative_prompt',
]

/**
 * The patterns, applied to free text.
 *
 * Ordered longest-context first: `Authorization: Bearer …` has to be caught
 * before the bare-token rules, or the header name survives with a redacted
 * value that no longer explains itself.
 */
const PATTERNS: readonly { readonly re: RegExp; readonly with: string }[] = [
  // `Authorization: Bearer rpa_live_…`.
  { re: /\b(authorization\s*[:=]\s*)(bearer\s+)?\S+/gi, with: `$1$2${AI_REDACTED}` },
  { re: /\b(bearer)\s+[A-Za-z0-9._~+/=-]{8,}/gi, with: `$1 ${AI_REDACTED}` },
  // Any query parameter whose NAME says it carries a credential.
  {
    re: /\b(cb|ticket|token|key|api[-_]?key|access[-_]?token|signature|sig)=[^&\s"'`]+/gi,
    with: `$1=${AI_REDACTED}`,
  },
  /*
   * A presigned URL's own parameters (27.2.5). A presigned URL is a bearer
   * credential until it expires, and its signature travels in the query
   * string: `X-Amz-Signature` is caught by the rule above, and these two are
   * not — the credential scope names the access key ID, and the security token
   * is a credential in its own right.
   */
  {
    re: /\b(X-Amz-(?:Credential|Security-Token|Signature))=[^&\s"'`]+/gi,
    with: `$1=${AI_REDACTED}`,
  },
  /*
   * What an S3-compatible store echoes when it refuses a signature (27.6.1):
   * the string it expected signed, the signature it was given, the canonical
   * request and the key ID. No one of them is a secret, but together they are
   * the material a signed request is replayed from, and an upstream's error
   * body is exactly where they would reach a log line. The closing tag is
   * matched by name rather than by back-reference.
   */
  {
    re: /<(StringToSign|StringToSignBytes|SignatureProvided|CanonicalRequest|CanonicalRequestBytes|AWSAccessKeyId)>[^<]*<[/](?:StringToSign|StringToSignBytes|SignatureProvided|CanonicalRequest|CanonicalRequestBytes|AWSAccessKeyId)>/gi,
    with: `<$1>${AI_REDACTED}</$1>`,
  },
  // The session cookie and the CSRF header, wherever they are quoted.
  { re: /\blattice_session=[^;\s"'`]+/gi, with: `lattice_session=${AI_REDACTED}` },
  { re: /\b(x-lattice-csrf\s*[:=]\s*)\S+/gi, with: `$1${AI_REDACTED}` },
  // Vendor key shapes: OpenAI/Anthropic `sk-…`, Google `AIza…`, RunPod `rpa_…`.
  { re: /\bsk-(?:ant-|proj-)?[A-Za-z0-9_-]{16,}/g, with: AI_REDACTED },
  { re: /\bAIza[A-Za-z0-9_-]{20,}/g, with: AI_REDACTED },
  { re: /\brpa?_[A-Za-z0-9]{16,}/gi, with: AI_REDACTED },
  // An AWS-style access key ID (S3-compatible stores reuse the shape).
  { re: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g, with: AI_REDACTED },
  // A Backblaze B2 application key: `K00…`, thirty-one characters.
  { re: /\bK00\d[A-Za-z0-9+/]{27}\b/g, with: AI_REDACTED },
  // A Google OAuth access token.
  { re: /\bya29\.[A-Za-z0-9._-]{10,}/g, with: AI_REDACTED },
  // A JWT — the Supabase service key and any Google id token are these.
  { re: /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g, with: AI_REDACTED },
  /*
   * Our own ticket, in every grammar it has been minted in — matched on the
   * exact grammar rather than on "looks base64", because the alternative would
   * swallow ordinary words, and a redaction that eats prose is one people
   * work around:
   *
   *   v1.<gpuClass>.<expiry>.<signature>
   *   v2.<gpuClass>.<onUserKey>.<expiry>.<signature>          (BYOK, 21.x)
   *   v3.<kid>.<gpuClass>.<onUserKey>.<expiry>.<signature>    (key ids, 27.2.5)
   *
   * Until #603 only the first was here, and every ticket minted since BYOK
   * passed through a log line intact.
   */
  {
    re: /\b(?:v1\.|v2\.|v3\.[A-Za-z0-9_-]{8}\.)(?:light|standard|heavy)\.(?:[01]\.)?\d{10,}\.[A-Za-z0-9_-]{16,}/g,
    with: AI_REDACTED,
  },
  // Our own callback token, `v3.<kid>.<token>.<signature>`, outside a `cb=`.
  { re: /\bv3\.[A-Za-z0-9_-]{8}\.[A-Za-z0-9_-]{24,}\.[A-Za-z0-9_-]{16,}/g, with: AI_REDACTED },
  // A long unbroken base64 run: an inline input, or a signed blob.
  { re: /\b[A-Za-z0-9+/]{80,}={0,2}/g, with: AI_REDACTED },
  // A data URL carrying bytes.
  { re: /\bdata:[\w./+-]+;base64,[A-Za-z0-9+/=]+/gi, with: `data:${AI_REDACTED}` },
]

/**
 * Flatten the characters that let one log line pretend to be two.
 *
 * A trace id is validated against its own grammar, but free text — an
 * upstream's error body, a filename, a vendor's message — is not, and a
 * newline in it forges a log entry (CWE-117). Terminal escapes go the same
 * way: an escape sequence can hide the line that follows it.
 *
 * Written as a code-point comparison rather than a character class on
 * purpose. A regex literal holding real control characters is a file that
 * tools read as binary, and the next person to open it cannot see what the
 * class contains.
 */
function flattenControls(value: string): string {
  let out = ''
  for (const ch of value) {
    const code = ch.codePointAt(0) ?? 0
    out += code < 0x20 || code === 0x7f ? ' ' : ch
  }
  return out
}

/** How much of any one string survives. Enough to diagnose, not to dump. */
const MAX_TEXT = 600

/**
 * Scrub a string for a log line, an error body, or a trace field.
 *
 * Idempotent: running it twice produces the same text, which matters
 * because a detail is redacted where it is created and may be redacted
 * again where it is written.
 */
export function redactText(value: string): string {
  let out = flattenControls(value)
  for (const pattern of PATTERNS) out = out.replace(pattern.re, pattern.with)
  return out.length > MAX_TEXT ? `${out.slice(0, MAX_TEXT)}…` : out
}

function normaliseKey(key: string): string {
  return key.toLowerCase().replace(/[^a-z0-9_]/g, '')
}

function isSecretKey(key: string): boolean {
  const lower = normaliseKey(key)
  if (AI_SECRET_KEYS.includes(lower)) return true
  /*
   * `runpodApiKey`, `sessionToken`, `callbackSignature` — a suffix is
   * enough, and matching on one rather than enumerating every compound is
   * what keeps this list from going stale the next time a field is added.
   * Short names are excluded from the suffix rule: `cb` would make
   * `workflowCb` secret and, worse, so would any word ending in those two
   * letters.
   */
  return AI_SECRET_KEYS.some((name) => name.length >= 5 && lower.endsWith(name))
}

function isPrivateKey(key: string): boolean {
  return AI_PRIVATE_KEYS.includes(normaliseKey(key))
}

/** Objects deeper than this are summarised rather than walked. */
const MAX_DEPTH = 4
/** Arrays longer than this are truncated: a log line is not a dataset. */
const MAX_ITEMS = 20

/**
 * Scrub an arbitrary value for a log line.
 *
 * Structure is preserved so a log stays greppable — a redacted field is
 * still a field with a name — while every value that a name or a shape
 * marks as secret becomes {@link AI_REDACTED}. Unknown types (a Blob, a
 * class instance, a function) are reported by their type rather than
 * stringified, because `String(x)` on an unfamiliar object is exactly how
 * something unexpected ends up in a log.
 */
export function redactValue(value: unknown, depth = 0): unknown {
  if (value === null || value === undefined) return value
  if (typeof value === 'string') return redactText(value)
  if (typeof value === 'number' || typeof value === 'boolean') return value
  if (typeof value === 'bigint') return value.toString()
  if (value instanceof Error) {
    return { name: value.name, message: redactText(value.message) }
  }
  if (depth >= MAX_DEPTH) return '[deep]'
  if (Array.isArray(value)) {
    const items = value.slice(0, MAX_ITEMS).map((item) => redactValue(item, depth + 1))
    return value.length > MAX_ITEMS ? [...items, `[+${value.length - MAX_ITEMS} more]`] : items
  }
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {}
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
      if (isSecretKey(key) || isPrivateKey(key)) out[key] = AI_REDACTED
      else out[key] = redactValue(item, depth + 1)
    }
    return out
  }
  return `[${typeof value}]`
}

/**
 * Whether a value still holds anything this module recognises as a secret.
 *
 * Exists for the tests, and for one assertion in the logger: it is how
 * "redaction is asserted rather than reviewed" is written down. A caller
 * that wants to be sure asks, instead of reading the patterns again.
 */
export function containsSecret(value: unknown): boolean {
  const text = typeof value === 'string' ? value : safeJson(value)
  if (!text) return false
  return PATTERNS.some((pattern) => {
    // A global regex carries `lastIndex` between calls; a fresh one cannot.
    const probe = new RegExp(pattern.re.source, pattern.re.flags.replace('g', ''))
    return probe.test(text)
  })
}

function safeJson(value: unknown): string {
  try {
    return JSON.stringify(value) ?? ''
  } catch {
    return ''
  }
}
