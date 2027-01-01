/**
 * Central place for build-time configuration. Everything comes from Vite
 * env variables (VITE_* only — anything else never reaches the client
 * bundle). No secrets belong here: the only server-side secret in the
 * project (GITHUB_CLIENT_SECRET) is read exclusively by the Vercel
 * serverless function in /api.
 */

export const env = {
  /** Google OAuth Web client id — enables real Google sign-in + Drive sync */
  googleClientId: (import.meta.env.VITE_GOOGLE_CLIENT_ID as string | undefined) ?? '',
  /** Optional Google API key (Drive discovery; not required for REST calls) */
  googleApiKey: (import.meta.env.VITE_GOOGLE_API_KEY as string | undefined) ?? '',
  /** Name of the root app folder created in the user's Drive */
  driveAppFolder:
    (import.meta.env.VITE_GOOGLE_DRIVE_APP_FOLDER as string | undefined) || 'Lattice',
  /** GitHub OAuth app client id — enables browser OAuth via /api/github/oauth */
  githubClientId: (import.meta.env.VITE_GITHUB_CLIENT_ID as string | undefined) ?? '',
  /**
   * The GitHub App's name in its URL (40.20). Set, the client id above is the
   * App's, and a connection reaches only the repositories it is installed on.
   */
  githubAppSlug: (import.meta.env.VITE_GITHUB_APP_SLUG as string | undefined) ?? '',
  appEnv: (import.meta.env.VITE_APP_ENV as string | undefined) || 'development',
  /**
   * `<stage>.<task>` — `0.28.16.1` — derived by `vite.config.ts` from
   * `lib/version/release.json`, the one place the version lives (see
   * lib/version/release.ts). `npm run version:set` moves it.
   *
   * An explicitly set `VITE_APP_VERSION` wins, for a version forced from the
   * deploy environment. Imports nothing, on purpose: this module is on the
   * first load, and the release logic only has to run at build time.
   */
  appVersion:
    (import.meta.env.VITE_APP_VERSION as string | undefined) ||
    (typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : ''),
  /** Short commit sha of the build, or 'local' outside CI. */
  appCommit: typeof __APP_COMMIT__ === 'string' ? __APP_COMMIT__ : 'local',
  /**
   * Minutes since the build epoch at the moment this bundle was compiled.
   *
   * What makes {@link env.buildId} unique when the commit is not: a
   * redeploy of the same source is a different build, and Vercel does that
   * on every "Redeploy" and every environment-variable change (22.10).
   */
  appBuild: typeof __APP_BUILD__ === 'number' ? __APP_BUILD__ : 0,
  /**
   * Release stage shown next to the version (alpha → beta → stable), from the
   * same `release.json` as the version, so the word and the leading digit
   * cannot disagree (alpha is `0.`, beta and stable `1.`). Display only:
   * nothing in the app branches on it, it just tells the user how much to
   * trust what they are looking at. `VITE_APP_STAGE` still overrides it.
   */
  appStage:
    (import.meta.env.VITE_APP_STAGE as string | undefined) ||
    (typeof __APP_STAGE__ === 'string' ? __APP_STAGE__ : '') ||
    'alpha',
  /**
   * Realtime collaboration backend (Phase 8). 'liveblocks' enables the
   * production RealtimeCollaborationProvider; anything else leaves only
   * the local (tabs) and Drive-polling providers. The client never holds
   * a backend secret — it authenticates through the serverless endpoint
   * below, which validates the user's Google token and the project ACL.
   */
  realtimeBackend:
    (import.meta.env.VITE_REALTIME_BACKEND as string | undefined) ?? '',
  realtimeAuthUrl:
    (import.meta.env.VITE_REALTIME_AUTH_URL as string | undefined) ||
    '/api/realtime/auth',
  realtimeRoomsUrl:
    (import.meta.env.VITE_REALTIME_ROOMS_URL as string | undefined) ||
    '/api/realtime/rooms',
  /**
   * Remote conversion worker (Phase 8) for legacy/complex formats
   * (DOC, PPT, high-fidelity office). Empty = disabled, and the UI says
   * so honestly. The worker runs OUTSIDE this app (e.g. headless
   * LibreOffice behind an authenticated HTTP endpoint) — a native
   * converter is never bundled into the frontend.
   */
  conversionApiUrl:
    (import.meta.env.VITE_CONVERSION_API_URL as string | undefined) ?? '',
  /**
   * LiveKit server URL for project calls (audio / camera / screen share).
   * PUBLIC on purpose: the browser has to know where to connect, and the URL
   * is not a credential — access is granted by the short-lived signed token
   * minted by /api/realtime/media-token. LIVEKIT_API_KEY and
   * LIVEKIT_API_SECRET stay server-only and are never prefixed with VITE_.
   */
  livekitUrl: (import.meta.env.VITE_LIVEKIT_URL as string | undefined) ?? '',
  mediaTokenUrl:
    (import.meta.env.VITE_MEDIA_TOKEN_URL as string | undefined) ||
    '/api/realtime/media-token',
  /**
   * Which AI backend this build offers (Phase 21). 'hosted' selects the
   * RunPod provider, which talks only to `/api/ai/*`; 'local' is 21.6's
   * ComfyUI on the user's own machine; anything else — the default — leaves
   * `DisabledAiProvider` in place and the UI says so honestly.
   *
   * Deliberately NOT the credential. `RUNPOD_API_KEY` and the endpoint ids
   * are server-only variables read by `/api/ai/*` and never prefixed
   * `VITE_`; this flag only says which seam implementation to instantiate,
   * and the browser learns nothing from it that it could misuse.
   *
   * It is also only half the answer: the server can withdraw AI without a
   * redeploy, so the provider asks `/api/ai/capabilities` at runtime and
   * that answer wins over this constant.
   */
  aiBackend: (import.meta.env.VITE_AI_BACKEND as string | undefined) ?? '',
  /** Where the site is, for the Windows program, whose own address is on this PC alone (47.3). */
  siteUrl: (import.meta.env.VITE_SITE_URL as string | undefined) || 'https://lattice-apps.com',
} as const

