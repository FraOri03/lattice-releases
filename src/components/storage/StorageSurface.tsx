/**
 * Remote storage's lazy entry (39.2): the two halves the shell places — the
 * sidebar, where the project's sidebar sits in every other view, and the
 * workspace, where a section's content goes — from one chunk.
 *
 * The workspace, its copy (`storageMessages`), its glyphs (`IconsStorage`)
 * and the transfer code all load when somebody opens the tab, not with the
 * app: the first load carries only the tab and its two strings.
 */
export { StorageSidebar } from './StorageSidebar'
export { StorageWorkspace } from './StorageWorkspace'
