import { useRef, type ReactNode } from 'react'
import { ModeSelector } from '@/components/board/toolbar/ModeSelector'
import { IcCommonCommentAdd, IcCommonMoreCommands, IcCommonRedo, IcCommonToolsMedia, IcCommonUndo } from '@/components/lattice-glyphs/common'
import { IcMotionClipTrim, IcMotionEffectStack, IcMotionPreviewStart, IcMotionTimeline, IcMotionToolsAudio, IcMotionToolsKeyframes, IcMotionToolsTransform, IcMotionVideoTitle } from '@/components/lattice-glyphs/motion'
import { ToolbarAction, ToolbarFamily, ToolbarGroup, ToolbarOverflow, ToolbarRoot, ToolbarSeparator, useToolbarOverflow, type ToolbarMenuItem } from '@/components/ui/toolbar'
import { TOOLBAR_MODES } from '@/lib/board/toolbarMode'
import { useStore } from '@/store/useStore'
import { useUiStore } from '@/store/useUiStore'
import { useI18n } from '@/lib/i18n'
import { CreativeIcon } from '@/lib/creative/tools/icons'
import { prettyCombo } from '@/lib/creative/tools/shortcuts'
import { requestPanel } from '@/lib/creative/shell/panelRequests'
import { fluxCommand, hostOf, runFluxCommand, type FluxCommandName } from '@/lib/creative/modes/flux/editor/commands'
import type { FluxEditor } from '@/lib/creative/modes/flux/editor/editor'
import { TOOL_ID, TOOL_KEY, type FluxTool } from '@/lib/creative/modes/flux/editor/tools'
import { ownKeys, useFlux, useFluxText } from './useFlux'

/**
 * The bar under the timeline: the frames' Lattice toolbar in its Motion mode.
 */

const MODES = [...TOOLBAR_MODES, 'motion'] as const
const POINTERS: readonly FluxTool[] = ['select', 'hand', 'zoom']
const TRIMS: readonly FluxTool[] = ['ripple', 'roll', 'slip', 'slide', 'blade']
const MORE: readonly (FluxCommandName | null)[] = ['split', 'splitAll', 'trimStart', 'trimEnd', null, 'delete', 'rippleDelete', 'closeGap', null, 'link', 'enable', 'speed', null, 'addMarker', 'markIn', 'markOut', 'clearMarks', null, 'linkedSelection', 'saveFrame', 'frameToForge', 'retouchFrame', 'frameToFolio', null, 'sequenceSettings']

const KEYS: readonly FluxCommandName[] = ['keyPosition', 'keyScale', 'keyRotation', 'keyOpacity', 'previousKey', 'nextKey', 'easyEase', 'openCurves']

/** A tool of the bar, and how it reads in the menu when there is no room for it. */
interface Tool {
  id: string
  control: ReactNode
  items: ToolbarMenuItem[]
}

