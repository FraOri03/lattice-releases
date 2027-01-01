import {
  IcEllipse,
  IcFlipH,
  IcFlipV,
  IcGradientTool,
  IcLasso,
  IcLine,
  IcPen,
  IcPencil,
  IcPolygon,
  IcRect,
  IcShapeBuilder,
  IcStar,
  IcSwapPaint,
} from '@/components/IconsTrace'
import {
  IcCamera,
  IcFolder,
  IcImage,
  IcLayers,
  IcLink,
  IcMaximize,
  IcObjectAlignBottom,
  IcObjectAlignCenter,
  IcObjectAlignLeft,
  IcObjectAlignMiddle,
  IcObjectAlignRight,
  IcObjectAlignTop,
  IcSearch,
  IcSettings,
  IcSparkles,
  IcTrash,
  IcUndo,
} from '@/components/Icons'
import { IcForgeBrush, IcForgeHistogram, IcForgeLayerPixel, IcForgeSmartObject } from '@/components/IconsForge'
import { IcBoardModel3d, IcBoardPhotoScene } from '@/components/lattice-glyphs/board'
import { IcCommonRedo, IcCommonSelect, IcCommonUndo } from '@/components/lattice-glyphs/common'
import { IcPanelsColorSample, IcPanelsPanelHistory } from '@/components/lattice-glyphs/panels'
import { IcMotionCurveEditor, IcMotionEffectStack, IcMotionMask, IcMotionTransformBounds } from '@/components/lattice-glyphs/motion'
import { IcProductMockup } from '@/components/IconsProduct'
import { registerCreativeIcon, type CreativeIconComponent } from '../../tools/icons'

/**
 * Forge's icon ids (28.0), registered when the Forge chunk loads.
 *
 * **Some of these are still stand-ins.** The owner's frames draw eighteen glyphs the
 * registry did not have — `forge-brush`, `forge-layer-pixel`, `forge-smart-object`
 * and the rest, in the frame "Icone Forge — estensione del registro Lattice" —
 * and the icon sheet "Lattice / Function Icons" has the shared ones. The
 * workspaces, the tool-options bar, the layer kinds and the panels whose glyph is
 * in the frames or in the sheet use them (`components/IconsForge.tsx`,
 * `components/lattice-glyphs/`, never redrawn: `noInlineSvg.test.ts` and the
 * design's own note both say so). The tool rail's glyphs and the other panels' are
 * not in either yet, so each of those ids points at the closest existing drawing.
 * Replacing a stand-in is a change to this table and nothing else, which is the
 * point of asking the registry by id.
 */
