import { usePhotoStore } from '@/store/photoStore'
import { insertPresetById } from '@/lib/photo/insert'
import { IcBoardPhotoScene } from '@/components/lattice-glyphs/board'
import { IcCommonFileExport } from '@/components/lattice-glyphs/common'
import { IcPpDuplicate, IcPpLight } from '@/components/photo/photoGlyphs'
import { IcSparkles } from '@/components/Icons'
import type { PpMenuRowSpec } from '@/components/photo/pp'
import type { StudioWords } from '@/components/photo/studioWords'

/** What the studio's menus can ask the workspace to open or do. */
export interface PhotoActions {
  openFraming: (cameraId?: string) => void
  openBrowser: (category?: string) => void
  openImport: () => void
  openRoom: () => void
  openExport: () => void
  openRename: () => void
  toggleCameraView: () => void
  importScene: () => void
}

/**
 * The "Setup" menu of the frames, in the header's ⋯ and the toolbar's ⋯: a new
 * setup, a copy of this one, the SVG import, the camera view, the export, the
 * AI assistant and the scene import. A setup is a shot's layout.
 */
export function setupRows(w: StudioWords, actions: PhotoActions): PpMenuRowSpec[] {
  const st = usePhotoStore.getState()
  return [
    { id: 'new', label: w.newSetup, icon: <IcPpLight size={16} />, onSelect: () => st.addShot() },
    { id: 'dup', label: w.duplicateSetup, icon: <IcPpDuplicate size={16} />, onSelect: () => st.duplicateShot(usePhotoStore.getState().activeShotId) },
    { id: 'svg', label: w.importSvgShort, icon: <IcBoardPhotoScene size={16} />, onSelect: actions.openImport },
    { id: 'cam', label: w.cameraView, shortcut: 'C', icon: <IcBoardPhotoScene size={16} />, onSelect: actions.toggleCameraView },
    { id: 'imp', label: w.importScene, icon: <IcCommonFileExport size={16} className="rotate-180" />, onSelect: actions.importScene },
    { id: 'ai', label: w.aiAssistant, icon: <IcSparkles size={16} />, onSelect: () => st.setAiPanelOpen(!usePhotoStore.getState().aiPanelOpen) },
    { id: 'exp', label: w.exportSetupItem, icon: <IcCommonFileExport size={16} />, onSelect: actions.openExport },
  ]
}

/** The project menu of the header ("Studio A / Ritratto"). */
export function projectRows(w: StudioWords, actions: PhotoActions): PpMenuRowSpec[] {
  return [
    { id: 'rename', label: w.renameSetup, onSelect: actions.openRename },
    { id: 'dup', label: w.duplicateSetup, icon: <IcPpDuplicate size={16} />, onSelect: () => usePhotoStore.getState().duplicateShot(usePhotoStore.getState().activeShotId) },
    { id: 'room', label: w.roomSizeItem, onSelect: actions.openRoom },
    { id: 'svg', label: w.importSvgItem, onSelect: actions.openImport },
    { id: 'exp', label: w.exportSetupItem, icon: <IcCommonFileExport size={16} />, onSelect: actions.openExport },
  ]
}

/** Insert a drawing of the library by id, with props the preset does not carry. */
export const insert = (id: string, extra: Record<string, unknown> = {}) => () => {
  insertPresetById(id, extra)
}
