import type { ControlComponent, GalleryComponent, HotspotComponent, PanelsComponent } from '../model'
import type { ResolvedComponent } from '../steps'
import { el, withAsset, type LiveNode } from './dom'
import type { RenderContext } from './render'

/**
 * Galleries, controls, tabs, accordions, flip cards and hotspots (43.9, after 43).
 *
 * Each is plain DOM with its own small state. A still render (PDF, print, the
 * PowerPoint pictures) draws the state the deck saved and wires nothing. A live
 * one marks itself `data-interactive`, so a click inside it does not advance
 * the deck, and stops the arrow keys it uses from reaching the player.
 *
 * A step can drive them too (after 43): the picture a gallery shows, the open
 * tab, the side of a card, the open note. `pitchUpdate` lands on a step's
 * state — only when the step changes it, so what a viewer opened stays open
 * until the deck moves it — and `pitchPose` stands `t` of the way between
 * two, which is how the player and the timeline's scrub slide, turn and fade
 * them.
 */

/** The event a control sends when a viewer picks a value; the player re-renders what it binds. */
export const PARAM_EVENT = 'pitch-param'

export interface ParamEventDetail {
  param: string
  value: string
}

let uid = 0
const nextId = (prefix: string) => `${prefix}-${++uid}`

/** Arrow keys that move inside a component, and only there. */
function arrows(node: HTMLElement, move: (delta: number, home?: 'first' | 'last') => void): void {
  node.addEventListener('keydown', (e) => {
    const delta = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0
    if (delta) move(delta)
    else if (e.key === 'Home') move(0, 'first')
    else if (e.key === 'End') move(0, 'last')
    else return
    e.preventDefault()
    e.stopPropagation()
  })
}

const wrap = (i: number, n: number) => ((i % n) + n) % n
const clampIndex = (i: unknown, n: number) => Math.max(0, Math.min(n - 1, Math.floor(Number(i)) || 0))

/* ---------------- gallery ---------------- */

function picture(ctx: RenderContext, assetId: string, alt: string, cls = 'pg-img'): HTMLImageElement {
  const img = el(ctx.doc, 'img', cls)
  img.alt = alt
  img.decoding = 'async'
  img.draggable = false
  withAsset(ctx, assetId, (u) => { img.src = u })
  return img
}

/** A figure that shows one item, filled again only when the item changes. */
function itemFigure(ctx: RenderContext, c: GalleryComponent, cls = 'pg-cell') {
  const fig = el(ctx.doc, 'figure', cls)
  let shows = -1
  return {
    fig,
    fill(i: number) {
      if (i === shows) return
      shows = i
      const item = c.items[i]
      const cap = item.caption ? [el(ctx.doc, 'figcaption', 'pg-cap', item.caption)] : []
      fig.replaceChildren(picture(ctx, item.assetId, item.alt), ...cap)
    },
  }
}

