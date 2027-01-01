/**
 * Detecting secrets in a built client bundle (Phase 17.4, #87).
 *
 * Vite inlines every `VITE_`-prefixed variable into the bundle at BUILD
 * time. That single fact is the whole security boundary of this
 * deployment: a secret behind that prefix is not a secret, it is published
 * to every visitor, and nothing at runtime can take it back.
 *
 * Reviews are a poor guard for that, because the mistake is one character
 * long and looks like every correct line around it. This module is the
 * guard instead, and it is deliberately three checks rather than one — each
 * catches the failure at a different stage:
 *
 *   1. NAMES  — a `VITE_`-prefixed variable that is obviously a secret,
 *               caught before it ever holds a value.
 *   2. VALUES — a secret from the build environment appearing verbatim in
 *               the output. The definitive check, and the only one that
 *               needs no pattern to know what it is looking at.
 *   3. SHAPES — credential-shaped strings, whatever the environment held.
 *               Catches a key someone pasted into a source file.
 *
 * Pure functions, so the detection is unit-tested rather than trusted.
 */

/* ---------------- 1. names ---------------- */

/**
 * Words that make a variable name a secret regardless of its value.
 *
 * `TOKEN` and `KEY` are here in their general form since 22.20. They were
 * not, and the omission was exactly the hole the check was written to
 * close: running the real functions, `isSecretName('VITE_ACCESS_TOKEN')`,
 * `isSecretName('VITE_GITHUB_TOKEN')` and `isSecretName('VITE_ADMIN_KEY')`
 * all answered false, so a bundle containing any of those values was
 * reported clean — the value check having skipped it for being `VITE_`, and
 * the name check not recognising it. A gate that prints "no secrets" for
 * the names nobody thought of is worse than no gate, because the printing
 * is what stops a human looking.
 *
 * The public exceptions are named in {@link PUBLIC_BY_DEFINITION}, which is
 * consulted first, so widening this list does not start reporting the
 * anon key.
 */
const SECRET_WORDS =
  /(SECRET|PASSWORD|PRIVATE|SERVICE_ROLE|CREDENTIAL|_DSN|CONNECTION_STRING|TOKEN|KEY)/i

/**
 * Names that CONTAIN a secret-ish word but are public by definition.
 *
 * The anon/publishable keys are the case the issue calls out: they are
 * meant to be readable by anyone, and RLS is what makes that safe
 * (docs/authorisation-phase-16-3.md). Treating them as leaks would train
 * everyone to ignore this check, which is worse than not having it.
 */
const PUBLIC_BY_DEFINITION = [
  /^(VITE_|NEXT_PUBLIC_)?SUPABASE_ANON_KEY$/i,
  /^(VITE_|NEXT_PUBLIC_)?SUPABASE_PUBLISHABLE_KEY$/i,
  /^VITE_GOOGLE_CLIENT_ID$/i,
  /**
   * A Google *browser* API key. Public by design and useless without the
   * HTTP-referrer restriction set on it in the Google console — the
   * restriction is the control, not secrecy. Named here rather than
   * matched by pattern, so a genuinely secret `*_API_KEY` still trips.
   */
  /^VITE_GOOGLE_API_KEY$/i,
  /^VITE_GITHUB_CLIENT_ID$/i,
  /^VITE_LIVEKIT_URL$/i,
]

export function isPublicByDefinition(name) {
  return PUBLIC_BY_DEFINITION.some((re) => re.test(name))
}

/**
 * Vendors whose every variable is server-side, whatever it is called.
 *
 * A prefix rather than a suffix rule, because the thing that must not reach
 * a browser is not always called a key. `RUNPOD_ENDPOINT_STANDARD` is the
 * case phase 21.12 found: `api/_lib/ai.ts` treats an endpoint id as a secret
 * in as many words — "a RunPod endpoint id plus a leaked key is a bill, and
 * there is no reason for the browser to hold either half" — and the name
 * check did not, because the id ends in neither `_API_KEY` nor `_SECRET`.
 * A variable that grants or addresses paid compute belongs on this list
 * whether or not its name says "key".
 *
 * `STORAGE_` joined it with phase 27 (27.2.5, #561), for the same reason the
 * endpoint id did: a bucket name and an S3 endpoint are not secrets alone, but
 * a bucket plus a leaked key is somebody else's storage, and the browser never
 * needs either — it is handed presigned URLs. `B2_`, `S3_`, `AWS_` and `MINIO_`
 * are the names a vendor's own documentation would suggest instead, caught so
 * that following the vendor's README does not publish the credential.
 */
const SERVER_ONLY_VENDORS =
  /^(RESEND|STRIPE|OPENAI|ANTHROPIC|RUNPOD|LIVEBLOCKS|STORAGE|B2|S3|AWS|MINIO)_/i

