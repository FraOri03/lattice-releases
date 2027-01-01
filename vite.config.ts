/// <reference types="vitest/config" />
import { defineConfig } from 'vite'
import { configDefaults } from 'vitest/config'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { pitchRuntime } from './src/lib/pitch/runtime/vitePlugin'
import { chunkHas, entryPlugin, isApp } from './src/entryPlugin'
import { localePlugin } from './src/lib/i18n/localePlugin'
import { fileURLToPath } from 'node:url'
import { availableParallelism } from 'node:os'
import { buildNumber, commitRef, isPreviewDeploy } from './src/lib/version/buildStamp'
import { assertRelease, releaseVersion } from './src/lib/version/release'
import releaseFile from './src/lib/version/release.json'

/**
 * The version every surface shows, derived at build time from the one source,
 * `src/lib/version/release.json`: `<stage>.<task>` (see release.ts). A
 * malformed file fails the build here rather than shipping a broken label.
 * `npm run version:set` is what moves it. `VITE_APP_VERSION` / `VITE_APP_STAGE`
 * still win in `lib/env.ts`, for a version forced from the deploy environment.
 *
 * The build number and commit are stamped on every build (22.10): the version
 * repeats across deploys of one task, and the identity may not.
 */
const RELEASE = assertRelease(releaseFile)
const APP_VERSION = releaseVersion(RELEASE)
/** The program and the page inside it carry one number: `scripts/desktop.mjs` picks it. */
const APP_BUILD = Number(process.env.LATTICE_DESKTOP_BUILD) || buildNumber()
const APP_COMMIT = commitRef(process.env)

