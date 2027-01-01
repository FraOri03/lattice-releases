import { nid } from '@/lib/id'
import type { RasterBlendMode } from '../../../services/blendModes'
import type { Gradient } from '../../../services/gradients'
import { isTiledLayer, type ForgeLayer, type ForgeLayerDomain } from '../model/types'
import { checkParams, styleDefinition, type LayerStyles, type ParamValue, type StyleEffect } from '../styles/registry'
import { newEffect } from '../styles/stack'
import type { ForgeEditor } from './editor'

/**
 * Layer styles on an editor (28.3): adding an effect to a layer, changing it (a
 * dragged slider is one step), reordering, switching off, copying to other
 * layers. Every one leaves the layer's pixels as they were — a style is part of
 * how the layer is drawn, so it can be edited at any time and removed whole.
 */

export interface StyleWords {
  name: (styleId: string) => string
  add: (name: string) => string
  change: (name: string) => string
  remove: (name: string) => string
  reorder: string
  maskEffects: string
  paste: string
  clear: string
}

export const ENGLISH_STYLE_WORDS: StyleWords = {
  name: (id) => id,
  add: (n) => `Add ${n}`,
  change: (n) => `Change ${n}`,
  remove: (n) => `Remove ${n}`,
  reorder: 'Reorder layer styles',
  maskEffects: 'Mask hides layer styles',
  paste: 'Paste layer styles',
  clear: 'Clear layer styles',
}

/** A layer that takes styles: any with pixels to give them a shape — stored or computed. */
function styled(editor: ForgeEditor, id: string): ForgeLayer | null {
  const layer = editor.payload?.tree.objects[id]
  return layer && isTiledLayer(layer) ? layer : null
}

function stylesOf(layer: ForgeLayer): LayerStyles | undefined {
  return layer.domain.styles
}

function withStyles(layer: ForgeLayer, styles: LayerStyles | undefined): ForgeLayer {
  const { styles: _old, ...rest } = layer.domain as ForgeLayerDomain & { styles?: LayerStyles }
  const keep = styles && (styles.effects.length || styles.maskHidesEffects)
  return { ...layer, domain: (keep ? { ...rest, styles } : rest) as ForgeLayerDomain }
}

function update(editor: ForgeEditor, layer: ForgeLayer, styles: LayerStyles | undefined, label: string, mergeKey?: string): boolean {
  if (!editor.canEdit || layer.flags.locked) return false
  const patch = { op: 'update' as const, before: [layer], after: [withStyles(layer, styles)] }
  return mergeKey ? editor.applyMerging(patch, label, mergeKey) : editor.apply(patch, label)
}

/** Add an effect of a style to a layer; returns the effect's id. */
export function addStyle(editor: ForgeEditor, layerId: string, styleId: string, words: StyleWords = ENGLISH_STYLE_WORDS): string | null {
  const layer = styled(editor, layerId)
  const effect = newEffect(styleId)
  if (!layer || !effect) return null
  const cur = stylesOf(layer)
  const next: LayerStyles = { effects: [...(cur?.effects ?? []), effect], maskHidesEffects: cur?.maskHidesEffects ?? false }
  return update(editor, layer, next, words.add(words.name(styleId))) ? effect.id : null
}

function changeEffect(editor: ForgeEditor, layerId: string, effectId: string, change: (e: StyleEffect) => StyleEffect, label: (style: string) => string, merge: boolean): boolean {
  const layer = styled(editor, layerId)
  const styles = layer ? stylesOf(layer) : undefined
  const effect = styles?.effects.find((e) => e.id === effectId)
  if (!layer || !styles || !effect) return false
  return update(editor, layer, { ...styles, effects: styles.effects.map((e) => (e.id === effectId ? change(e) : e)) }, label(effect.style), merge ? `style:${layerId}:${effectId}` : undefined)
}

/** Change an effect's parameters; changes a moment apart are one step. */
export function setStyleParams(editor: ForgeEditor, layerId: string, effectId: string, params: Readonly<Record<string, ParamValue>>, words: StyleWords = ENGLISH_STYLE_WORDS): boolean {
  return changeEffect(
    editor,
    layerId,
    effectId,
    (e) => {
      const def = styleDefinition(e.style)
      const merged = { ...e.params, ...params }
      return { ...e, params: def ? checkParams(def, merged) : merged }
    },
    (style) => words.change(words.name(style)),
    true,
  )
}