/**
 * The name with any publishing prefix removed.
 *
 * `VITE_RUNPOD_ENDPOINT_STANDARD` is a RunPod variable that has been given
 * the prefix — which is precisely the mistake being looked for — so the
 * vendor rule has to be asked about `RUNPOD_ENDPOINT_STANDARD`. Without
 * this the prefix rule could only ever fire on a name that was already
 * correct, which is the one case nobody needs it for.
 */
function withoutPublishingPrefix(name) {
  return name.replace(/^(VITE_|NEXT_PUBLIC_)/i, '')
}

/**
 * Whether this name denotes something that must never reach a browser.
 *
 * The two allow-lists come first, and they mean different things.
 * {@link PUBLIC_BY_DEFINITION} is about values that are public whoever
 * publishes them — an anon key is safe because RLS makes it safe.
 * {@link PUBLISHED_VITE} is about THIS build: somebody wrote down why that
 * name is inlined, which is the deliberate act 22.20 asks for. Both are
 * consulted before the keyword rules, so widening those to `TOKEN` and
 * `KEY` does not start reporting `VITE_MEDIA_TOKEN_URL`, which is a path.
 */
export function isSecretName(name) {
  if (isPublicByDefinition(name) || isPublishedName(name)) return false
  if (SECRET_WORDS.test(name)) return true
  return SERVER_ONLY_VENDORS.test(withoutPublishingPrefix(name))
}

/**
 * Variable names that would be compiled into the bundle AND are secrets.
 *
 * This is the mistake the phase exists to make impossible: the moment a
 * secret is given a `VITE_` prefix it is published, and it is published by
 * the build rather than by any line of code anyone will think to review.
 */
export function dangerousNames(names) {
  return names.filter((name) => name.startsWith('VITE_') && isSecretName(name))
}

/* ---------------- 1b. the published allow-list ---------------- */

/**
 * Every `VITE_` name this build is allowed to inline, and why (22.20).
 *
 * The name check catches the words somebody thought of. This catches the
 * ones they did not: a `VITE_` variable that is not on this list fails the
 * gate whatever it is called, so a new one appearing in a build is the
 * moment a human has to look. That is the inversion the issue asks for —
 * the prefix stops being an exemption and becomes the thing that requires
 * justification.
 *
 * `expect` is the shape the value legitimately has. A value that does not
 * match it is put through credential detection even though its name is
 * allowed, because "this name is public" is a claim about the name and not
 * about whatever somebody pasted into it.
 */
const PUBLISHED_VITE = {
  VITE_GOOGLE_CLIENT_ID: {
    why: 'an OAuth client id; the secret half never leaves Google',
    expect: /^[\w-]+\.apps\.googleusercontent\.com$/i,
  },
  VITE_GOOGLE_API_KEY: {
    why: 'a browser API key, useless without its HTTP-referrer restriction',
    expect: /^AIza[\w-]{10,}$/,
  },
  VITE_GOOGLE_DRIVE_APP_FOLDER: { why: 'a folder name shown to the user' },
  VITE_GITHUB_APP_SLUG: { why: 'the name in a public github.com/apps/ address' },
  VITE_GITHUB_CLIENT_ID: {
    why: 'an OAuth client id; GITHUB_CLIENT_SECRET stays server-side',
    expect: /^(Iv1\.[A-Fa-f0-9]{16}|[OI]v23[\w]{12,}|[A-Fa-f0-9]{20})$/,
  },
  VITE_APP_ENV: { why: 'which deployment this is' },
  VITE_APP_STAGE: { why: 'the maturity label shown in the UI' },
  VITE_APP_VERSION: { why: 'the version string shown in the UI' },
  VITE_REALTIME_BACKEND: { why: 'which realtime seam to instantiate' },
  VITE_REALTIME_AUTH_URL: { why: 'a path on this deployment' },
  VITE_REALTIME_ROOMS_URL: { why: 'a path on this deployment' },
  VITE_MEDIA_TOKEN_URL: { why: 'a path on this deployment' },
  VITE_CONVERSION_API_URL: { why: 'a public endpoint address' },
  VITE_LIVEKIT_URL: {
    why: 'the room server address; LIVEKIT_API_SECRET stays server-side',
  },
  VITE_AI_BACKEND: { why: 'which AI seam to instantiate' },
  VITE_ADDRESS_ALIASES: { why: 'display-name rewrites for the account menu' },
}

export function isPublishedName(name) {
  return Object.prototype.hasOwnProperty.call(PUBLISHED_VITE, name)
}

/**
 * `VITE_` names nobody has justified yet.
 *
 * Reported separately from {@link dangerousNames} because they are a
 * different instruction to the reader: one says "this is a secret and it is
 * published", the other says "decide whether this is a secret, then add it
 * to the list".
 */
