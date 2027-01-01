import { useState, type ReactNode } from 'react'
import { IcObjectAlignBottom, IcObjectAlignCenter, IcObjectAlignLeft, IcObjectAlignMiddle, IcObjectAlignRight, IcObjectAlignTop, IcObjectDistributeH, IcObjectDistributeV } from '@/components/Icons'
import {
  IcAlignToArtboard,
  IcAlignToKey,
  IcAlignToSelection,
  IcObjectAlignCenterBoth,
  IcObjectDistributeBottom,
  IcObjectDistributeHCenter,
  IcObjectDistributeLeft,
  IcObjectDistributeRight,
  IcObjectDistributeTop,
  IcObjectDistributeVCenter,
} from '@/components/IconsTrace'
import { IcPitchCrop, IcPitchFitContain, IcPitchFitFill, IcPitchFitHeight, IcPitchFitWidth, IcPitchMatchHeight, IcPitchMatchWidth } from './PitchIcons'
import { arrangeCopy } from '@/lib/i18n/pitchArrangeMessages'
import { useLocale } from '@/lib/i18n'
import { DISTRIBUTE_ROW, type AlignEdge, type AlignTo, type DistributeKind, type FitMode } from '@/lib/pitch/arrange'
import { Section } from './InspectorFields'

/**
 * Arrange (after 43): the creative suite's Align panel (Trace's, 36.21) in
 * Pitch's inspector — the same four groups, in the same order: align
 * objects, distribute objects by a line, distribute spacing with an optional
 * exact gap, and align to the selection, a key object or the slide. One
 * click and one undo step each. Then what a slide adds: fitting to it
 * (extend, resize with proportions kept, one axis), the same size for
 * several objects and, for a picture, the crop.
 */

const ICON =
  'flex h-7 w-7 flex-none cursor-pointer items-center justify-center rounded text-ink hover:bg-panel2 focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-35 disabled:hover:bg-transparent'
const LABEL = 'text-[10px] text-muted'

type Glyph = (p: { size?: number }) => ReactNode
const EDGE_ICONS: Record<AlignEdge, Glyph> = {
  left: IcObjectAlignLeft,
  hcenter: IcObjectAlignCenter,
  right: IcObjectAlignRight,
  top: IcObjectAlignTop,
  vcenter: IcObjectAlignMiddle,
  bottom: IcObjectAlignBottom,
}
const LINE_ICONS: Record<AlignEdge, Glyph> = {
  top: IcObjectDistributeTop,
  vcenter: IcObjectDistributeVCenter,
  bottom: IcObjectDistributeBottom,
  left: IcObjectDistributeLeft,
  hcenter: IcObjectDistributeHCenter,
  right: IcObjectDistributeRight,
}
const TO_ICONS: Record<AlignTo, Glyph> = { selection: IcAlignToSelection, key: IcAlignToKey, slide: IcAlignToArtboard }
const ROW: readonly (AlignEdge | 'center')[] = ['left', 'hcenter', 'right', 'center', 'top', 'vcenter', 'bottom']

export interface ArrangeProps {
  count: number
  readOnly: boolean
  /** the selected objects, for the key object's menu */
  objects: { id: string; name: string }[]
  onAlign: (edge: AlignEdge | 'center', to: AlignTo, keyId: string | null) => void
  onDistribute: (kind: DistributeKind, to: AlignTo, spacing: number | null, keyId: string | null) => void
  onMatch: (dim: 'w' | 'h', keyId: string | null) => void
  onFit: (mode: FitMode) => void
  /** a single picture: enter the stage's crop, take the crop off, give it a shape */
  crop?: {
    cropped: boolean
    onCrop: () => void
    onReset: () => void
    onRatio: (aspect: number) => void
    slideAspect: number
  }
}

