import type { CardColor, Project, ProjectCreator } from '@/types/model'

/**
 * A project's identity, as it travels between devices (Phase 18.5).
 *
 * ## The gap this closes
 *
 * `/api/shared` can say *that* a project is shared with you, and
 * deliberately cannot say *what it is*: Postgres holds memberships, and
 * titles live in Yjs and Drive because putting a user's project names in the
 * membership database would make the database a copy of their content. That
 * decision is right and this does not reverse it.
 *
 * But it left a project with no identity anywhere a second device could read
 * it. The dashboard knew a project existed, knew the role, and had nothing to
 * put on the row — so it showed "Not on this device yet" and refused to open
 * it. A share that the recipient cannot open is not a share.
 *
 * So identity travels where the rest of the project already travels: the
 * content room. It is content — the same kind of fact as a board's name — and
 * the room is already permission-checked server-side by the ACL that decides
 * who may read it. Nothing new is trusted, and nothing new is stored.
 *
 * ## Why it carries `createdBy`
 *
 * Because a device that has never held the project has no way to know who
 * owns it, and `membersService.ensureOwner` appoints the current user when a
 * roster has no owner in it. On a bootstrapping device that roster is empty
 * for a moment, which is exactly the "every device appoints itself" bug that
 * `createdBy` was added to end — reappearing on the one path that had no
 * `createdBy` to read. Carrying it here means the answer arrives with the
 * name, from the device that actually knows it.
 */
export interface ProjectDescriptor {
  name: string
  description: string
  icon: string
  color: CardColor
  /** Who made it. Absent for projects created before 16.x recorded it. */
  createdBy?: ProjectCreator
  /**
   * The project's own `updatedAt` when this was written.
   *
   * The whole conflict rule: two devices holding the same project both write
   * a descriptor, and the newer edit wins — the same last-writer-wins the
   * project record itself already uses, so the two cannot disagree about
   * which name is current.
   */
  updatedAt: number
}

/** The descriptor a locally held project would publish. */
export function descriptorOf(project: Project): ProjectDescriptor {
  return {
    name: project.name,
    description: project.description,
    icon: project.icon,
    color: project.color,
    ...(project.createdBy ? { createdBy: project.createdBy } : {}),
    updatedAt: project.updatedAt,
  }
}

/**
 * Whether a value read out of the room is a descriptor at all.
 *
 * A room is written by other clients, including older and newer builds, so
 * the shape is checked rather than assumed: a half-written or unknown value
 * must leave the local project alone instead of blanking its name.
 */
export function isDescriptor(value: unknown): value is ProjectDescriptor {
  if (!value || typeof value !== 'object') return false
  const d = value as Partial<ProjectDescriptor>
  return (
    typeof d.name === 'string' &&
    d.name.length > 0 &&
    typeof d.icon === 'string' &&
    typeof d.updatedAt === 'number' &&
    Number.isFinite(d.updatedAt)
  )
}

/**
 * Whether `incoming` should replace what this device holds.
 *
 * `pending` is a project that has no identity of its own yet — a shell put in
 * place by the bootstrap so the room could be joined at all. Anything real
 * beats it, whatever the clock says: its `updatedAt` is the moment the shell
 * was made, which is *newer* than the descriptor it is waiting for and would
 * otherwise reject it forever.
 */
export function descriptorWins(
  incoming: ProjectDescriptor,
  local: Pick<Project, 'updatedAt'> & { pendingBootstrap?: boolean },
): boolean {
  if (local.pendingBootstrap) return true
  return incoming.updatedAt > local.updatedAt
}

/** The project record `incoming` describes, with everything else preserved. */
export function applyDescriptor(
  project: Project,
  incoming: ProjectDescriptor,
): Project {
  const { pendingBootstrap: _pending, ...rest } = project
  return {
    ...rest,
    name: incoming.name,
    description: incoming.description ?? '',
    icon: incoming.icon,
    color: incoming.color ?? project.color,
    ...(incoming.createdBy ? { createdBy: incoming.createdBy } : {}),
    updatedAt: incoming.updatedAt,
  }
}
