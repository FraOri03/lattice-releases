import { useState } from 'react'
import { useI18n } from '@/lib/i18n'
import { useComfyStore } from '@/store/comfyStore'
import { readNodes, type NodeWidget } from '@/lib/ai/comfy/workflowDoc'
import { inputSpec, type ComfyCatalogue, type ComfyInputSpec } from '@/lib/ai/comfy/objectInfo'
import { IcTrash, IcX } from '@/components/Icons'

/**
 * The selected node's inputs, as controls.
 *
 * ## Typed twice, on purpose
 *
 * The control is chosen from the engine's declaration when there is one, and
 * from the value already in the graph when there is not. Both paths are real:
 * with ComfyUI answering, a choice input becomes the dropdown of the models
 * *that machine* has and a number gets its bounds; with ComfyUI off, a
 * paragraph is still a textarea and a number is still a number field, because
 * the value says so.
 *
 * The fallback is the reason this panel does not gate itself on a healthy
 * engine. Somebody preparing a graph before starting ComfyUI is doing normal
 * work, and an inspector that greys out until a process starts would be
 * refusing it for no gain.
 *
 * ## Nothing here writes a node class
 *
 * Every label on screen — the class, the input names, the option values — is
 * read from the graph or the engine, never from a table in this repository.
 * That is the same split `comfy/pipeline.test.ts` enforces, and it is why
 * this panel works with custom nodes it has never heard of.
 */
export function ComfyInspector({ catalogue }: { catalogue: ComfyCatalogue | null }) {
  const t = useI18n()
  const doc = useComfyStore((s) => s.doc)
  const selected = useComfyStore((s) => s.selected)
  const setWidget = useComfyStore((s) => s.setWidget)
  const renameNode = useComfyStore((s) => s.renameNode)
  const removeNode = useComfyStore((s) => s.removeNode)
  const disconnect = useComfyStore((s) => s.disconnect)

  const node = doc && selected ? readNodes(doc.prompt).find((n) => n.id === selected) : undefined

  if (!node) {
    return (
      <aside className="flex w-[280px] flex-none flex-col border-l border-bord bg-panel">
        <Header title={t.comfy.inspector} />
        <p className="p-3 text-[11px] leading-relaxed text-muted">{t.comfy.noSelection}</p>
      </aside>
    )
  }

  const spec = catalogue?.get(node.classType)
  const missing = catalogue !== null && !spec

  return (
    <aside className="flex w-[280px] flex-none flex-col overflow-y-auto border-l border-bord bg-panel">
      <Header title={t.comfy.nodeId(node.id)} />

      <div className="space-y-3 p-3">
        <div className="space-y-1">
          <label
            className="block text-[10px] font-medium text-muted"
            htmlFor="comfy-node-title"
          >
            {t.comfy.nodeTitle}
          </label>
          <TitleField
            key={node.id}
            title={node.title}
            onRename={(title) => renameNode(node.id, title)}
          />
          <p className="truncate font-mono text-[10px] text-muted" title={node.classType}>
            {node.classType}
          </p>
          {missing && (
            <p className="rounded-md border border-bord bg-panel2 p-2 text-[10px] leading-relaxed text-muted">
              {t.comfy.unknownNode}
            </p>
          )}
        </div>

        {(node.links.length > 0 || node.open.length > 0) && (
          <section className="space-y-1">
            <h4 className="text-[10px] font-semibold tracking-widest text-muted uppercase">
              {t.comfy.connections}
            </h4>
            <ul className="space-y-1">
              {node.links.map((link) => (
                <li
                  key={link.input}
                  className="flex items-center gap-1.5 rounded-md border border-bord bg-panel2 px-2 py-1"
                >
                  <span className="min-w-0 flex-1 truncate text-[10.5px]">
                    <span className="font-mono">{link.input}</span>{' '}
                    <span className="text-muted">{t.comfy.fedBy(link.fromNode)}</span>
                  </span>
                  <button
                    type="button"
                    className="icon-btn flex-none"
                    title={t.comfy.disconnect}
                    aria-label={`${t.comfy.disconnect} ${link.input}`}
                    onClick={() => disconnect(node.id, link.input)}
                  >
                    <IcX size={10} />
                  </button>
                </li>
              ))}
              {node.open.map((input) => (
                <li
                  key={input}
                  className="rounded-md border border-dashed border-bord px-2 py-1 text-[10.5px]"
                >
                  <span className="font-mono">{input}</span>{' '}
                  <span className="text-muted">{t.comfy.notConnected}</span>
                </li>
              ))}
            </ul>
          </section>
        )}

        <section className="space-y-2">
          <h4 className="text-[10px] font-semibold tracking-widest text-muted uppercase">
            {t.comfy.widgets}
          </h4>
          {node.widgets.length === 0 ? (
            <p className="text-[10.5px] text-muted">{t.comfy.noWidgets}</p>
          ) : (
            node.widgets.map((widget) => (
              <WidgetField
                key={`${node.id}:${widget.name}`}
                widget={widget}
                spec={inputSpec(catalogue, node.classType, widget.name)}
                onChange={(value) => setWidget(node.id, widget.name, value)}
              />
            ))
          )}
        </section>

        <button
          type="button"
          className="btn w-full justify-center"
          onClick={() => removeNode(node.id)}
        >
          <IcTrash size={12} /> {t.comfy.deleteNode}
        </button>
      </div>
    </aside>
  )
}