export const FORGE_ICONS: Readonly<Record<string, CreativeIconComponent>> = {
  'forge.tool.marquee': IcRect as CreativeIconComponent,
  'forge.tool.lasso': IcLasso as CreativeIconComponent,
  'forge.tool.wand': IcShapeBuilder as CreativeIconComponent,
  'forge.tool.crop': IcRect as CreativeIconComponent,
  'forge.tool.pen': IcPen as CreativeIconComponent,
  'forge.tool.brush': IcPencil as CreativeIconComponent,
  'forge.tool.pencil': IcPencil as CreativeIconComponent,
  'forge.tool.mixer': IcPencil as CreativeIconComponent,
  'forge.tool.blur': IcEllipse as CreativeIconComponent,
  'forge.tool.sharpen': IcSparkles as CreativeIconComponent,
  'forge.tool.smudge': IcLasso as CreativeIconComponent,
  'forge.tool.dodge': IcSparkles as CreativeIconComponent,
  'forge.tool.burn': IcEllipse as CreativeIconComponent,
  'forge.tool.sponge': IcEllipse as CreativeIconComponent,
  'forge.tool.bucket': IcGradientTool as CreativeIconComponent,
  'forge.tool.eraser': IcEllipse as CreativeIconComponent,
  'forge.tool.heal': IcSparkles as CreativeIconComponent,
  'forge.tool.clone': IcCamera as CreativeIconComponent,
  'forge.tool.gradient': IcGradientTool as CreativeIconComponent,
  // the shapes' glyphs are Trace's: the same tool, the same picture
  'forge.tool.rect': IcRect as CreativeIconComponent,
  'forge.tool.ellipse': IcEllipse as CreativeIconComponent,
  'forge.tool.polygon': IcPolygon as CreativeIconComponent,
  'forge.tool.star': IcStar as CreativeIconComponent,
  'forge.tool.line': IcLine as CreativeIconComponent,
  'forge.panel.curves': IcMotionCurveEditor as CreativeIconComponent,
  'forge.panel.develop': IcForgeHistogram as CreativeIconComponent,
  'forge.panel.brush': IcForgeBrush as CreativeIconComponent,
  'forge.panel.dynamics': IcSettings as CreativeIconComponent,
  'forge.panel.brushes': IcForgeBrush as CreativeIconComponent,
  'forge.panel.filters': IcMotionEffectStack as CreativeIconComponent,
  'forge.panel.document': IcImage as CreativeIconComponent,
  'forge.panel.retouch': IcSparkles as CreativeIconComponent,
  'forge.panel.styles': IcSparkles as CreativeIconComponent,
  'forge.panel.comps': IcLayers as CreativeIconComponent,
  'forge.panel.proof': IcSettings as CreativeIconComponent,
  'forge.panel.photos': IcCamera as CreativeIconComponent,
  'forge.layers.fill': IcRect as CreativeIconComponent,
  'forge.layers.group': IcFolder as CreativeIconComponent,
  'forge.layers.pixel': IcForgeLayerPixel as CreativeIconComponent,
  'forge.layers.smart': IcForgeSmartObject as CreativeIconComponent,
  'forge.layers.shape': IcEllipse as CreativeIconComponent,
  'forge.layers.text': IcPen as CreativeIconComponent,
  'forge.layers.adjustment': IcMotionCurveEditor as CreativeIconComponent,
  'forge.layers.mask': IcMotionMask as CreativeIconComponent,
  'forge.ui.search': IcSearch as CreativeIconComponent,
  // the swap arrows Trace's fill and stroke well uses: the same glyph for the same act
  'forge.ui.swap': IcSwapPaint as CreativeIconComponent,
  'forge.ui.reset': IcUndo as CreativeIconComponent,
  'forge.layers.clip': IcLink as CreativeIconComponent,
  'forge.layers.merge': IcLayers as CreativeIconComponent,
  'forge.ui.delete': IcTrash as CreativeIconComponent,
  // the workspace bar's tabs (the frame "Workspace switcher"), the frames' own glyphs
  'forge.workspace.essentials': IcForgeLayerPixel as CreativeIconComponent,
  'forge.workspace.develop': IcForgeHistogram as CreativeIconComponent,
  'forge.workspace.painting': IcForgeBrush as CreativeIconComponent,
  'forge.workspace.compositing': IcForgeSmartObject as CreativeIconComponent,
  'forge.workspace.3d-studio': IcBoardModel3d as CreativeIconComponent,
  'forge.workspace.product': IcProductMockup as CreativeIconComponent,
  'forge.workspace.photo-studio': IcBoardPhotoScene as CreativeIconComponent,
  // the tool-options bar
  'forge.ui.select': IcCommonSelect as CreativeIconComponent,
  'forge.ui.controls': IcMotionTransformBounds as CreativeIconComponent,
  'forge.ui.mask': IcMotionMask as CreativeIconComponent,
  'forge.ui.adjust': IcMotionCurveEditor as CreativeIconComponent,
  'forge.ui.filter': IcMotionEffectStack as CreativeIconComponent,
  'forge.ui.undo': IcCommonUndo as CreativeIconComponent,
  'forge.ui.redo': IcCommonRedo as CreativeIconComponent,
  // align and transform in Properties (2026-12-31): the suite's own align glyphs
  'forge.align.left': IcObjectAlignLeft as CreativeIconComponent,
  'forge.align.centerX': IcObjectAlignCenter as CreativeIconComponent,
  'forge.align.right': IcObjectAlignRight as CreativeIconComponent,
  'forge.align.top': IcObjectAlignTop as CreativeIconComponent,
  'forge.align.centerY': IcObjectAlignMiddle as CreativeIconComponent,
  'forge.align.bottom': IcObjectAlignBottom as CreativeIconComponent,
  'forge.ui.flipH': IcFlipH as CreativeIconComponent,
  'forge.ui.flipV': IcFlipV as CreativeIconComponent,
  'forge.ui.fit': IcMaximize as CreativeIconComponent,
  'forge.ui.sample': IcPanelsColorSample as CreativeIconComponent,
  'forge.ui.opened': IcPanelsPanelHistory as CreativeIconComponent,
}

export function registerForgeIcons(): void {
  for (const [id, component] of Object.entries(FORGE_ICONS)) registerCreativeIcon(id, component)
}