export function unlistedPublishedNames(names) {
  return names.filter((name) => name.startsWith('VITE_') && !isPublishedName(name))
}

/* ---------------- 2. values ---------------- */

/**
 * Values short or ordinary enough that finding them in a bundle means
 * nothing. `true`, `production`, a port number — matching those would
 * bury a real finding in noise.
 */
const TRIVIAL_VALUE = /^(true|false|null|undefined|production|preview|development|\d+)$/i

export function isCheckableValue(value) {
  return typeof value === 'string' && value.length >= 12 && !TRIVIAL_VALUE.test(value)
}

/**
 * Secrets from the build environment that appear verbatim in the output.
 *
 * The definitive check: no pattern has to recognise the credential,
 * because the environment already said what it was. It only works where
 * the environment is populated — CI, and a local build with `.env.local` —
 * which is why the other two checks exist.
 */
export function findLeakedValues(env, files) {
  const findings = []
  for (const [name, value] of Object.entries(env)) {
    // A `VITE_` value in the bundle is expected, so its presence proves
    // nothing — but its SHAPE still can, which is what
    // `findPublishedValueRisks` looks at instead (22.20).
    if (name.startsWith('VITE_')) continue
    if (!isSecretName(name) || !isCheckableValue(value)) continue
    for (const file of files) {
      if (file.text.includes(value)) {
        findings.push({
          kind: 'value',
          name,
          file: file.path,
          detail: `the value of ${name} appears verbatim in the bundle`,
        })
        break // one report per variable is enough to act on
      }
    }
  }
  return findings
}

/* ---------------- 3. shapes ---------------- */

/**
 * Credential shapes, recognised without help from the environment.
 *
 * These catch the case no environment check can: a key pasted straight
 * into a source file, where there is no variable to have been named
 * wrongly in the first place.
 */
const SHAPES = [
  { label: 'Supabase secret key', re: /\bsb_secret_[A-Za-z0-9_-]{10,}/ },
  { label: 'Resend API key', re: /\bre_[A-Za-z0-9]{8,}_[A-Za-z0-9]{16,}/ },
  { label: 'Stripe secret key', re: /\bsk_(live|test)_[A-Za-z0-9]{16,}/ },
  { label: 'GitHub token', re: /\bgh[pousr]_[A-Za-z0-9]{36,}/ },
  { label: 'OpenAI key', re: /\bsk-[A-Za-z0-9]{32,}/ },
  /*
   * OpenAI project keys and every Anthropic key carry hyphens, which the
   * rule above cannot match: `sk-proj-...` and `sk-ant-...` both stop it at
   * the second dash. Phase 21.8 put two more vendor credentials on this
   * deployment, so the shape that would have slipped through gets its own
   * rule rather than a looser version of the first.
   */
  { label: 'OpenAI project key', re: /\bsk-proj-[A-Za-z0-9_-]{20,}/ },
  { label: 'Anthropic key', re: /\bsk-ant-[A-Za-z0-9_-]{20,}/ },
  { label: 'private key block', re: /-----BEGIN (RSA |EC |OPENSSH |PGP )?PRIVATE KEY-----/ },
  {
    label: 'Postgres connection string with password',
    re: /\bpostgres(ql)?:\/\/[^\s:@/]+:[^\s@/]+@/,
  },
]

/** A JWT whose payload claims a privileged role — a service_role key. */
const JWT = /\beyJ[A-Za-z0-9_-]{8,}\.([A-Za-z0-9_-]{8,})\.[A-Za-z0-9_-]{8,}/g

function privilegedJwt(text) {
  for (const match of text.matchAll(JWT)) {
    try {
      const payload = JSON.parse(
        Buffer.from(match[1], 'base64').toString('utf8'),
      )
      if (payload.role && payload.role !== 'anon') return payload.role
    } catch {
      // not a JWT we can read: the shape rules above cover the rest
    }
  }
  return null
}

/**
 * Shannon entropy per character.
 *
 * A blunt instrument, used bluntly: only on strings long enough and
 * uniform enough in alphabet that a human-readable value is unlikely, and
 * only for `VITE_` values whose name is allow-listed but whose content
 * does not look like what that name should hold.
 */
function entropyPerChar(value) {
  const counts = new Map()
  for (const ch of value) counts.set(ch, (counts.get(ch) ?? 0) + 1)
  let bits = 0
  for (const n of counts.values()) {
    const p = n / value.length
    bits -= p * Math.log2(p)
  }
  return bits
}

/** Looks like a key rather than like a URL, a word, or a version. */
function looksLikeCredential(value) {
  for (const { label, re } of SHAPES) if (re.test(value)) return label
  if (/^AIza[\w-]{20,}$/.test(value)) return 'Google API key'
  if (JWT_ONE.test(value)) return 'JWT'
  // A long, high-entropy run of key-alphabet characters and nothing else.
  // URLs, paths and sentences all carry punctuation that fails this.
  if (/^[A-Za-z0-9+/=_-]{32,}$/.test(value) && entropyPerChar(value) >= 4) {
    return 'high-entropy string'
  }
  return null
}

