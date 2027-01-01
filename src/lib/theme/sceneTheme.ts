import type { Theme } from '@/types/model'

/**
 * The colours a three.js scene has to re-read when the theme changes (33.17).
 *
 * Both scenes render with `alpha: true`, so the page's themed background shows
 * through underneath them — which makes every colour in the scene a colour
 * drawn *on* that background. The old values (`0x555555` / `0x3a3a3a`) were
 * dark-theme greys baked in at construction: against `--panel: #ffffff` they
 * were dark grey on white, the opposite of what a grid is for, and against
 * `--bg: #1b1b1f` the brighter of the two still only reached 2.30:1.
 *
 * Kept here, free of three.js, so it stays a table of numbers the contrast
 * helper can measure — the scene-side application lives in
 * `@/lib/three/sceneTheme`, which is imported only from the lazy chunk.
 */
export interface SceneTheme {
  /** GridHelper's two colours: the axis lines, and the rest. */
  gridMajor: number
  gridMinor: number
  /** The material given to a model that carries none of its own. */
  fallback: number
  /** Multiplier on each light's authored intensity. */
  light: number
}

/**
 * Measured against the surfaces each theme puts behind the canvas —
 * `--bg` and `--panel` — at 3:1 or better, the 1.4.11 bar for a
 * non-text element that carries meaning. `sceneTheme.test.ts` is the check.
 */
export const SCENE_THEMES: Record<Theme, SceneTheme> = {
  dark: {
    gridMajor: 0x8a8a96,
    gridMinor: 0x767682,
    fallback: 0x9aa2ad,
    light: 1,
  },
  light: {
    gridMajor: 0x5d6470,
    gridMinor: 0x767682,
    fallback: 0x6b7280,
    // A white page reads brighter than a near-black one, so the same
    // intensities blow out the model's own shading.
    light: 0.85,
  },
}

export const sceneTheme = (theme: Theme): SceneTheme => SCENE_THEMES[theme]

/** `0x8a8a96` as `#8a8a96`, so `lib/a11y/contrast` can read it. */
export const hexOf = (colour: number): string => `#${colour.toString(16).padStart(6, '0')}`
