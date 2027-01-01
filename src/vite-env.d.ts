/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_GOOGLE_CLIENT_ID?: string
  readonly VITE_GOOGLE_API_KEY?: string
  readonly VITE_GOOGLE_DRIVE_APP_FOLDER?: string
  readonly VITE_GITHUB_CLIENT_ID?: string
  readonly VITE_APP_ENV?: string
  readonly VITE_APP_VERSION?: string
  readonly VITE_APP_STAGE?: string
}

/** One language's words, and nothing of the other's (lib/i18n/localePlugin.ts). */
declare module 'virtual:catalog/en' {
  const catalog: import('@/lib/i18n/messages').Catalog
  export default catalog
}
declare module 'virtual:catalog/it' {
  const catalog: import('@/lib/i18n/messages').Catalog
  export default catalog
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}

/**
 * Stamped by `vite.config.ts` at build time (see lib/version/release and
 * lib/version/buildStamp). They are compile-time constants, not env vars:
 * nothing can set them at runtime, and a build that somehow lacks them falls
 * back in `lib/env.ts`.
 */
/** `0.28.16.1` — `<stage>.<task>` from `lib/version/release.json`. */
declare const __APP_VERSION__: string
/** `alpha` | `beta` | `stable`, from the same file. */
declare const __APP_STAGE__: string
declare const __APP_COMMIT__: string
declare const __APP_BUILD__: number
/** True in a Vercel preview deployment (`VERCEL_ENV=preview`), false everywhere else. */
declare const __APP_PREVIEW__: boolean
/** True in the page the program carries (docs/desktop.md): what it guards is left out of the site. */
declare const __DESKTOP__: boolean
/** True where that program is the Mac's. */
declare const __MAC__: boolean

/** The Pitch player compiled to one self-contained script (43.2, see lib/pitch/runtime/vitePlugin). */
declare module 'virtual:pitch-runtime' {
  const source: string
  export default source
}

/** The 3D maps' runtime (43.10), three.js included: written only into decks with a globe or a terrain. */
declare module 'virtual:pitch-runtime-world' {
  const script: string
  export default script
}
declare module 'virtual:pitch-runtime-3d' {
  const source: string
  export default source
}
