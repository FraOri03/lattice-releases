import type { Monaco } from '@monaco-editor/react'

export const CODE_LIGHT = 'lattice-light'
export const CODE_DARK = 'lattice-dark'

/**
 * Monaco's two themes with the two colours that miss 4.5:1 on their own
 * background: the dark one's comments (#608b4e, 4.2:1) and the light one's
 * second bracket (#319331, 3.9:1). Defining a theme again replaces it.
 */
export function defineCodeThemes(monaco: Monaco): void {
  monaco.editor.defineTheme(CODE_LIGHT, {
    base: 'vs',
    inherit: true,
    rules: [],
    colors: { 'editorBracketHighlight.foreground2': '#23752a' },
  })
  monaco.editor.defineTheme(CODE_DARK, {
    base: 'vs-dark',
    inherit: true,
    rules: [{ token: 'comment', foreground: '7ca668' }],
    colors: {},
  })
}
