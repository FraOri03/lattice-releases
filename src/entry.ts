import '@xyflow/react/dist/style.css'
import '@/styles/index.css'
import { vaultComesFirst } from '@/lib/storage/vaultWork'

/**
 * What the page runs first (48.4).
 *
 * The stores read what they keep as they are imported, so an encrypted vault has
 * to be open before the app is, and turning encryption on or off has to be over
 * (48.5). For any other vault this only imports the app, and the page has already
 * asked for its files (`entryPlugin.ts`).
 */
const app = () => import('./main')

if (vaultComesFirst()) {
  void import('@/lib/storage/seal/unlock')
    .then((m) => m.openThisVault())
    // without the key the app says it cannot open the vault, and touches nothing
    .catch((err: unknown) => console.error('[vault] the page that opens it did not load', err))
    .then(app)
} else void app()