export default defineConfig({
  // pitchRuntime: the Pitch player as one script, for exported decks and the preview (43.2)
  // localePlugin: one copy of the catalogue per language (45.3)
  // entryPlugin: the app's own files, asked for by the page (48.4)
  plugins: [localePlugin(), react(), tailwindcss(), pitchRuntime(), entryPlugin()],
  define: {
    __APP_VERSION__: JSON.stringify(APP_VERSION),
    __APP_STAGE__: JSON.stringify(RELEASE.stage),
    __APP_COMMIT__: JSON.stringify(APP_COMMIT),
    __APP_BUILD__: JSON.stringify(APP_BUILD),
    __APP_PREVIEW__: JSON.stringify(isPreviewDeploy(process.env)),
    __DESKTOP__: JSON.stringify(!!process.env.LATTICE_DESKTOP_BUILD),
    __MAC__: JSON.stringify(!!process.env.LATTICE_DESKTOP_BUILD && process.platform === 'darwin'),
  },
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  /**
   * @ffmpeg/ffmpeg must NOT be pre-bundled. It reaches its own inner worker
   * with `new Worker(new URL('./worker.js', import.meta.url))`, and once
   * esbuild has rewritten that module into `node_modules/.vite/deps/`, the
   * URL resolves next to the *bundle* — `/node_modules/.vite/deps/worker.js`,
   * which 404s. Nothing throws: the worker simply never answers, so in dev
   * every video upload hangs on "Converting…" indefinitely. Excluding it
   * keeps the dist layout (and that relative URL) intact.
   *
   * harfbuzzjs (26.8) likewise: it finds `harfbuzz.wasm` beside itself with
   * `new URL(…, import.meta.url)`, and it initialises with a top-level await,
   * which esbuild's pre-bundling refuses at this target.
   */
  optimizeDeps: {
    exclude: ['@ffmpeg/ffmpeg', '@ffmpeg/util', 'harfbuzzjs'],
  },
  /**
   * Top-level await is allowed through (26.8): HarfBuzz's module awaits its
   * WASM as it loads. It is only in the lazily loaded text engine, which runs
   * where WebGL2 and the rest of the creative suite already do — every
   * browser that has those has top-level await.
   */
  esbuild: {
    supported: { 'top-level-await': true },
  },
  build: {
    // every browser since 2023 knows `modulepreload`; one that does not fetches the same files a little later
    modulePreload: { polyfill: false },
    rollupOptions: {
      output: {
        /**
         * Keep three.js out of the main entry chunk (Phase 9 / PERF-1).
         * Only the 3D card and the asset 3D viewer use it, and both now
         * import it dynamically, so Rollup already splits it — this names
         * that shared chunk so the boundary is explicit and can't silently
         * fold back into `index` via a barrel import.
         */
        /**
         * React Flow, for the board, the ComfyUI graph and the 3D Studio's
         * materials (45.3): Rollup shares it between them by itself and calls it
         * `index`, a second one to the budget check. Named here and not in
         * `manualChunks`, which moved React in with it, and so back into the
         * first load.
         */
        // `entry.ts` is what the page names; the app it imports keeps the name the budget knows
        entryFileNames: 'assets/entry-[hash].js',
        chunkFileNames: (chunk) => {
          if (isApp(chunk)) return 'assets/index-[hash].js'
          // Rollup names it after one of its modules, and not always the same
          if (chunkHas(chunk, '/components/code/monacoSetup.ts')) return 'assets/monacoSetup-[hash].js'
          const ids = chunk.moduleIds.map((id) => id.replaceAll('\\', '/'))
          // what reads and writes films (30.14), fetched when there is one; its own sources are in a `src` too
          if (ids.length && ids.every((id) => id.includes('node_modules/mediabunny/'))) return 'assets/mediabunny-[hash].js'
          // its encoders of sound (30.15) are fetched by the few films that need one, and are weighed by themselves
          const encoder = /node_modules\/@mediabunny\/(aac|flac)-encoder\//.exec(ids[0] ?? '')
          if (encoder) return `assets/${encoder[1]}Encoder-[hash].js`
          return ids.some((id) => id.includes('node_modules/@xyflow/react/')) && !ids.some((id) => id.includes('/src/'))
            ? 'assets/reactFlow-[hash].js'
            : 'assets/[name]-[hash].js'
        },
        manualChunks(id) {
          const path = id.replaceAll('\\', '/')
          // 45.3: which language to fetch is decided by a script of its own, beside
          // the app; Vite's preload helper is what that script fetches with
          if (path.endsWith('/lib/i18n/catalogs.ts') || path.endsWith('/lib/i18n/localePreference.ts') || id === '\0vite/preload-helper.js') {
            return 'lang'
          }
          if (path.endsWith('/three/examples/jsm/controls/TransformControls.js')) {
            return 'forge-3d-controls'
          }
          if (path.endsWith('/three/examples/jsm/loaders/GLTFLoader.js')) {
            return 'gltf-loader'
          }
          // the 3D Studio's occasional needs, each fetched the first time it is wanted:
          // an area light's lookup tables (110 kB gzip of numbers, only for a scene
          // that has an area light), the studio light of Material preview, and the
          // exporters (only when a scene is exported). One word each: the budget
          // check reads a chunk's name up to its first hyphen
          if (path.includes('/three/examples/jsm/lights/RectAreaLight')) {
            return 'studio3dAreaLight'
          }
          if (path.includes('/three/examples/jsm/environments/RoomEnvironment')) {
            return 'studio3dEnvironment'
          }
          if (path.includes('/three/examples/jsm/exporters/')) {
            return 'studio3dExporters'
          }
          // 28.16.10: three's WebGPU renderer and its node system (TSL), which only the
          // 3D Studio's viewport draws with. Its own chunk, beside the shared core in
          // `three`, so the board's 3D card and the asset viewer keep the classic
          // renderer at their old size and never fetch this one
          if (path.includes('/three/build/three.webgpu') || path.includes('/three/build/three.tsl')) {
            return 'threeWebgpu'
          }
          if (path.includes('node_modules/three/')) {
            return 'three'
          }
          // harfbuzzjs is NOT named here, though it was (26.8): a manual
          // chunk takes Vite's preload helper with it, the entry needs that
          // helper, and so the entry loaded HarfBuzz and its WASM on every
          // visit. It is named by the module that imports it instead
          // (lib/creative/services/harfbuzzModule.ts).
        },
      },
    },
  },
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: ['./src/test/setup.ts'],
    css: false,
    // keep unit tests deterministic: no real timers / cloud / network
    restoreMocks: true,
    // the AI endpoints' tests are about something else than who is on the list (40.2)
    env: { AI_ALLOWED_EMAILS: '*' },
    /**
     * At most sixteen workers, or one fewer than the machine has threads where
     * that is less. On the 32-thread development laptop the default of 31
     * saturated it and every test ran about three times slower than alone: past
     * 7,600 tests that meant a different few timing out on nearly every run. At
     * sixteen the same suite came back clean twice, in 160 s against 118 s
     * (28.15). A runner with few cores is unaffected.
     */
    maxWorkers: Math.max(1, Math.min(16, availableParallelism() - 1)),
    /**
     * `.claude/worktrees/*` holds full checkouts of this repo from parallel
     * agent sessions, each with its own node_modules. Discovering their tests
     * runs a second copy of React against ours and fails with unrelated hook
     * errors, so `npm test` is only trustworthy with them excluded.
     */
    exclude: [...configDefaults.exclude, '**/.claude/**', 'e2e/**'],
  },
})