/** An effect's blending: on or off, opacity, blend mode. */
export function setStyleBlending(editor: ForgeEditor, layerId: string, effectId: string, change: Partial<{ enabled: boolean; opacity: number; blend: RasterBlendMode }>, words: StyleWords = ENGLISH_STYLE_WORDS): boolean {
  return changeEffect(
    editor,
    layerId,
    effectId,
    (e) => ({ ...e, ...change, opacity: Math.min(1, Math.max(0, change.opacity ?? e.opacity)) }),
    (style) => words.change(words.name(style)),
    'opacity' in change,
  )
}

/** The gradient of an effect that has one (a gradient overlay). */
export function setStyleGradient(editor: ForgeEditor, layerId: string, effectId: string, gradient: Gradient, words: StyleWords = ENGLISH_STYLE_WORDS): boolean {
  return changeEffect(editor, layerId, effectId, (e) => ({ ...e, gradient }), (style) => words.change(words.name(style)), true)
}

export function removeStyle(editor: ForgeEditor, layerId: string, effectId: string, words: StyleWords = ENGLISH_STYLE_WORDS): boolean {
  const layer = styled(editor, layerId)
  const styles = layer ? stylesOf(layer) : undefined
  const effect = styles?.effects.find((e) => e.id === effectId)
  if (!layer || !styles || !effect) return false
  return update(editor, layer, { ...styles, effects: styles.effects.filter((e) => e.id !== effectId) }, words.remove(words.name(effect.style)))
}

/** Move an effect up or down in the list the panel shows. The order is the list's; where each draws is the style's own. */
export function moveStyle(editor: ForgeEditor, layerId: string, effectId: string, direction: 'up' | 'down', words: StyleWords = ENGLISH_STYLE_WORDS): boolean {
  const layer = styled(editor, layerId)
  const styles = layer ? stylesOf(layer) : undefined
  if (!layer || !styles) return false
  const i = styles.effects.findIndex((e) => e.id === effectId)
  const j = direction === 'up' ? i + 1 : i - 1
  if (i < 0 || j < 0 || j >= styles.effects.length) return false
  const effects = [...styles.effects]
  ;[effects[i], effects[j]] = [effects[j], effects[i]]
  return update(editor, layer, { ...styles, effects }, words.reorder)
}

/** Whether the layer's mask hides its effects as well as its pixels. */
export function setMaskHidesEffects(editor: ForgeEditor, layerId: string, hides: boolean, words: StyleWords = ENGLISH_STYLE_WORDS): boolean {
  const layer = styled(editor, layerId)
  const styles = layer ? stylesOf(layer) : undefined
  if (!layer || !styles || styles.maskHidesEffects === hides) return false
  return update(editor, layer, { ...styles, maskHidesEffects: hides }, words.maskEffects)
}

/** Take every effect off the layers. */
export function clearStyles(editor: ForgeEditor, layerIds: readonly string[], words: StyleWords = ENGLISH_STYLE_WORDS): boolean {
  return editor.updateLayers(layerIds, (l) => (isTiledLayer(l) && l.domain.styles ? withStyles(l, undefined) : null), words.clear)
}

/** A layer's styles to copy: the stack as it is, to be pasted onto other layers. */
export function copyStyles(editor: ForgeEditor, layerId: string): LayerStyles | null {
  const layer = styled(editor, layerId)
  const styles = layer ? stylesOf(layer) : undefined
  return styles && styles.effects.length ? { ...styles, effects: styles.effects.map((e) => ({ ...e })) } : null
}

/** Paste copied styles onto layers, replacing theirs. Each effect gets an id of its own on each layer. */
export function pasteStyles(editor: ForgeEditor, layerIds: readonly string[], styles: LayerStyles, words: StyleWords = ENGLISH_STYLE_WORDS): boolean {
  return editor.updateLayers(
    layerIds,
    (l) => (isTiledLayer(l) ? withStyles(l, { ...styles, effects: styles.effects.map((e) => ({ ...e, id: nid('fx') })) }) : null),
    words.paste,
  )
}