export function renderGallery(c: GalleryComponent, ctx: RenderContext): HTMLElement {
  const box = el(ctx.doc, 'div', `pg pg-${c.layout}`) as LiveNode
  if (!c.items.length) return box
  if (c.layout === 'grid') {
    box.style.gridTemplateColumns = `repeat(${c.columns}, 1fr)`
    for (const item of c.items) {
      const fig = el(ctx.doc, 'figure', 'pg-cell')
      fig.append(picture(ctx, item.assetId, item.alt))
      if (item.caption) fig.append(el(ctx.doc, 'figcaption', 'pg-cap', item.caption))
      box.append(fig)
    }
    return box
  }
  if (c.layout === 'compare') {
    const [before, after = before] = c.items
    const top = picture(ctx, after.assetId, after.alt, 'pg-img pg-after')
    const line = el(ctx.doc, 'span', 'pg-divider')
    const set = (split: number) => {
      top.style.clipPath = `inset(0 0 0 ${split * 100}%)`
      line.style.left = `${split * 100}%`
    }
    set(c.split)
    box.append(picture(ctx, before.assetId, before.alt), top, line)
    if (!ctx.still) {
      box.dataset.interactive = ''
      const range = el(ctx.doc, 'input', 'pg-range')
      range.type = 'range'
      range.min = '0'
      range.max = '100'
      range.value = String(Math.round(c.split * 100))
      range.setAttribute('aria-label', `${before.alt || 'Before'} / ${after.alt || 'After'}`)
      range.addEventListener('input', () => set(Number(range.value) / 100))
      range.addEventListener('keydown', (e) => e.stopPropagation())
      box.append(range)
    }
    return box
  }
  if (c.layout === 'stack') return renderStack(c, ctx, box)
  // carousel: one item at a time
  const n = c.items.length
  let index = clampIndex(c.index, n)
  const main = itemFigure(ctx, c)
  // the next picture, sliding in over the current one while a step changes it
  const next = itemFigure(ctx, c, 'pg-cell pg-ghost')
  const count = el(ctx.doc, 'span', 'pg-count')
  const show = () => {
    main.fill(index)
    main.fig.style.transform = ''
    next.fig.remove()
    count.textContent = `${index + 1} / ${n}`
  }
  show()
  box.append(main.fig)
  if (ctx.still) return box
  let applied = index
  box.pitchUpdate = (s) => {
    const i = clampIndex((s as ResolvedComponent & GalleryComponent).index, n)
    if (i === applied) return
    applied = i
    index = i
    show()
  }
  box.pitchPose = (from, to, t) => {
    const a = clampIndex((from as ResolvedComponent & GalleryComponent).index, n)
    const b = clampIndex((to as ResolvedComponent & GalleryComponent).index, n)
    applied = -1
    if (a === b || t >= 1 || (from as ResolvedComponent).hidden) {
      index = b
      show()
      return
    }
    const dir = b > a ? 1 : -1
    index = a
    main.fill(a)
    next.fill(b)
    if (!next.fig.isConnected) box.insertBefore(next.fig, main.fig.nextSibling)
    main.fig.style.transform = `translateX(${-dir * t * 100}%)`
    next.fig.style.transform = `translateX(${dir * (1 - t) * 100}%)`
    count.textContent = `${(t < 0.5 ? a : b) + 1} / ${n}`
  }
  if (n > 1) {
    box.dataset.interactive = ''
    box.setAttribute('role', 'group')
    box.setAttribute('aria-roledescription', 'carousel')
    const go = (delta: number, home?: 'first' | 'last') => {
      const was = index
      index = home === 'first' ? 0 : home === 'last' ? n - 1 : wrap(index + delta, n)
      show()
      const dir = index >= was ? 1 : -1
      main.fig.animate?.([{ opacity: 0.4, transform: `translateX(${dir * 8}%)` }, { opacity: 1, transform: 'none' }], { duration: 280, easing: 'ease-out' })
    }
    const button = (label: string, glyph: string, delta: number) => {
      const b = el(ctx.doc, 'button', `pg-nav pg-${delta < 0 ? 'prev' : 'next'}`, glyph)
      b.type = 'button'
      b.setAttribute('aria-label', label)
      b.addEventListener('click', () => go(delta))
      return b
    }
    count.setAttribute('aria-live', 'polite')
    box.append(button('Previous', '‹', -1), button('Next', '›', 1), count)
    arrows(box, go)
  }
  return box
}