/** The address to put in a link that is given to somebody else. */
export const siteOrigin = (): string => (__DESKTOP__ ? env.siteUrl : window.location.origin)

/**
 * True when real Google OAuth is configured (otherwise the mock auth provider is used).
 * The Windows program needs no client id of its own: it signs in through the site.
 */
export const hasGoogleAuth = __DESKTOP__ || env.googleClientId.length > 0

/** True when the GitHub OAuth app flow is available (PAT connect always works). */
export const hasGithubOAuth = env.githubClientId.length > 0

/** True when a production realtime backend is configured for this build. */
export const hasRealtimeBackend = env.realtimeBackend === 'liveblocks'

/** True when a remote conversion worker is configured for this build. */
export const hasConversionBackend = env.conversionApiUrl.length > 0

/**
 * True when project calls can even be attempted by this build.
 *
 * Needs BOTH a LiveKit URL and the realtime backend: call access is authorized
 * against the project ACL that lives in the Liveblocks room metadata, so
 * without realtime there is no server-side membership to check. The client can
 * only know about the public half of the configuration — if the server is
 * missing its LiveKit key/secret the endpoint answers 501 and the UI reports
 * that honestly rather than pretending a call is available.
 */
export const hasMediaCalls = env.livekitUrl.length > 0 && hasRealtimeBackend

/**
 * True when this build offers an AI backend of any kind.
 *
 * The predicate the settings panel reads. It says only that a backend was
 * *selected* at build time — whether the server behind it has a key, an
 * endpoint and credit is a runtime question the seam asks
 * (`/api/ai/capabilities`), because a deployment has to be able to withdraw
 * AI without a redeploy.
 *
 * Note what it deliberately does not cover: Photo mode's set designer runs
 * on templates with nothing configured at all, and on a third-party model
 * as soon as the user pastes their own key. Neither is a *deployment*
 * backend, so neither turns this on — the connections panel is about what
 * this build talks to, not about what a user has connected for themselves.
 */
export const hasAiBackend = env.aiBackend.length > 0

/**
 * True when this build was compiled with the hosted AI backend selected.
 *
 * A *build-time* answer, and only the first half of the question: whether
 * the server actually has a RunPod key, credit and an endpoint is something
 * only the server knows, and it must be able to change its mind without a
 * redeploy. The provider asks `/api/ai/capabilities` for that. This
 * constant decides which implementation of the seam is constructed; the
 * runtime probe decides what it will admit to being able to run.
 */
export const hasHostedAiBackend = env.aiBackend === 'hosted'

/**
 * True when this build was asked to run AI against the fake provider (21.9).
 *
 * ## Why it is opt-in rather than the default
 *
 * The issue asks for the fake to be "the default backend in tests and in any
 * developer build without configuration". Half of that is right and half is
 * dangerous. In tests it IS the default — every suite in the phase drives
 * `FakeAiProvider` directly. In a *build*, a backend that invents results is
 * a backend that can ship: a preview deploy with no RunPod key would start
 * producing fake images that look real, and the honest default this phase
 * built (`DisabledAiProvider`, which says so out loud) would be gone.
 *
 * So it is `VITE_AI_BACKEND=fake`, and **it is ignored outside a dev
 * build**. Setting it in production leaves the disabled provider in place,
 * which means the worst a misconfigured deploy can do is tell the truth.
 */
export const hasFakeAiBackend = env.aiBackend === 'fake' && import.meta.env.DEV === true
