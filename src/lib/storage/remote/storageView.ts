import { create } from 'zustand'

/**
 * Which Remote storage page is showing, and what it is showing (39.2).
 *
 * A fact about one visit, like the admin surface's pane (`AdminPanes`): kept
 * in memory and not in the URL or the persisted store, so coming back starts
 * from the files. It is shared by the workspace and its sidebar, which are
 * two components in two places of the shell, and it is how one page hands
 * another what to show — "Show file" in Transfers selects the file in Remote
 * files, "Open connections" in an empty state opens Connections.
 */

export type StoragePage = 'files' | 'library' | 'models' | 'transfers' | 'usage' | 'connections' | 'operator'

interface StorageViewState {
  readonly page: StoragePage
  /** The file row the details panel shows (an asset id, or `job:<id>`). */
  readonly selectedFile: string | null
  /** The upload confirmation is open; for which asset, when one was picked. */
  readonly upload: { readonly assetId: string | null } | null
  /** The model revision whose detail is open, as `registryId@revision`. */
  readonly model: string | null
  /** The operator page's cleanup plan is open. */
  readonly cleanup: boolean
  go: (page: StoragePage) => void
  selectFile: (id: string | null) => void
  openUpload: (assetId: string | null) => void
  closeUpload: () => void
  openModel: (ref: string | null) => void
  openCleanup: (open: boolean) => void
}

export const useStorageView = create<StorageViewState>()((set) => ({
  page: 'files',
  selectedFile: null,
  upload: null,
  model: null,
  cleanup: false,
  go: (page) => set({ page, upload: null, model: null, cleanup: false }),
  selectFile: (selectedFile) => set({ selectedFile }),
  openUpload: (assetId) => set({ page: 'files', upload: { assetId } }),
  closeUpload: () => set({ upload: null }),
  openModel: (model) => set({ page: 'models', model }),
  openCleanup: (cleanup) => set({ page: 'operator', cleanup }),
}))

/** Back to the files, nothing open — for the tests. */
export function resetStorageView(): void {
  useStorageView.setState({ page: 'files', selectedFile: null, upload: null, model: null, cleanup: false })
}