export function ArrangeFields({ count, readOnly, objects, onAlign, onDistribute, onMatch, onFit, crop }: ArrangeProps) {
  const t = arrangeCopy[useLocale()]
  const [chosen, setTo] = useState<AlignTo>('selection')
  const [keyPick, setKey] = useState<string | null>(null)
  const [gapText, setGap] = useState('')
  const to: AlignTo = count < 2 ? 'slide' : chosen
  // a key object only counts while it is still selected
  const keyId = to === 'key' && keyPick && objects.some((o) => o.id === keyPick) ? keyPick : null
  const gap = gapText.trim() === '' ? null : Number(gapText.replace(',', '.'))
  const badGap = gap !== null && !Number.isFinite(gap)
  const spacing = badGap ? null : gap
  const canDistribute = !readOnly && (count > 2 || (count > 1 && to === 'slide'))
  const canSpace = !readOnly && (count > 2 || (count > 1 && (to === 'slide' || spacing !== null)))
  const button = (key: string, label: string, icon: ReactNode, run: () => void, enabled = !readOnly, why?: string) => (
    <button key={key} type="button" className={ICON} disabled={!enabled} aria-label={label} title={enabled || !why ? label : `${label} — ${why}`} onClick={run}>
      {icon}
    </button>
  )
  return (
    <Section title={t.heading}>
      <div role="group" aria-label={t.align} className="flex flex-wrap items-center gap-0.5" title={t.keys}>
        {ROW.map((e) =>
          e === 'center'
            ? button('center', count < 2 || to === 'slide' ? t.centerBoth : `${t.edges.hcenter} + ${t.edges.vcenter}`, <IcObjectAlignCenterBoth size={16} />, () => onAlign('center', to, keyId))
            : button(e, t.edges[e], EDGE_ICONS[e]({ size: 16 }), () => onAlign(e, to, keyId)),
        )}
      </div>
      <div className="flex flex-col gap-0.5">
        <span className={LABEL}>{t.distribute}</span>
        <div role="group" aria-label={t.distribute} className="flex flex-wrap items-center gap-0.5">
          {DISTRIBUTE_ROW.map((k) => button(k, t.lines[k], LINE_ICONS[k]({ size: 16 }), () => onDistribute(k, to, null, keyId), canDistribute, t.needMore))}
        </div>
      </div>
      <div className="flex flex-wrap items-end gap-x-3 gap-y-1.5">
        <div className="flex flex-col gap-0.5">
          <span className={LABEL}>{t.spacing}</span>
          <div role="group" aria-label={t.spacing} className="flex items-center gap-0.5">
            {button('vspace', t.vspace, <IcObjectDistributeV size={16} />, () => onDistribute('vspace', to, spacing, keyId), canSpace, t.needSpace)}
            {button('hspace', t.hspace, <IcObjectDistributeH size={16} />, () => onDistribute('hspace', to, spacing, keyId), canSpace, t.needSpace)}
            <input
              type="text"
              inputMode="decimal"
              className="field ml-1 !h-6 !w-14 !px-1.5 !py-0 text-[11px] tabular-nums"
              aria-label={t.gap}
              aria-invalid={badGap || undefined}
              title={t.gapHint}
              placeholder="0"
              disabled={readOnly}
              value={gapText}
              onChange={(e) => setGap(e.currentTarget.value)}
            />
          </div>
        </div>
        <div className="flex flex-col gap-0.5">
          <span className={LABEL}>{t.to}</span>
          <div role="radiogroup" aria-label={t.to} className="flex items-center gap-0.5">
            {(['selection', 'key', 'slide'] as const).map((o) => {
              const label = `${t.to}: ${o === 'slide' ? t.toSlide : o === 'key' ? t.toKey : t.toSelection}`
              return (
                <button
                  key={o}
                  type="button"
                  role="radio"
                  aria-checked={to === o}
                  disabled={readOnly || count < 2}
                  aria-label={label}
                  title={count < 2 ? t.toWhy : label}
                  className={`${ICON} ${to === o ? 'bg-panel2 ring-1 ring-accent' : ''}`}
                  onClick={() => setTo(o)}
                >
                  {TO_ICONS[o]({ size: 16 })}
                </button>
              )
            })}
          </div>
        </div>
      </div>
      {to === 'key' && (
        <label className="grid grid-cols-[5.5rem_1fr] items-center gap-1" title={t.keyHint}>
          <span className={LABEL}>{t.key}</span>
          <select className="field !h-6 !py-0 text-[11px]" disabled={readOnly} value={keyId ?? ''} onChange={(e) => setKey(e.currentTarget.value || null)}>
            <option value="">{t.keyNone}</option>
            {objects.map((o) => (
              <option key={o.id} value={o.id}>
                {o.name}
              </option>
            ))}
          </select>
        </label>
      )}
      <div className="flex flex-wrap items-end gap-x-3 gap-y-1.5">
        <div className="flex flex-col gap-0.5">
          <span className={LABEL}>{t.fit}</span>
          <div role="group" aria-label={t.fit} className="flex items-center gap-0.5">
            {button('fill', t.fill, <IcPitchFitFill size={16} />, () => onFit('fill'))}
            {button('contain', t.contain, <IcPitchFitContain size={16} />, () => onFit('contain'))}
            {button('width', t.width, <IcPitchFitWidth size={16} />, () => onFit('width'))}
            {button('height', t.height, <IcPitchFitHeight size={16} />, () => onFit('height'))}
          </div>
        </div>
        {count > 1 && (
          <div className="flex flex-col gap-0.5">
            <span className={LABEL}>{t.match}</span>
            <div role="group" aria-label={t.match} className="flex items-center gap-0.5" title={t.matchHint}>
              {button('mw', t.matchW, <IcPitchMatchWidth size={16} />, () => onMatch('w', keyId))}
              {button('mh', t.matchH, <IcPitchMatchHeight size={16} />, () => onMatch('h', keyId))}
            </div>
          </div>
        )}
      </div>
      {crop && (
        <div role="group" aria-label={t.crop} className="flex flex-wrap items-center gap-1">
          <button type="button" className="btn !py-0.5" disabled={readOnly} onClick={crop.onCrop}>
            <IcPitchCrop size={13} /> {t.cropOnStage}
          </button>
          {/* an action, not a setting: each pick crops once, and the select goes back to its label */}
          <select
            className="field !w-auto !py-0.5 text-[11px]"
            aria-label={t.ratio}
            disabled={readOnly}
            value=""
            onChange={(e) => {
              const v = e.target.value
              if (v) crop.onRatio(v === 'slide' ? crop.slideAspect : Number(v))
            }}
          >
            <option value="" disabled>
              {t.ratio}…
            </option>
            <option value="slide">{t.ratioSlide}</option>
            <option value={String(16 / 9)}>16:9</option>
            <option value={String(4 / 3)}>4:3</option>
            <option value="1">1:1</option>
            <option value={String(3 / 4)}>3:4</option>
            <option value={String(9 / 16)}>9:16</option>
          </select>
          {crop.cropped && (
            <button type="button" className="cursor-pointer text-[10.5px] text-accent hover:underline" disabled={readOnly} onClick={crop.onReset}>
              {t.cropReset}
            </button>
          )}
        </div>
      )}
    </Section>
  )
}
