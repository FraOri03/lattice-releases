import { creativeModes } from '@/lib/creative/core/modeRegistry'
import { usePhotoStore } from '@/store/photoStore'
import { useStore } from '@/store/useStore'
import { PHOTO_STUDIO_WORKSPACE } from './workspace'

/**
 * A Forge workspace asked for from outside Forge — the Photo Studio from a
 * board's photo card, the 3D Studio from the Photo Studio — taken by the
 * shell once Forge is open for that project.
 */
let requested: { projectId: string; workspace: string } | undefined

export function takeForgeWorkspaceRequest(projectId: string): string | null {
  if (requested?.projectId !== projectId) return null
  const workspace = requested.workspace
  requested = undefined
  return workspace
}

/** Open Forge on one of its workspaces; false where Forge is not available here. */
export function openForgeWorkspace(workspace: string): boolean {
  const app = useStore.getState()
  if (!creativeModes.get('forge')?.available().ok) return false
  requested = { projectId: app.activeProjectId, workspace }
  app.enterCreativeMode('forge')
  return true
}

export function openPhotoStudio(shotId?: string) {
  const app = useStore.getState()
  if (shotId) {
    const photo = usePhotoStore.getState()
    photo.loadProject(app.activeProjectId)
    if (usePhotoStore.getState().shots.some((shot) => shot.id === shotId)) photo.selectShot(shotId)
  }
  if (!openForgeWorkspace(PHOTO_STUDIO_WORKSPACE)) app.setViewMode('photo')
}
