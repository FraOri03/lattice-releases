/**
 * Access tokens: how a program acts for a person (41.7, #861).
 *
 * A session is for somebody at a keyboard. A script on a GPU machine or an AI
 * client needs something a person can hand it, narrow, and take back. A token
 * is that: it is its owner, with fewer permissions, until a date.
 *
 * Shared by the endpoint and the settings page, so the two cannot disagree on
 * what a permission is called or what a limit may be.
 */

/**
 * What a token may do. Closed, and administration is not in it: nothing here
 * approves a model, deletes a file or a document, or manages anybody, so a token
 * that leaks can do none of those. `content:write` changes what is inside a deck,
 * which its people can undo (44.5).
 */
export const TOKEN_PERMISSIONS = ['models:read', 'projects:read', 'files:write', 'jobs:run', 'content:read', 'content:write'] as const
export type TokenPermission = (typeof TOKEN_PERMISSIONS)[number]

/** What a token gets when nobody chose: reading. */
export const DEFAULT_TOKEN_PERMISSIONS: readonly TokenPermission[] = ['models:read', 'projects:read']

const HOUR = 60 * 60 * 1000
/** The lifetimes the settings offer. There is no token that never ends. */
export const TOKEN_LIFETIMES_MS = [4 * HOUR, 24 * HOUR, 7 * 24 * HOUR, 30 * 24 * HOUR, 90 * 24 * HOUR] as const
export const MAX_TOKEN_LIFETIME_MS = 90 * 24 * HOUR
/** The longest that still counts as short: a task's token, not a connection's. */
export const SHORT_TOKEN_LIFETIME_MS = 7 * 24 * HOUR

/** The ceiling on the ceiling: a token meant to spend more is a person. */
export const MAX_TOKEN_SPEND_USD = 50
export const DEFAULT_TOKEN_SPEND_USD = 1
export const MAX_TOKEN_PARALLEL_JOBS = 4
export const MAX_TOKENS_PER_ACCOUNT = 10
export const MAX_TOKEN_NAME = 80

/** Every secret starts with it, so a scanner that finds one in a file knows what it found. */
export const TOKEN_PREFIX = 'lattice_'

/** A token as its owner sees it. The secret is not here: it exists once, in the answer that made it. */
export interface AccessToken {
  readonly id: string
  readonly name: string
  /** The last four characters, which is how a person tells two apart. */
  readonly hint: string
  readonly permissions: readonly TokenPermission[]
  readonly createdAt: number
  readonly expiresAt: number
  readonly revokedAt: number | null
  readonly lastUsedAt: number | null
  /** The most its jobs may cost in its lifetime. Zero for one that runs none. */
  readonly spendCapUsd: number
  /** The most jobs it may have running at once. */
  readonly maxParallelJobs: number
}

/** The list as its owner reads it: what still opens the door, by how long it was made to last, and what no longer does. */
export function sortTokens(tokens: readonly AccessToken[], now: number) {
  const over = (token: AccessToken) => Math.min(token.revokedAt ?? Infinity, token.expiresAt)
  const live = tokens.filter((token) => over(token) > now && token.revokedAt === null).sort((a, b) => a.expiresAt - b.expiresAt)
  const long = (token: AccessToken) => token.expiresAt - token.createdAt > SHORT_TOKEN_LIFETIME_MS
  return {
    long: live.filter(long),
    short: live.filter((token) => !long(token)),
    /** Expired and revoked, the latest to end first. */
    ended: tokens.filter((token) => !live.includes(token)).sort((a, b) => over(b) - over(a)),
  }
}

/** One time a token was used, or refused. */
export interface AccessTokenUse {
  readonly tokenId: string
  readonly at: number
  /** What it asked for: `models.links`, `mcp.start_job`. */
  readonly operation: string
  readonly outcome: 'allowed' | 'refused'
  /** Why, when it was refused; empty otherwise. Never content. */
  readonly detail: string
}

export interface AccessTokenList {
  readonly tokens: readonly AccessToken[]
  readonly uses: readonly AccessTokenUse[]
}

export interface AccessTokenCreated {
  readonly token: AccessToken
  /** Shown once. The server keeps its hash and could not show it again. */
  readonly secret: string
}

/** What somebody asked for, checked — or the sentence saying what is wrong with it. */
export interface TokenRequest {
  readonly name: string
  readonly permissions: readonly TokenPermission[]
  readonly lifetimeMs: number
  readonly spendCapUsd: number
  readonly maxParallelJobs: number
}

export function readTokenRequest(body: Readonly<Record<string, unknown>>): TokenRequest | string {
  const name = typeof body.name === 'string' ? body.name.trim() : ''
  if (!name || name.length > MAX_TOKEN_NAME) return `A token needs a name of at most ${MAX_TOKEN_NAME} characters.`

  const asked = body.permissions ?? DEFAULT_TOKEN_PERMISSIONS
  if (!Array.isArray(asked) || asked.length === 0) return 'A token needs at least one permission.'
  const permissions = TOKEN_PERMISSIONS.filter((p) => asked.includes(p))
  if (permissions.length !== new Set(asked).size) return 'One of those permissions does not exist.'

  const lifetimeMs = body.lifetimeMs
  if (typeof lifetimeMs !== 'number' || !(lifetimeMs > 0) || lifetimeMs > MAX_TOKEN_LIFETIME_MS) {
    return 'A token lasts at most 90 days.'
  }

  // A token that runs nothing spends nothing, whatever was asked.
  if (!permissions.includes('jobs:run')) return { name, permissions, lifetimeMs, spendCapUsd: 0, maxParallelJobs: 0 }

  const spendCapUsd = body.spendCapUsd ?? DEFAULT_TOKEN_SPEND_USD
  if (typeof spendCapUsd !== 'number' || !(spendCapUsd > 0) || spendCapUsd > MAX_TOKEN_SPEND_USD) {
    return `A token that runs jobs needs a spend cap of at most $${MAX_TOKEN_SPEND_USD}.`
  }
  const maxParallelJobs = body.maxParallelJobs ?? 1
  if (typeof maxParallelJobs !== 'number' || !Number.isInteger(maxParallelJobs) || maxParallelJobs < 1 || maxParallelJobs > MAX_TOKEN_PARALLEL_JOBS) {
    return `A token may run between 1 and ${MAX_TOKEN_PARALLEL_JOBS} jobs at once.`
  }
  return { name, permissions, lifetimeMs, spendCapUsd, maxParallelJobs }
}

export const TOKENS_URL = '/api/ai/tokens'
export const TOKEN_CREATE_URL = '/api/ai/token-create'
export const TOKEN_REVOKE_URL = '/api/ai/token-revoke'