function Header({ title }: { title: string }) {
  return (
    <div className="flex-none border-b border-bord px-3 py-2">
      <h3 className="text-[11px] font-semibold">{title}</h3>
    </div>
  )
}

/* ---------------- one input ---------------- */

function WidgetField({
  widget,
  spec,
  onChange,
}: {
  widget: NodeWidget
  spec: ComfyInputSpec | null
  onChange: (value: unknown) => void
}) {
  const kind = controlFor(widget, spec)
  const text = String(widget.value ?? '')
  const long = text.length > 60 || text.includes('\n')

  return (
    <div className="space-y-1">
      <label className="block font-mono text-[10px] text-muted" htmlFor={`w-${widget.name}`}>
        {widget.name}
      </label>

      {kind === 'choice' && spec?.choices && (
        <select
          id={`w-${widget.name}`}
          className="field"
          value={String(widget.value ?? '')}
          onChange={(e) => onChange(e.target.value)}
        >
          {/*
           * The stored value first when this machine does not offer it — a
           * graph naming a checkpoint the user has not downloaded must show
           * what it names, not silently retarget to whatever is first in
           * their folder.
           */}
          {!spec.choices.includes(String(widget.value)) && widget.value !== undefined && (
            <option value={String(widget.value)}>{String(widget.value)}</option>
          )}
          {spec.choices.map((choice) => (
            <option key={choice} value={choice}>
              {choice}
            </option>
          ))}
        </select>
      )}

      {kind === 'boolean' && (
        <label className="flex cursor-pointer items-center gap-1.5 text-[10.5px]">
          <input
            id={`w-${widget.name}`}
            type="checkbox"
            checked={widget.value === true}
            onChange={(e) => onChange(e.target.checked)}
          />
          {widget.name}
        </label>
      )}

      {kind === 'number' && (
        <NumberField id={`w-${widget.name}`} value={widget.value} spec={spec} onChange={onChange} />
      )}

      {kind === 'textarea' && (
        <textarea
          id={`w-${widget.name}`}
          // one element for a short line and a paragraph alike (#789): the
          // field used to turn from an input into a textarea at 60
          // characters, which remounted it mid-word and dropped the focus,
          // so every key after that went nowhere
          className={`field resize-y ${long ? 'min-h-20' : ''}`}
          rows={long ? 4 : 1}
          value={text}
          onChange={(e) => onChange(e.target.value)}
        />
      )}

      {kind === 'text' && (
        <input
          id={`w-${widget.name}`}
          className="field"
          value={String(widget.value ?? '')}
          onChange={(e) => onChange(e.target.value)}
        />
      )}
    </div>
  )
}

type Control = 'choice' | 'boolean' | 'number' | 'text' | 'textarea'

/**
 * Which control an input gets.
 *
 * The engine's declaration wins where it exists and the value decides
 * otherwise — with one exception worth stating: a `choice` input whose
 * options this machine does not list falls back to a text field rather than
 * an empty dropdown, because a dropdown with nothing in it is a control that
 * cannot be used to fix the very problem it is reporting.
 *
 * The long-text guess is a heuristic and only ever a cosmetic one: a value
 * with a newline or past a line's worth of characters gets the box that fits
 * it. Being wrong costs a field that is taller than it needed to be.
 */
