import type { KeyboardEvent } from 'react'

/**
 * A row that is clicked anywhere, reached from the keyboard by its name (40.17).
 *
 * The row cannot be a button: it is dragged (Firefox drags nothing that starts
 * on one) and it holds buttons of its own. So its name is one, for the keyboard
 * and for a screen reader, and pressing it is a click on the row.
 */
export const pressable = {
  role: 'button',
  tabIndex: 0,
  onKeyDown(e: KeyboardEvent<HTMLElement>) {
    if (e.target !== e.currentTarget || (e.key !== 'Enter' && e.key !== ' ')) return
    e.preventDefault()
    e.stopPropagation()
    e.currentTarget.click()
  },
} as const
