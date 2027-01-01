/**
 * What an idle lock would break: a call, a film being made, an upload. While there
 * is one, somebody is using Lattice, though nobody touches it (`seal/idle.ts`).
 */
let under = 0

/** Returns how to say that it is over. */
export function stayOpen(): () => void {
  let on = true
  under++
  return () => {
    if (on) under--
    on = false
  }
}

export const staysOpen = (): boolean => under > 0
