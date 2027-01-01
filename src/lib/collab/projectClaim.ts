import { Sha256 } from '../assets/sha256.js'

/**
 * A project's id is a commitment to a secret (#654, F13).
 *
 * The server keeps no record of a local-first project, so a project nothing
 * knows belongs to whoever reaches it first — its room and its storage alike.
 * Anybody who learned the id could be first. So the id of a new project is the
 * digest of a secret that only its creator's devices hold, and being first takes
 * presenting the secret. Nothing is registered ahead of time, and nothing about
 * a project that is never shared reaches the server.
 *
 * Once a project has a room, its ACL decides and the secret decides nothing: a
 * member never needs it. A project made before this keeps first arrival.
 *
 * Shared by the browser and the functions, so it imports nothing but a hash.
 */

const COMMITTED = /^proj_k([0-9a-f]{32})$/

/** The id a secret commits to: 128 bits of its SHA-256. */
export function idOfClaim(secret: string): string {
  return `proj_k${new Sha256().update(new TextEncoder().encode(`lattice-project:${secret}`)).hex().slice(0, 32)}`
}

/** Does this id commit to a secret? One from before #654 does not. */
export function isCommitted(projectId: string): boolean {
  return COMMITTED.test(projectId)
}

/** May whoever presents `claim` be the first to claim this project? */
export function mayClaimFirst(projectId: string, claim: unknown): boolean {
  if (!isCommitted(projectId)) return true
  return typeof claim === 'string' && claim.length > 0 && claim.length <= 128 && idOfClaim(claim) === projectId
}