function controlFor(widget: NodeWidget, spec: ComfyInputSpec | null): Control {
  if (spec?.kind === 'choice' && spec.choices && spec.choices.length > 0) return 'choice'
  if (spec?.kind === 'boolean') return 'boolean'
  if (spec?.kind === 'number') return 'number'
  if (spec?.kind === 'text') return spec.multiline ? 'textarea' : 'text'

  if (typeof widget.value === 'boolean') return 'boolean'
  if (typeof widget.value === 'number') return 'number'
  // Without a declaration a string may grow into a paragraph while it is
  // typed, so it always gets the box that can hold one (#789), sized to its
  // content, so a short value still reads as a line.
  return 'textarea'
}

/**
 * The node's name, edited as text (#806).
 *
 * Bound straight to the graph, the field showed what the graph does with a
 * title rather than what was typed: an emptied title IS the class name, and
 * a trailing space is trimmed, so select-all, Backspace and "Blue cube"
 * produced the class name with "Bluecube" glued on. The text being typed is kept here; the
 * graph gets each change (and trims it), and leaving the field shows the
 * name the node ended up with.
 */
function TitleField({ title, onRename }: { title: string; onRename: (title: string) => void }) {
  const [draft, setDraft] = useState<string | null>(null)
  return (
    <input
      id="comfy-node-title"
      className="field"
      value={draft ?? title}
      onChange={(e) => {
        setDraft(e.target.value)
        onRename(e.target.value)
      }}
      onBlur={() => setDraft(null)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.currentTarget.blur()
      }}
    />
  )
}

/** Whole numbers a JavaScript number holds exactly. */
const exactInteger = (text: string): boolean => {
  const clean = text.trim().replace(/^(-?)0+(?=\d)/, '$1')
  if (!/^-?\d+$/.test(clean)) return Number.isSafeInteger(Math.round(Number(clean)))
  return Number.isSafeInteger(Number(clean)) && String(Number(clean)) === clean
}

/**
 * A number input that says no to what it cannot keep (#790).
 *
 * A JavaScript number holds whole numbers exactly only up to 2^53 - 1, so a
 * seed like 9007199254740993 was stored, drawn and exported as ...992 while
 * the field went on showing what was typed. Past that limit the field now
 * refuses the value and says why; the graph keeps the previous one. The
 * typed text is held while the field is focused, so it can be emptied on the
 * way to a new value.
 */
function NumberField({
  id,
  value,
  spec,
  onChange,
}: {
  id: string
  value: unknown
  spec: ComfyInputSpec | null
  onChange: (value: unknown) => void
}) {
  const t = useI18n()
  const [draft, setDraft] = useState<string | null>(null)
  const [refused, setRefused] = useState(false)
  const integer = !!spec?.integer || (typeof value === 'number' && Number.isInteger(value))
  return (
    <>
      <input
        id={id}
        type="number"
        className="field"
        value={draft ?? String(Number(value ?? 0))}
        min={spec?.min}
        max={spec?.max}
        step={spec?.step ?? (spec?.integer ? 1 : 'any')}
        aria-invalid={refused || undefined}
        onChange={(e) => {
          const text = e.target.value
          setDraft(text)
          // An empty field parses to NaN, and NaN in a graph is a run that
          // fails several seconds later on the engine. The old value holds
          // until the field says a number.
          if (text.trim() === '') return
          const next = Number(text)
          if (!Number.isFinite(next)) return
          if (integer && !exactInteger(text)) {
            setRefused(true)
            return
          }
          setRefused(false)
          onChange(integer ? Math.round(next) : next)
        }}
        onBlur={() => {
          setDraft(null)
          setRefused(false)
        }}
      />
      {refused && (
        <p role="alert" className="text-[10px] leading-relaxed text-[var(--danger,#e5484d)]">
          {t.comfy.numberTooLarge}
        </p>
      )}
    </>
  )
}

/** Exported for the tests: the control choice is the interesting logic here. */
export const __test = { controlFor }
