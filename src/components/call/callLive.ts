/**
 * Everything of the call that needs LiveKit, behind one dynamic import.
 *
 * One module, so one chunk with a name of ours: the room and the island
 * arrive together, and LiveKit's packages are not split into chunks named
 * after their own entry files — `@livekit/components-react` starts at an
 * `index.mjs`, and the bundle budget reads every `index-*.js` as the first
 * load.
 *
 * Imported by `CallProvider` on the first join, and by `CallIsland` once
 * there is a room.
 */
export { LiveCall } from './LiveCall'
export { CallIslandLive } from './CallIslandLive'
