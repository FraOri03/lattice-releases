/**
 * The files open in an editor bound to the project's room, which keeps this
 * device's copy of them itself (45.1). `RealtimeFileSync` leaves those alone.
 */
const open = new Map<string, number>()

export const isBodyOpen = (fileId: string): boolean => open.has(fileId)

export function holdBody(fileId: string): () => void {
  open.set(fileId, (open.get(fileId) ?? 0) + 1)
  let held = true
  return () => {
    if (!held) return
    held = false
    // after the editor's last save, which its own unmount makes
    setTimeout(() => {
      const n = (open.get(fileId) ?? 1) - 1
      if (n > 0) open.set(fileId, n)
      else open.delete(fileId)
    })
  }
}