/** Prints fanned on a table, the current one on top; the next one is under it (after 43). */
function renderStack(c: GalleryComponent, ctx: RenderContext, box: LiveNode): HTMLElement {
  const n = c.items.length
  const tilt = [-5, 4, -2, 6, -4, 3]
  const cards = c.items.map((item) => {
    const fig = el(ctx.doc, 'figure', 'pg-card')
    fig.append(picture(ctx, item.assetId, item.alt))
    if (item.caption) fig.append(el(ctx.doc, 'figcaption', 'pg-cap', item.caption))
    box.append(fig)
    return fig
  })
  const depth = (k: number, top: number) => wrap(k - top, n)
  const rest = (k: number, d: number) => `translateY(${d * 14}px) scale(${1 - Math.min(d, 4) * 0.035}) rotate(${d === 0 ? 0 : tilt[k % tilt.length]}deg)`
  /** the pile with `from` on top, `t` of the way to `to` on top: the old top card flies off */
  const arrange = (from: number, to: number, t: number) => {
    cards.forEach((fig, k) => {
      const d0 = depth(k, from)
      const d1 = depth(k, to)
      if (k === from && from !== to && t < 1) {
        const dir = to > from || (from === n - 1 && to === 0) ? 1 : -1
        fig.style.transform = `translateX(${dir * 115 * t}%) rotate(${dir * 18 * t}deg)`
        fig.style.zIndex = String(n + 1)
        fig.style.opacity = String(1 - Math.max(0, t - 0.6) / 0.4)
        return
      }
      const d = d0 + (d1 - d0) * t
      fig.style.transform = rest(k, d)
      fig.style.zIndex = String(n - Math.round(d))
      fig.style.opacity = d > 4 ? '0' : '1'
    })
  }
  let top = clampIndex(c.index, n)
  arrange(top, top, 1)
  if (ctx.still) return box
  let applied = top
  box.pitchUpdate = (s) => {
    const i = clampIndex((s as ResolvedComponent & GalleryComponent).index, n)
    if (i === applied) return
    applied = top = i
    arrange(i, i, 1)
  }
  box.pitchPose = (from, to, t) => {
    applied = -1
    arrange(clampIndex((from as ResolvedComponent & GalleryComponent).index, n), clampIndex((to as ResolvedComponent & GalleryComponent).index, n), t)
  }
  if (n > 1) {
    box.dataset.interactive = ''
    box.tabIndex = 0
    box.setAttribute('role', 'group')
    box.setAttribute('aria-roledescription', 'carousel')
    const go = (delta: number, home?: 'first' | 'last') => {
      const was = top
      top = home === 'first' ? 0 : home === 'last' ? n - 1 : wrap(top + delta, n)
      // a short flight, drawn as the step's own would be
      const began = performance.now()
      const fly = (now: number) => {
        const t = Math.min(1, (now - began) / 420)
        arrange(was, top, 1 - (1 - t) ** 3)
        if (t < 1) requestAnimationFrame(fly)
      }
      requestAnimationFrame(fly)
    }
    box.addEventListener('click', () => go(1))
    arrows(box, go)
  }
  return box
}

/* ---------------- control ---------------- */