export function FluxToolbar({ editor, readOnly, setTool }: { editor: FluxEditor; readOnly: boolean; setTool: (id: string) => void }) {
  useFlux(editor)
  const text = useFluxText()
  const { bar } = useI18n().toolbar
  const w = text.toolbar
  const run = (name: FluxCommandName) => () => void runFluxCommand(editor, `flux.${name}`, !readOnly)
  const item = (name: FluxCommandName, separatorBefore = false): ToolbarMenuItem => {
    const c = fluxCommand(`flux.${name}`)!
    return { id: name, label: text.commands[name], shortcut: c.key && prettyCombo(c.key), disabled: c.mutates && readOnly, separatorBefore, run: run(name) }
  }
  const tool = (t: FluxTool): ToolbarMenuItem => ({ id: t, label: t === 'select' || t === 'hand' || t === 'zoom' ? w[t] : text.tool[t], icon: <CreativeIcon id={`flux.tool.${t}`} size={16} />, shortcut: TOOL_KEY[t].toUpperCase(), run: () => setTool(TOOL_ID[t]) })
  const more: ToolbarMenuItem[] = MORE.flatMap((name, i) => (name ? [item(name, MORE[i - 1] === null)] : []))

  const action = (id: string, icon: ReactNode, name: string, onRun: () => void, disabled = false): Tool => ({
    id,
    control: <ToolbarAction icon={icon} label={name} disabled={disabled} className="toolbar-control--tool" onRun={onRun} />,
    items: [{ id, label: name, icon, disabled, run: onRun }],
  })
  const trims = TRIMS.map(tool)
  const trimming = TRIMS.includes(editor.tool)
  const tools: readonly Tool[] = [
    action('timeline', <IcMotionTimeline size={16} />, w.timeline, () => requestPanel({ panelId: 'flux.timeline' })),
    {
      id: 'trims',
      control: <ToolbarFamily id="flux-trims" items={trims} menuLabel={w.trims} currentId={trimming ? editor.tool : undefined} pressed={trimming} defaultItemId="ripple" trigger={trimming ? undefined : { icon: <IcMotionClipTrim size={16} />, label: text.trim.trim }} />,
      items: trims,
    },
    action('transform', <IcMotionToolsTransform size={16} />, w.transform, run('openClip')),
    { id: 'keyframes', control: <ToolbarFamily id="flux-keyframes" items={KEYS.map((n, i) => item(n, i === 4 || i === 6))} menuLabel={w.keyframes} menuOnly chevron trigger={{ icon: <IcMotionToolsKeyframes size={16} />, label: w.keyframes }} />, items: KEYS.map((n, i) => item(n, i === 0)) },
    action('effects', <IcMotionEffectStack size={16} />, w.effects, run('openEffects')),
    action('titles', <IcMotionVideoTitle size={16} />, w.titles, run('openTitles')),
    action('audio', <IcMotionToolsAudio size={16} />, w.audio, run('openMixer')),
    action('preview', <IcMotionPreviewStart size={16} />, w.preview, () => hostOf(editor)?.transport?.toggle(), !editor.length),
  ]
  // the tools that find no room go into a menu, as the board's do
  const area = useRef<HTMLDivElement>(null)
  const pill = useRef<HTMLDivElement>(null)
  const visible = useToolbarOverflow(pill, tools.length, 40, area, 24)
  const folded = tools.slice(visible)

  return (
    <div ref={area} className="flex h-20 min-w-0 flex-none items-center justify-center bg-bg" data-bar-mode="motion" onKeyDown={ownKeys}>
      <div ref={pill}>
      <ToolbarRoot label={w.label} className="h-12 w-max gap-3 rounded-xl border border-bord bg-panel px-2 shadow-lg">
        <ToolbarGroup label={w.common} className="gap-2">
          <ToolbarFamily id="flux-pointers" items={POINTERS.map(tool)} menuLabel={w.pointers} currentId={POINTERS.includes(editor.tool) ? editor.tool : 'select'} pressed={POINTERS.includes(editor.tool)} />
          {action('comment', <IcCommonCommentAdd size={16} />, w.comment, () => requestPanel({ panelId: 'core.comments' })).control}
          <ToolbarFamily
            id="flux-media"
            items={[item('import'), item('importNumbered'), item('relink'), item('newBin', true), item('newSequence'), item('openMedia', true), item('openSequences')]}
            menuLabel={w.openMedia}
            menuOnly
            chevron
            trigger={{ icon: <IcCommonToolsMedia size={16} />, label: w.media }}
          />
        </ToolbarGroup>
        <ToolbarSeparator />
        <ToolbarGroup label={w.tools} className="gap-2">
          {tools.slice(0, visible).map((t) => (
            <span key={t.id} className="flex flex-none items-center" data-toolbar-item>
              {t.control}
            </span>
          ))}
          {folded.length > 0 && <ToolbarOverflow label={w.tools} items={folded.flatMap((t) => t.items)} density="compact" />}
        </ToolbarGroup>
        <ToolbarSeparator />
        <ToolbarGroup label={w.history} className="gap-2">
          <ToolbarAction icon={<IcCommonUndo size={16} />} label={w.undo} shortcut={prettyCombo('mod+z')} disabled={readOnly || !editor.canUndo} className="toolbar-control--tool" onRun={() => void editor.undo()} />
          <ToolbarAction icon={<IcCommonRedo size={16} />} label={w.redo} shortcut={prettyCombo('mod+shift+z')} disabled={readOnly || !editor.canRedo} className="toolbar-control--tool" onRun={() => void editor.redo()} />
          <ToolbarFamily id="flux-more" items={more} menuOnly trigger={{ icon: <IcCommonMoreCommands size={16} />, label: w.more }} menuLabel={w.more} />
        </ToolbarGroup>
        <ToolbarSeparator />
        <ModeSelector
          modes={MODES}
          mode="motion"
          label={bar.modes}
          names={{ board: bar.modeLabel(bar.mode.board), document: bar.modeLabel(bar.mode.document), ai: bar.modeLabel(bar.mode.ai), motion: bar.modeLabel(w.motion) }}
          onChange={(mode) => {
            // on the board they change the bar; here the bar is Flux's, and the others are where their tools are
            if (mode === 'board') useStore.getState().setViewMode('board')
            else if (mode === 'document') useStore.getState().setViewMode('doc')
            else if (mode === 'ai') useUiStore.getState().setAiPanelOpen(true)
          }}
        />
      </ToolbarRoot>
      </div>
    </div>
  )
}
