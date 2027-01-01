/**
 * What the portal is allowed to say (23.1).
 *
 * A marketing surface is where the project's honesty discipline is hardest and
 * matters most: a page that promises a creative suite that does not exist buys
 * a signup and loses the person five minutes later, which is worse than having
 * no page. So the claims are a **list with citations** rather than paragraphs
 * somebody wrote once — every capability sentence on the portal and in the tour
 * is registered here with the document that carries its evidence, and
 * `portalClaims.test.ts` fails the build when a claim has no evidence, or when
 * the page shows an environment that production does not open.
 *
 * Pure: no React, no store, no `import.meta.env`. It is a ledger, and it is
 * asserted as one.
 */

/**
 * - `shipped` — true of any build, with nothing configured.
 * - `needs-backend` — built and real, and inert until a deployment configures
 *   something. The portal may state these, and must say what they need.
 */
export type ClaimStatus = 'shipped' | 'needs-backend'

/** Which document a claim is checked against. */
export type ClaimEvidence = 'features' | 'limitations'

export interface PortalClaim {
  /**
   * Stable id. It is also the anchor written into `docs/features.md`, which is
   * what makes the citation checkable rather than decorative.
   */
  id: string
  status: ClaimStatus
  evidence: ClaimEvidence
}

/** The environment variables the portal names as what a self-hoster sets. */
export const BACKEND_VARIABLES = [
  'VITE_GOOGLE_CLIENT_ID',
  'VITE_REALTIME_BACKEND',
  'VITE_LIVEKIT_URL',
] as const

export const PORTAL_CLAIMS: readonly PortalClaim[] = [
  { id: 'one-project-eleven-tools', status: 'shipped', evidence: 'features' },
  { id: 'entities-are-referenced-not-copied', status: 'shipped', evidence: 'features' },
  { id: 'local-first-vault', status: 'shipped', evidence: 'features' },
  { id: 'works-offline', status: 'shipped', evidence: 'features' },
  { id: 'rich-document-editor', status: 'shipped', evidence: 'features' },
  { id: 'wikilinks', status: 'shipped', evidence: 'features' },
  { id: 'board-canvas', status: 'shipped', evidence: 'features' },
  { id: 'board-keyboard-operable', status: 'shipped', evidence: 'features' },
  { id: 'spreadsheet-formulas', status: 'shipped', evidence: 'features' },
  { id: 'code-monaco', status: 'shipped', evidence: 'features' },
  { id: 'presentation-editor', status: 'shipped', evidence: 'features' },
  { id: 'graph-view', status: 'shipped', evidence: 'features' },
  { id: 'photo-studio', status: 'shipped', evidence: 'features' },
  { id: 'trace-vector-editor', status: 'shipped', evidence: 'features' },
  { id: 'no-analytics', status: 'shipped', evidence: 'features' },
  { id: 'free-today', status: 'shipped', evidence: 'features' },
  { id: 'windows-program', status: 'shipped', evidence: 'features' },

  { id: 'drive-file-scope', status: 'needs-backend', evidence: 'features' },
  { id: 'realtime-collaboration', status: 'needs-backend', evidence: 'features' },
  { id: 'server-enforced-roles', status: 'needs-backend', evidence: 'features' },
  { id: 'comments-and-versions', status: 'needs-backend', evidence: 'features' },
  { id: 'project-calls', status: 'needs-backend', evidence: 'features' },
  { id: 'github-sync', status: 'needs-backend', evidence: 'features' },
  /* An engine is what these need: a ComfyUI on the reader's computer, a key of
     theirs, or a deployment that hosts one. Nothing of the kind is in the build. */
  { id: 'ai-actions', status: 'needs-backend', evidence: 'features' },
  { id: 'comfyui-editor', status: 'needs-backend', evidence: 'features' },
  { id: 'mcp-server', status: 'needs-backend', evidence: 'features' },
  /* 27.5.6 (#581): phase 27's storage, as the note at the end of this list
     said it would arrive — built, inert until a deployment configures a
     bucket, and verified against a fake one so far. */
  { id: 'deployment-storage', status: 'needs-backend', evidence: 'features' },

  { id: 'alpha-status', status: 'shipped', evidence: 'limitations' },
  { id: 'no-mobile', status: 'shipped', evidence: 'limitations' },
  { id: 'board-resize-and-sections-need-a-pointer', status: 'shipped', evidence: 'limitations' },
  { id: 'purge-after-30-days', status: 'shipped', evidence: 'limitations' },
  { id: 'no-run-no-terminal', status: 'shipped', evidence: 'limitations' },
  { id: 'sheet-not-excel', status: 'shipped', evidence: 'limitations' },
  { id: 'graph-edges-partial', status: 'shipped', evidence: 'limitations' },
  { id: 'comments-not-anchored', status: 'shipped', evidence: 'limitations' },
  { id: 'presentation-static-exports', status: 'shipped', evidence: 'limitations' },
  /* 47.5: until there was one this said `no-desktop-app`, and what it was there for
     still holds: the work is in a storage, not in a folder. */
  { id: 'windows-program-alone', status: 'shipped', evidence: 'limitations' },
  { id: 'photo-scene-local-only', status: 'shipped', evidence: 'limitations' },
  /* 36.16: what the portal says against Trace the day it was released — the
     two bars of the production gate it did not meet, and the two it was never
     put to. */
  { id: 'trace-beta', status: 'shipped', evidence: 'limitations' },
  { id: 'ai-unproven', status: 'shipped', evidence: 'limitations' },

  { id: 'forge-raster-editor', status: 'shipped', evidence: 'limitations' },
  { id: 'folio-layout', status: 'shipped', evidence: 'limitations' },
  { id: 'flux-video-editor', status: 'shipped', evidence: 'limitations' },

  /* `entitlements-and-billing` was retired by 27.1.4 (#555): the portal listed
     "Paid plans and entitlements" as planned for months after commercial
     billing left the roadmap. Phase 27's infrastructure is not added in its
     place — this ledger names capabilities a person would use. The storage
     work arrived as the `needs-backend` claim `deployment-storage` (27.5.6). */
]

/** The claims of one status, in ledger order. */
export function claimsWith(status: ClaimStatus): PortalClaim[] {
  return PORTAL_CLAIMS.filter((c) => c.status === status)
}

/** Whether a claim id is registered at all — the check a call site can make. */
export function isRegisteredClaim(id: string): boolean {
  return PORTAL_CLAIMS.some((c) => c.id === id)
}