export function renderControl(c: ControlComponent, ctx: RenderContext): HTMLElement {
  const style = c.style === 'toggle' && c.options.length !== 2 ? 'segmented' : (c.style ?? 'segmented')
  const box = el(ctx.doc, 'div', `pk pk-${style}`) as LiveNode
  box.setAttribute('aria-label', c.name ?? c.param)
  let value = c.value
  const pick = (v: string) => {
    if (v === value || ctx.still) return
    box.dispatchEvent(new CustomEvent<ParamEventDetail>(PARAM_EVENT, { bubbles: true, composed: true, detail: { param: c.param, value: v } }))
  }
  let reflect: (v: string) => void
  if (style === 'slider') {
    const at = (v: string) => Math.max(0, c.options.findIndex((o) => o.value === v))
    const range = el(ctx.doc, 'input', 'pk-range')
    range.type = 'range'
    range.min = '0'
    range.max = String(Math.max(0, c.options.length - 1))
    range.step = '1'
    range.setAttribute('aria-label', c.name ?? c.param)
    const out = el(ctx.doc, 'output', 'pk-out')
    const ticks = el(ctx.doc, 'div', 'pk-ticks')
    for (const o of c.options) ticks.append(el(ctx.doc, 'span', undefined, o.label))
    reflect = (v) => {
      range.value = String(at(v))
      range.setAttribute('aria-valuetext', c.options[at(v)]?.label ?? '')
      out.textContent = c.options[at(v)]?.label ?? ''
      ticks.querySelectorAll('span').forEach((s, k) => s.toggleAttribute('data-on', k === at(v)))
    }
    range.disabled = ctx.still
    range.addEventListener('input', () => pick(c.options[Number(range.value)]?.value ?? value))
    range.addEventListener('keydown', (e) => e.stopPropagation())
    box.append(out, range, ticks)
  } else if (style === 'toggle') {
    const [off, on] = c.options
    const sw = el(ctx.doc, 'button', 'pk-switch')
    sw.type = 'button'
    sw.setAttribute('role', 'switch')
    sw.append(el(ctx.doc, 'span', 'pk-thumb'))
    const left = el(ctx.doc, 'span', 'pk-side', off.label)
    const right = el(ctx.doc, 'span', 'pk-side', on.label)
    reflect = (v) => {
      sw.setAttribute('aria-checked', String(v === on.value))
      left.toggleAttribute('data-on', v !== on.value)
      right.toggleAttribute('data-on', v === on.value)
    }
    sw.setAttribute('aria-label', `${off.label} / ${on.label}`)
    sw.addEventListener('click', () => pick(value === on.value ? off.value : on.value))
    box.append(left, sw, right)
  } else {
    box.setAttribute('role', 'radiogroup')
    const buttons = c.options.map((o) => {
      const b = el(ctx.doc, 'button', 'pk-opt')
      b.append(el(ctx.doc, 'span', 'pk-label', o.label))
      b.type = 'button'
      b.setAttribute('role', 'radio')
      b.dataset.value = o.value
      b.addEventListener('click', () => pick(o.value))
      return b
    })
    const feedback = style === 'quiz' ? el(ctx.doc, 'p', 'pk-feedback') : null
    feedback?.setAttribute('aria-live', 'polite')
    reflect = (v) => {
      for (const b of buttons) {
        const mine = b.dataset.value === v
        b.setAttribute('aria-checked', String(mine))
        b.tabIndex = mine || (v === '' && b === buttons[0]) ? 0 : -1
        if (!feedback) continue
        // after a pick a quiz shows the right answer, and marks a wrong pick
        const verdict = v === '' ? '' : b.dataset.value === c.answer ? 'right' : mine ? 'wrong' : ''
        if (verdict) b.dataset.verdict = verdict
        else delete b.dataset.verdict
      }
      if (feedback) {
        const right = v !== '' && v === c.answer
        feedback.textContent = v === '' ? '' : `${right ? '✓' : '✗'} ${(right ? c.feedback?.right : c.feedback?.wrong) ?? ''}`.trim()
        feedback.dataset.verdict = v === '' ? '' : right ? 'right' : 'wrong'
      }
    }
    const list = el(ctx.doc, 'div', 'pk-options')
    list.append(...buttons)
    box.append(list)
    if (feedback) box.append(feedback)
    if (!ctx.still)
      arrows(list, (delta, home) => {
        const at = c.options.findIndex((o) => o.value === value)
        const next = home === 'first' ? 0 : home === 'last' ? c.options.length - 1 : wrap(at + delta, c.options.length)
        pick(c.options[next].value)
      })
  }
  reflect(value)
  if (ctx.still) return box
  box.dataset.interactive = ''
  // a pick comes back as the scene's new state: the control shows it without being redrawn
  box.pitchUpdate = (s) => {
    const v = (s as ResolvedComponent & ControlComponent).value
    if (v === value) return
    value = v
    reflect(v)
  }
  return box
}

/* ---------------- tabs, accordion and flip card ---------------- */

