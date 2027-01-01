/**
 * When a thing was made, for the ones whose record does not say (a board).
 *
 * Kept by the tab and not in the file: it only decides whether the name takes
 * the focus the first time the thing is on screen.
 */
const made = new Map<string, number>()

export const markMade = (id: string): void => void made.set(id, Date.now())

export const madeAt = (id: string): number => made.get(id) ?? 0