/** The single-match form of {@link JWT}, for testing one value. */
const JWT_ONE = /^eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}$/

/**
 * `VITE_` values that are published on purpose and should not have been
 * (22.20).
 *
 * The old value check skipped every `VITE_` variable, with an honest
 * reason: those are inlined deliberately, so finding one in the bundle
 * proves nothing. The conclusion drawn from it was the wrong one. What
 * matters is not whether the value is *there* — it is whether the value
 * *is a credential*. So the exemption is inverted: presence is expected,
 * shape is the finding.
 *
 * A name on the published allow-list whose value matches the shape that
 * name is supposed to have is left alone; anything else is put through
 * credential detection, because "this name is public" is a claim about the
 * name and not about whatever ended up inside it.
 */
export function findPublishedValueRisks(env, files) {
  const findings = []
  for (const [name, value] of Object.entries(env)) {
    if (!name.startsWith('VITE_')) continue
    if (!isCheckableValue(value)) continue
    const allowed = PUBLISHED_VITE[name]
    if (allowed?.expect?.test(value)) continue
    const label = looksLikeCredential(value)
    if (!label) continue
    const inBundle = files.some((file) => file.text.includes(value))
    if (!inBundle) continue
    findings.push({
      kind: 'published',
      name,
      file: files.find((file) => file.text.includes(value)).path,
      detail: allowed
        ? `${name} is published by the build and its value looks like a ${label}`
        : `${name} is VITE_-prefixed, so its value is published, and it looks like a ${label}`,
    })
  }
  return findings
}

export function findCredentialShapes(files) {
  const findings = []
  for (const file of files) {
    for (const { label, re } of SHAPES) {
      if (re.test(file.text)) {
        findings.push({
          kind: 'shape',
          name: label,
          file: file.path,
          detail: `a ${label} appears in the bundle`,
        })
      }
    }
    const role = privilegedJwt(file.text)
    if (role) {
      findings.push({
        kind: 'shape',
        name: 'privileged JWT',
        file: file.path,
        detail: `a JWT claiming role "${role}" appears in the bundle`,
      })
    }
  }
  return findings
}

/* ---------------- reading an env file ---------------- */

/**
 * Every `NAME=value` declaration in an env file's text (34.2, #405).
 *
 * This lives here, beside the detection it feeds, because the previous
 * version lived in the I/O script and was therefore the one part of the
 * secret gate nothing tested. It was also wrong: it split on `'\n'`, and
 * `(.*)$` cannot cross the `\r` a CRLF file leaves behind, so a declaration
 * **with a value** never matched while an empty one still did — the `\s*`
 * after the `=` ate the carriage return. On the `.env.local` that `README.md`
 * tells you to produce with `cp .env.example .env.local`, on the Windows
 * default of `core.autocrlf=true`, that is *every* line: the gate read no
 * declarations at all and exited 0.
 *
 * The value check is the strongest of the three and the only one that needs
 * the real values, so this parser going blind takes the whole gate with it.
 */
export function parseEnvDeclarations(text) {
  const out = []
  for (const line of text.split(/\r?\n/)) {
    const match = /^\s*([A-Z0-9_]+)\s*=\s*(.*)$/.exec(line)
    if (!match) continue
    out.push({
      name: match[1],
      value: match[2].trim().replace(/^["']|["']$/g, ''),
    })
  }
  return out
}

/* ---------------- the whole check ---------------- */

/**
 * Every finding, in the order a person would want to read them.
 *
 * `files` is `{ path, text }[]`; reading them is the caller's job so this
 * module stays pure and testable.
 */
export function auditBundle({ env = {}, files = [], envNames = [] }) {
  const declared = envNames.length ? envNames : Object.keys(env)
  const names = dangerousNames(declared)
  const unlisted = unlistedPublishedNames(declared).filter((n) => !names.includes(n))
  return [
    ...names.map((name) => ({
      kind: 'name',
      name,
      file: '(environment)',
      detail: `${name} is VITE_-prefixed, so its value is compiled into the client bundle`,
    })),
    ...unlisted.map((name) => ({
      kind: 'unlisted',
      name,
      file: '(environment)',
      detail:
        `${name} is VITE_-prefixed, so its value is published to every visitor, ` +
        `and it is not on the allow-list in scripts/bundleSecrets.mjs. Add it there ` +
        `with a one-line reason, or drop the VITE_ prefix.`,
    })),
    ...findLeakedValues(env, files),
    ...findPublishedValueRisks(env, files),
    ...findCredentialShapes(files),
  ]
}