export function renderPanels(c: PanelsComponent, ctx: RenderContext): HTMLElement {
  const box = el(ctx.doc, 'div', `pp pp-${c.layout}`) as LiveNode
  if (c.layout === 'flip') return renderFlip(c, ctx, box)
  let open = c.open
  let select: (i: number) => void
  let fade: (node: HTMLElement | undefined, t: number) => void = () => undefined
  let bodyOf: (i: number) => HTMLElement | undefined
  if (c.layout === 'tabs') {
    const list = el(ctx.doc, 'div', 'pp-list')
    list.setAttribute('role', 'tablist')
    const panel = el(ctx.doc, 'div', 'pp-body')
    panel.setAttribute('role', 'tabpanel')
    panel.id = nextId('pp')
    const tabs = c.panels.map((p, i) => {
      const t = el(ctx.doc, 'button', 'pp-tab', p.title)
      t.type = 'button'
      t.setAttribute('role', 'tab')
      t.setAttribute('aria-controls', panel.id)
      t.addEventListener('click', () => {
        select(i)
        panel.animate?.([{ opacity: 0, transform: 'translateY(10px)' }, { opacity: 1, transform: 'none' }], { duration: 240, easing: 'ease-out' })
      })
      return t
    })
    select = (i: number) => {
      open = i
      tabs.forEach((t, k) => {
        t.setAttribute('aria-selected', String(k === i))
        t.tabIndex = k === i ? 0 : -1
      })
      panel.textContent = c.panels[i]?.body ?? ''
    }
    bodyOf = () => panel
    fade = (node, t) => {
      if (node) node.style.opacity = t >= 1 ? '' : String(t)
    }
    select(Math.max(0, open))
    list.append(...tabs)
    box.append(list, panel)
    if (!ctx.still) {
      box.dataset.interactive = ''
      arrows(list, (delta, home) => {
        const i = home === 'first' ? 0 : home === 'last' ? tabs.length - 1 : wrap(open + delta, tabs.length)
        select(i)
        tabs[i].focus()
      })
    }
  } else {
    // accordion: a heading button per panel, at most one open
    const rows = c.panels.map((p, i) => {
      const row = el(ctx.doc, 'div', 'pp-row')
      const head = el(ctx.doc, 'button', 'pp-head', p.title)
      head.type = 'button'
      const body = el(ctx.doc, 'div', 'pp-body', p.body)
      body.id = nextId('pp')
      head.setAttribute('aria-controls', body.id)
      head.addEventListener('click', () => select(open === i ? -1 : i))
      row.append(head, body)
      return { row, head, body }
    })
    select = (i: number) => {
      open = i
      rows.forEach((r, k) => {
        r.head.setAttribute('aria-expanded', String(k === open))
        r.body.hidden = k !== open
      })
    }
    bodyOf = (i) => rows[i]?.body
    fade = (node, t) => {
      if (node) node.style.opacity = t >= 1 ? '' : String(t)
    }
    select(c.open)
    box.append(...rows.map((r) => r.row))
    if (!ctx.still) box.dataset.interactive = ''
  }
  if (ctx.still) return box
  let applied = c.open
  box.pitchUpdate = (s) => {
    const i = (s as ResolvedComponent & PanelsComponent).open
    if (i === applied) return
    applied = i
    select(c.layout === 'tabs' ? Math.max(0, i) : i)
    fade(bodyOf(i), 1)
  }
  box.pitchPose = (from, to, t) => {
    const a = (from as ResolvedComponent & PanelsComponent).open
    const b = (to as ResolvedComponent & PanelsComponent).open
    applied = NaN
    const i = t > 0 ? b : a
    select(c.layout === 'tabs' ? Math.max(0, i) : i)
    fade(bodyOf(i), a === b ? 1 : t)
  }
  return box
}

/** A card with a front and a back that turns over (after 43): a click turns it, and so can a step. */
function renderFlip(c: PanelsComponent, ctx: RenderContext, box: LiveNode): HTMLElement {
  const card = el(ctx.doc, 'div', 'pp-card')
  const face = (p: PanelsComponent['panels'][number] | undefined, cls: string) => {
    const f = el(ctx.doc, 'div', `pp-face ${cls}`)
    f.append(el(ctx.doc, 'div', 'pp-face-title', p?.title ?? ''), el(ctx.doc, 'div', 'pp-face-body', p?.body ?? ''))
    return f
  }
  const front = face(c.panels[0], 'pp-front')
  const back = face(c.panels[1] ?? c.panels[0], 'pp-back')
  card.append(front, back)
  box.append(card)
  let side = c.open > 0 ? 1 : 0
  const turn = (angle: number) => {
    card.style.transform = `rotateY(${angle}deg)`
    front.setAttribute('aria-hidden', String(angle % 360 >= 90 && angle % 360 < 270))
    back.setAttribute('aria-hidden', String(!(angle % 360 >= 90 && angle % 360 < 270)))
  }
  turn(side * 180)
  // paper shows the side the deck saved
  if (ctx.still) return box
  box.dataset.interactive = ''
  card.tabIndex = 0
  card.setAttribute('role', 'button')
  card.setAttribute('aria-pressed', String(side === 1))
  card.setAttribute('aria-label', c.panels[0]?.title || c.name || 'Card')
  const flip = () => {
    side = 1 - side
    card.style.transition = ''
    card.setAttribute('aria-pressed', String(side === 1))
    turn(side * 180)
  }
  card.addEventListener('click', flip)
  card.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' && e.key !== ' ') return
    e.preventDefault()
    e.stopPropagation()
    flip()
  })
  let applied = side
  box.pitchUpdate = (s) => {
    const next = (s as ResolvedComponent & PanelsComponent).open > 0 ? 1 : 0
    if (next === applied) return
    applied = side = next
    card.style.transition = 'none'
    turn(side * 180)
  }
  box.pitchPose = (from, to, t) => {
    const a = (from as ResolvedComponent & PanelsComponent).open > 0 ? 1 : 0
    const b = (to as ResolvedComponent & PanelsComponent).open > 0 ? 1 : 0
    applied = -1
    side = t >= 1 ? b : a
    card.style.transition = 'none'
    turn((a + (b - a) * t) * 180)
  }
  return box
}

