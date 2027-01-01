import { toast } from '@/components/ui/Toaster'
import { useStore } from '@/store/useStore'
import { usePhotoStore } from '@/store/photoStore'
import { useCreativeShellStore } from '@/store/creativeShellStore'
import { selectWorkspace } from '@/lib/creative/shell/workspaces'
import { openForgeWorkspace } from '@/lib/photo/openPhotoStudio'
import type { StudioWords } from './studioWords'

/** Forge's 3D Studio workspace (see `modes/forge/workspaces.ts`). */
const STUDIO_3D = '3d-studio'

/** The scene a set goes to: the project's last one shown, else its most recently changed (28.16.2). */
function lastScene(projectId: string): string | null {
  const s = useStore.getState()
  const remembered = s.lastCreativeTab[`${projectId}:scene`]
  if (remembered && s.drawings[remembered]?.kind === 'scene' && s.drawings[remembered].projectId === projectId) return remembered
  let best: string | null = null
  let at = -Infinity
  for (const [id, d] of Object.entries(s.drawings)) {
    if (d.kind === 'scene' && d.projectId === projectId && d.modifiedAt > at) {
      best = id
      at = d.modifiedAt
    }
  }
  return best
}

/**
 * Send the shot on screen to the 3D Studio: its set written into the
 * project's last 3D scene (`lib/photo/sendTo3d.ts`, fetched with the 3D code only
 * when asked), then the 3D Studio opened on it — the workspace beside, in
 * Forge; Forge opened on it, from the Photo planner outside Forge.
 */
export async function sendActiveShotTo3d(w: StudioWords, inForge: boolean): Promise<boolean> {
  const projectId = useStore.getState().activeProjectId
  const photo = usePhotoStore.getState()
  const shot = photo.shots.find((s) => s.id === photo.activeShotId) ?? photo.shots[0]
  if (!shot || !shot.elements.length) {
    toast.warning(w.send3dEmpty)
    return false
  }
  try {
    const { sendShotTo3d } = await import('@/lib/photo/sendTo3d')
    const sent = await sendShotTo3d(
      projectId,
      lastScene(projectId),
      shot,
      photo.room,
      { set: w.set3d, floor: w.floor3d, body: w.body3d, head: w.head3d },
      w.scene3dTitle,
    )
    if (!sent) {
      toast.error(w.send3dFailed)
      return false
    }
    toast.success(w.sent3d(shot.name), w.sent3dBody(sent.count))
    // the scene's tab, which the 3D Studio shows (28.16.2)
    useStore.getState().openCreativeDocument('forge', sent.sceneId, 'scene')
  } catch {
    toast.error(w.send3dFailed)
    return false
  }
  if (inForge) {
    const shell = useCreativeShellStore.getState()
    const workMode = shell.workModes[`forge:${projectId}`] ?? 'edit'
    shell.setWorkspace('forge', projectId, workMode, selectWorkspace(shell.workspaceFor('forge', projectId, workMode), STUDIO_3D, 'forge'))
  } else openForgeWorkspace(STUDIO_3D)
  return true
}
