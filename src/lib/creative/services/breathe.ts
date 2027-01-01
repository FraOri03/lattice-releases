/**
 * Long work's way of letting the window have its turn: nothing while the turn is
 * young, and otherwise a message to itself. A timer would do as well in a tab
 * that is looked at; in one that is not, browsers let timers go off once a
 * second, and an export left to finish in the background would crawl.
 */

const TURN_MS = 12
let since = 0

export async function breathe(): Promise<void> {
  if (performance.now() - since < TURN_MS) return
  await new Promise<void>((done) => {
    const { port1, port2 } = new MessageChannel()
    port1.onmessage = () => {
      port1.close()
      done()
    }
    port2.postMessage(null)
  })
  since = performance.now()
}