/* ---------------- hotspot ---------------- */

export function renderHotspot(c: HotspotComponent, ctx: RenderContext): HTMLElement {
  const box = el(ctx.doc, 'div', `ph${ctx.still ? '' : ' ph-live'}`) as LiveNode
  if (c.assetId) box.append(picture(ctx, c.assetId, c.alt, 'ph-img'))
  const note = el(ctx.doc, 'div', 'ph-note')
  note.hidden = true
  note.setAttribute('role', 'status')
  let shown = -1
  const pins = c.spots.map((s, i) => {
    const pin = el(ctx.doc, 'button', 'ph-pin', String(i + 1))
    pin.type = 'button'
    pin.style.left = `${s.x * 100}%`
    pin.style.top = `${s.y * 100}%`
    pin.setAttribute('aria-label', s.label || String(i + 1))
    pin.setAttribute('aria-expanded', 'false')
    pin.addEventListener('click', () => show(shown === i ? -1 : i))
    return pin
  })
  const show = (i: number, t = 1) => {
    shown = i
    pins.forEach((p, k) => p.setAttribute('aria-expanded', String(k === i)))
    const s = c.spots[i]
    note.hidden = !s
    if (!s) return
    note.replaceChildren(el(ctx.doc, 'strong', undefined, s.label), el(ctx.doc, 'p', undefined, s.body))
    note.style.left = `${Math.min(s.x, 0.6) * 100}%`
    note.style.top = `${Math.min(s.y + 0.06, 0.7) * 100}%`
    note.style.opacity = t >= 1 ? '' : String(t)
    note.style.transform = t >= 1 ? '' : `translateY(${(1 - t) * 14}px) scale(${0.96 + 0.04 * t})`
  }
  box.append(...pins, note)
  if (ctx.still) {
    // the export lists every note under its number, since nothing can be opened on paper
    const legend = el(ctx.doc, 'ol', 'ph-legend')
    for (const s of c.spots) {
      const li = el(ctx.doc, 'li')
      li.append(el(ctx.doc, 'strong', undefined, s.label), ctx.doc.createTextNode(s.body ? ` — ${s.body}` : ''))
      legend.append(li)
    }
    if (c.spots.length) box.append(legend)
    return box
  }
  show(c.shown ?? -1)
  box.dataset.interactive = ''
  box.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && shown >= 0) {
      show(-1)
      e.stopPropagation()
    }
  })
  let applied = c.shown ?? -1
  box.pitchUpdate = (s) => {
    const i = (s as ResolvedComponent & HotspotComponent).shown ?? -1
    if (i === applied) return
    applied = i
    show(i)
  }
  box.pitchPose = (from, to, t) => {
    const a = (from as ResolvedComponent & HotspotComponent).shown ?? -1
    const b = (to as ResolvedComponent & HotspotComponent).shown ?? -1
    applied = NaN
    if (a === b) show(b)
    else if (b >= 0) show(b, t)
    else show(t >= 1 ? -1 : a, 1 - t)
  }
  return box
}
