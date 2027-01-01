import { storage as defaultStorage, type StorageProvider } from '@/lib/storage/StorageProvider'
import { iccProfiles, type ProfileRegistry } from './colorManagement'
import type { IccClass, IccRefusal, IccSpace } from './icc'
import { ProjectRecords } from './projectPalette'
import { digest } from './projectFonts'

/**
 * ICC profiles added to a project (26.11).
 *
 * A browser does not hand a page the machine's colour profiles, and a
 * printer's profile comes from the printer — so a person adds the `.icc` or
 * `.icm` file to the project, as they add a font (26.8). The bytes go to the
 * project's blob storage under their digest, a small record lists what is
 * there, and every document of the project, in every environment, can name
 * it. A file is read before it is kept: what is not a usable profile is
 * refused, with the reason, and not stored.
 *
 * No profile ships with Lattice. sRGB, Display P3 and grey are computed from
 * their standards; a printing condition's profile is the printer's, or the
 * standard body's, to license (see `docs/colour-licensing.md`).
 */

export interface ProjectProfile {
  /** The digest of its bytes — what a document names it by. */
  id: string
  /** Its own description. */
  name: string
  fileName: string
  space: IccSpace
  deviceClass: IccClass
  version: number
}

const isProfileList = (v: unknown): v is ProjectProfile[] =>
  Array.isArray(v) && v.every((p) => p && typeof p === 'object' && typeof (p as ProjectProfile).id === 'string' && typeof (p as ProjectProfile).name === 'string')

export type ProfileAdd = { ok: true; profile: ProjectProfile } | { ok: false; reason: IccRefusal }

export class ProjectProfiles extends ProjectRecords<ProjectProfile[]> {
  constructor(private readonly blobs: StorageProvider = defaultStorage) {
    super('creative.profiles.', [], isProfileList, blobs, 'lattice.creative.profiles')
  }

  /** Hand a project's profiles to the registry, reading the bytes of those it has not got. */
  async activate(projectId: string, registry: ProfileRegistry = iccProfiles): Promise<ProjectProfile[]> {
    const list = await this.load(projectId)
    for (const p of list) {
      if (registry.has(p.id)) continue
      const blob = await this.blobs.getBlob(blobIdOf(p.id))
      if (blob) registry.provide(p.id, await blob.arrayBuffer())
    }
    return list
  }

  /** Add a profile file to a project — refused, with the reason, when it is not one a document can be in. */
  async add(projectId: string, bytes: ArrayBuffer, fileName: string, registry: ProfileRegistry = iccProfiles): Promise<ProfileAdd> {
    const id = `icc-${await digest(bytes)}`
    const parsed = registry.provide(id, bytes)
    if (!parsed.ok) return parsed
    await this.blobs.putBlob(blobIdOf(id), new Blob([bytes], { type: 'application/vnd.iccprofile' }))
    const p = parsed.profile
    const profile: ProjectProfile = { id, name: p.name, fileName, space: p.space, deviceClass: p.deviceClass, version: p.version }
    await this.load(projectId)
    this.update(projectId, (list) => [...list.filter((x) => x.id !== id), profile])
    return { ok: true, profile }
  }

  /** Take a profile out of the project's list. Its bytes stay: a document that names it may be restored from history. */
  remove(projectId: string, id: string): void {
    this.update(projectId, (list) => list.filter((x) => x.id !== id))
  }
}

function blobIdOf(id: string): string {
  return id.startsWith('icc-') ? id : `icc-${id}`
}

export const projectProfiles = new ProjectProfiles()
