import { vaultLocal } from '@/lib/storage/vaultLocal'
import { vaultKey } from '@/lib/storage/vaultScope'
import { idOfClaim, mayClaimFirst } from './projectClaim'

/**
 * The secrets behind this vault's project ids (#654).
 *
 * Kept beside the vault and not in it: the vault is what gets exported, shared
 * and mirrored to collaborators, and a secret that travels with a project proves
 * nothing. The one place a secret is copied to is the account's own Drive, so
 * that a second device can be the one to share a project.
 */

const KEY = () => vaultKey('lattice-project-claims')

function read(): Record<string, string> {
  try {
    const parsed = JSON.parse(vaultLocal.getItem(KEY()) ?? '{}') as unknown
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, string>) : {}
  } catch {
    return {}
  }
}

export function claimOf(projectId: string): string | undefined {
  const claim = read()[projectId]
  return typeof claim === 'string' ? claim : undefined
}

/** Keep a secret, if it is this project's. */
export function rememberClaim(projectId: string, claim: unknown): void {
  if (typeof claim !== 'string' || idOfClaim(claim) !== projectId || !mayClaimFirst(projectId, claim)) return
  const all = read()
  if (all[projectId] === claim) return
  try {
    vaultLocal.setItem(KEY(), JSON.stringify({ ...all, [projectId]: claim }))
  } catch {
    // storage blocked: so is the vault this project would have been saved in
  }
}

/** A new project's id, its secret kept. */
export function newProjectId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(24))
  const secret = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
  const id = idOfClaim(secret)
  rememberClaim(id, secret)
  return id
}
