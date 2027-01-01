import { useState } from 'react'
import { CreativeIcon } from '@/lib/creative/tools/icons'
import { adjustLast, operators } from './operators'
import { useStudio, useStudioState } from './context'
import { NumberField, Toggle } from './fields'

/**
 * "Adjust last operation": after adding a cylinder, insetting faces or
 * cutting a loop, its numbers stay open in the viewport's corner, and changing
 * one runs the operation again from where it started — the one step in the
 * history is replaced, not added to.
 */
export function AdjustLast() {
  const api = useStudio()
  const { words } = api
  const last = useStudioState((s) => (s.lastOp && s.lastOp.depth === s.past.length ? s.lastOp : null))
  const [open, setOpen] = useState(true)
  const operator = last ? operators.get(last.operatorId) : undefined
  if (!last || !operator?.params?.length) return null
  const title = words.ops[last.operatorId] ?? last.operatorId
  return (
    <section
      id="studio3d-adjust-last"
      aria-label={words.params.title}
      tabIndex={-1}
      className="absolute bottom-2 left-2 w-60 rounded-lg border border-bord bg-panel/95 text-xs text-ink shadow-lg backdrop-blur"
    >
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="flex w-full items-center gap-1.5 px-2.5 py-1.5 text-left font-medium hover:bg-panel2">
        <CreativeIcon id={open ? 'studio3d.collapse' : 'studio3d.expand'} size={12} />
        <span className="truncate">{title}</span>
        <span className="ml-auto truncate text-[10px] text-muted">{words.params.title}</span>
      </button>
      {open && (
        <div className="space-y-1 border-t border-bord p-2">
          {operator.params.map((param) => {
            const label = words.params[param.key] ?? param.key
            const raw = last.params[param.key]
            if (param.boolean) {
              return <Toggle key={param.key} label={label} checked={Boolean(raw)} onChange={(value) => adjustLast(api.context, { [param.key]: param.integer ? Number(value) : value })} />
            }
            const value = Number(raw ?? 0)
            return (
              <div key={param.key} className="grid grid-cols-[1fr_7rem] items-center gap-2">
                <span className="truncate text-muted">{label}</span>
                <NumberField
                  label={label}
                  showLabel={false}
                  value={value}
                  step={param.step ?? 0.1}
                  min={param.min}
                  max={param.max}
                  integer={param.integer}
                  precision={param.integer ? 0 : 4}
                  onPreview={(next) => adjustLast(api.context, { [param.key]: next })}
                  onCommit={(next) => adjustLast(api.context, { [param.key]: next })}
                />
              </div>
            )
          })}
        </div>
      )}
    </section>
  )
}
