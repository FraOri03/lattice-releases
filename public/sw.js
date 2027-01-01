/*
 * Lattice opens with the network off (40.11).
 *
 * The network always comes first: this worker only answers when it does not.
 * So it can never serve a build older than the one online, and a chunk that is
 * missing is still the 404 `chunkRecovery` knows about — the cache that went
 * wrong on 2026-11-20 was one that answered INSTEAD of the network.
 *
 * Kept: the page, and whatever it has fetched from this origin. A surface never
 * opened on this device is not there offline. A new build empties the cache of
 * the previous one's chunks the first time its page is loaded.
 *
 * To withdraw it: replace this file with one that deletes the cache and calls
 * `self.registration.unregister()`. A browser asks for it on every visit.
 */
const CACHE = 'lattice-shell'
const PAGE = '/index.html'

const isAsset = (url) => url.pathname.startsWith('/assets/')

/**
 * The app is the page at the root. `/en/` and `/it/` are the landing page in one
 * language: kept in its place, each would look like a new build and empty the cache.
 */
const isApp = (url) => url.pathname === '/' || url.pathname === PAGE

/** Only ever what was asked for: an answer of HTML to anything but a page is not it. */
function keepable(response) {
  return (
    response.ok &&
    response.status === 200 &&
    response.type === 'basic' &&
    !response.redirected &&
    !(response.headers.get('content-type') || '').includes('text/html')
  )
}

async function keep(request, response) {
  if (!keepable(response)) return
  try {
    const cache = await caches.open(CACHE)
    await cache.put(request, response)
  } catch {
    // no room: there is less to open with the network off, and nothing else
  }
}

async function keepPage(response) {
  try {
    const html = await response.clone().text()
    // a proxy's or a captive portal's page is not Lattice
    if (!html.includes('<div id="root">')) return
    const cache = await caches.open(CACHE)
    const before = await cache.match(PAGE)
    if (before && (await before.text()) === html) return
    if (before) {
      for (const request of await cache.keys()) {
        if (isAsset(new URL(request.url))) await cache.delete(request)
      }
    }
    await cache.put(PAGE, response)
  } catch {
    // as above
  }
}

async function page(request) {
  try {
    const response = await fetch(request)
    const html = (response.headers.get('content-type') || '').includes('text/html')
    // awaited: the previous build's chunks go before this one's are asked for
    if (response.ok && response.type === 'basic' && !response.redirected && html && isApp(new URL(request.url))) await keepPage(response.clone())
    return response
  } catch (offline) {
    const kept = await caches.match(PAGE)
    if (kept) return kept
    throw offline
  }
}

async function file(event) {
  const { request } = event
  try {
    const response = await fetch(request)
    event.waitUntil(keep(request, response.clone()))
    return response
  } catch (offline) {
    const kept = await caches.match(request)
    if (kept) return kept
    throw offline
  }
}

self.addEventListener('install', (event) => {
  self.skipWaiting()
  event.waitUntil(fetch(PAGE, { cache: 'no-cache' }).then((r) => (r.ok && !r.redirected ? keepPage(r) : undefined)).catch(() => {}))
})

self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()))

self.addEventListener('fetch', (event) => {
  const { request } = event
  if (request.method !== 'GET' || request.headers.has('range')) return
  const url = new URL(request.url)
  if (url.origin !== self.location.origin || url.pathname.startsWith('/api/') || url.pathname === '/sw.js') return
  event.respondWith(request.mode === 'navigate' ? page(request) : file(event))
})

/*
 * The key of an encrypted vault, from a page that goes to the one that comes back
 * (`src/lib/storage/seal/handover.ts`). In memory only, once, and for ten seconds:
 * a browser that stops this worker takes it away sooner, and the password is asked.
 */
const HOLD_MS = 10_000
const ASK_MS = 2_000
let held = null
let asking = null

function handOver(message, port) {
  if (message.vault === 'drop') held = asking = null
  // the page that was asking has it from elsewhere: the next one is for who comes after
  if (message.vault === 'found') asking = null
  if (message.vault === 'take') {
    if (held && held.id === message.id) port.postMessage(held)
    // the page that goes may be heard after the one that comes
    else asking = { id: message.id, port, until: Date.now() + ASK_MS }
    held = null
  }
  if (message.vault === 'hold') {
    if (asking && asking.id === message.key.id && Date.now() < asking.until) {
      asking.port.postMessage(message.key)
      asking = null
      return
    }
    const key = (held = message.key)
    return new Promise((done) => setTimeout(done, HOLD_MS)).then(() => {
      if (held === key) held = null
    })
  }
}

/* What a page had already fetched before this worker was there to see it. */
self.addEventListener('message', (event) => {
  if (event.data && event.data.vault) return event.waitUntil(Promise.resolve(handOver(event.data, event.ports[0])))
  if (!Array.isArray(event.data)) return
  event.waitUntil(
    Promise.all(
      event.data.map(async (href) => {
        const url = new URL(href, self.location.origin)
        if (url.origin !== self.location.origin || url.pathname.startsWith('/api/')) return
        if (await caches.match(url.href)) return
        try {
          await keep(url.href, await fetch(url.href))
        } catch {
          // offline already
        }
      }),
    ),
  )
})
