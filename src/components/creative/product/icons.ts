import { IcCamera, IcCheck, IcChevronLeft, IcChevronRight, IcDownload, IcEye, IcLayers, IcLink, IcLock, IcRefresh, IcRotate } from '@/components/Icons'
import { IcFinishMask, IcLeafThrough, IcProductMockup, IcSurfaceMap } from '@/components/IconsProduct'
import { IcCommonFileExport, IcCommonPan, IcCommonRedo, IcCommonSelect, IcCommonUndo } from '@/components/lattice-glyphs/common'
import { IcDocumentPageSetup, IcDocumentShapeRectangle, IcDocumentSlideLayout } from '@/components/lattice-glyphs/document'
import { IcBoardModel3d } from '@/components/lattice-glyphs/board'
import { IcMotionTransformScaleRotate } from '@/components/lattice-glyphs/motion'
import { IcPanelsObjectRotate, IcPanelsPanelZoom } from '@/components/lattice-glyphs/panels'
import { Ic3dPlane, Ic3dSunLight } from '@/components/IconsStudio3d'
import { registerCreativeIcon, type CreativeIconComponent } from '@/lib/creative/tools/icons'

/** The icons of the product mockups (28.18): three of their own, the rest the sheet's. */
const ICONS = {
  'product.mockup': IcProductMockup,
  'product.surface': IcSurfaceMap,
  'product.finish': IcFinishMask,
  'product.select': IcCommonSelect,
  'product.leaf': IcLeafThrough,
  'product.previous': IcChevronLeft,
  'product.next': IcChevronRight,
  'product.rotate': IcPanelsObjectRotate,
  'product.move': IcMotionTransformScaleRotate,
  'product.pan': IcCommonPan,
  'product.zoom': IcPanelsPanelZoom,
  'product.view.perspective': IcBoardModel3d,
  'product.view.front': IcDocumentShapeRectangle,
  'product.view.back': IcRotate,
  'product.view.detail': IcEye,
  'product.multi': IcDocumentSlideLayout,
  'product.structure': IcLayers,
  'product.camera': IcCamera,
  'product.light': Ic3dSunLight,
  'product.ground': Ic3dPlane,
  'product.link': IcLink,
  'product.refresh': IcRefresh,
  'product.assign': IcDocumentPageSetup,
  'product.export': IcCommonFileExport,
  'product.download': IcDownload,
  'product.ok': IcCheck,
  'product.lock': IcLock,
  'product.undo': IcCommonUndo,
  'product.redo': IcCommonRedo,
} as unknown as Record<string, CreativeIconComponent>

for (const [id, icon] of Object.entries(ICONS)) registerCreativeIcon(id, icon)
