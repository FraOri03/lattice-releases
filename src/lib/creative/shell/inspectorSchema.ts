/**
 * The data-driven inspector (25.2).
 *
 * An environment declares what the current selection exposes; the shell
 * renders it. Nobody writes a Properties panel.
 *
 * The prototype states the design reason as *"panel count stays low"*: the
 * inspector's sections follow the selected object's type, so a suite of four
 * environments with dozens of object types still has one Properties panel
 * rather than one panel per type. The consequence for the Core is this file:
 * a section is a value, a field is a value, and the same renderer draws a
 * rectangle's corner radii and a clip's in-point.
 *
 * ## Mixed selections are a first-class case, not an edge case
 *
 * Selecting a rectangle and a text frame is what people do. `mergeSchemas`
 * keeps the fields the whole selection agrees on and marks the ones it does
 * not as mixed — rather than showing the first object's values, which is how
 * an inspector comes to silently apply one object's font size to nine others.
 */

export type FieldValue = number | string | boolean | null

export type InspectorField =
  | { kind: 'number'; id: string; labelKey: string; value: FieldValue; unitKey?: string; step?: number; min?: number; max?: number }
  | { kind: 'text'; id: string; labelKey: string; value: FieldValue }
  | { kind: 'toggle'; id: string; labelKey: string; value: FieldValue }
  | { kind: 'color'; id: string; labelKey: string; value: FieldValue }
  | { kind: 'select'; id: string; labelKey: string; value: FieldValue; options: { value: string; labelKey: string }[] }
  /** A read-only fact — a link's status, a resolution, a duration. */
  | { kind: 'readout'; id: string; labelKey: string; value: FieldValue }

export interface InspectorSection {
  id: string
  labelKey: string
  fields: InspectorField[]
  /** Sections sort by this; the Core's own sections use 0, 10, 20. */
  order: number
}

export interface InspectorSchema {
  /** What the selection is, for the panel's heading. */
  subjectKey: string
  sections: InspectorSection[]
}

export const EMPTY_SCHEMA: InspectorSchema = { subjectKey: 'creative.panel.empty', sections: [] }

/** The marker a field carries when the selection disagrees about its value. */
export const MIXED = Symbol('mixed')
export type MergedValue = FieldValue | typeof MIXED

export interface MergedField extends Omit<InspectorField, 'value'> {
  value: MergedValue
}

export interface MergedSection {
  id: string
  labelKey: string
  order: number
  fields: MergedField[]
}

/**
 * Merge the schemas of every selected object.
 *
 * A section survives only if every object has it; a field survives only if
 * every object in that section has it. Values that differ become `MIXED`.
 * That is stricter than "union everything", and deliberately: a field shown
 * for a selection where it means nothing is a field that will be edited by
 * accident.
 */
export function mergeSchemas(schemas: readonly InspectorSchema[]): MergedSection[] {
  if (!schemas.length) return []
  const [first, ...rest] = schemas
  const sections: MergedSection[] = []
  for (const section of first.sections) {
    const counterparts = rest.map((s) => s.sections.find((x) => x.id === section.id))
    if (counterparts.some((c) => !c)) continue
    const fields: MergedField[] = []
    for (const field of section.fields) {
      const others = counterparts.map((c) => c?.fields.find((f) => f.id === field.id))
      if (others.some((o) => !o || o.kind !== field.kind)) continue
      const differs = others.some((o) => o?.value !== field.value)
      fields.push({ ...field, value: differs ? MIXED : field.value } as MergedField)
    }
    if (fields.length) {
      sections.push({ id: section.id, labelKey: section.labelKey, order: section.order, fields })
    }
  }
  return sections.sort((a, b) => a.order - b.order)
}

/**
 * The sections the Core contributes for any object at all, whatever the
 * environment: identity, transform and the four flags. An environment adds its
 * own on top rather than re-declaring these, which is what makes "the same
 * object properties in all four" mechanical rather than remembered.
 */
export function coreSections(input: {
  name: string
  x: number
  y: number
  width: number
  height: number
  rotation: number
  hidden: boolean
  locked: boolean
  excludeFromExport: boolean
  hitTestable: boolean
}): InspectorSection[] {
  return [
    {
      id: 'core.identity',
      labelKey: 'creative.panel.properties',
      order: 0,
      fields: [{ kind: 'text', id: 'name', labelKey: 'creative.panel.properties', value: input.name }],
    },
    {
      id: 'core.transform',
      labelKey: 'creative.tool.transform',
      order: 10,
      fields: [
        { kind: 'number', id: 'x', labelKey: 'creative.status.cursor', value: input.x, step: 1 },
        { kind: 'number', id: 'y', labelKey: 'creative.status.cursor', value: input.y, step: 1 },
        { kind: 'number', id: 'width', labelKey: 'creative.status.cursor', value: input.width, step: 1, min: 0 },
        { kind: 'number', id: 'height', labelKey: 'creative.status.cursor', value: input.height, step: 1, min: 0 },
        { kind: 'number', id: 'rotation', labelKey: 'creative.ui.rotate', value: input.rotation, step: 0.1 },
      ],
    },
    {
      id: 'core.flags',
      labelKey: 'creative.panel.layers',
      order: 20,
      fields: [
        { kind: 'toggle', id: 'hidden', labelKey: 'creative.panel.layers', value: input.hidden },
        { kind: 'toggle', id: 'locked', labelKey: 'creative.panel.layers', value: input.locked },
        { kind: 'toggle', id: 'excludeFromExport', labelKey: 'creative.tool.export', value: input.excludeFromExport },
        { kind: 'toggle', id: 'hitTestable', labelKey: 'creative.tool.select', value: input.hitTestable },
      ],
    },
  ]
}
