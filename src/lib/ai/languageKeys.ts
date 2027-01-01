import { actionsInFamily, type AiActionId } from './actions.js'

/**
 * Which text actions a key of the user's own is looked for, by vendor: what the
 * settings say the key is for, and which of several keys an action takes. The
 * first two are the server's routes (`api/_lib/aiModels.ts`); Qwen runs them all,
 * and only on a key of the user's own (47.11).
 */
export const LANGUAGE_KEY_ACTIONS = {
  openai: ['summarise', 'rewrite', 'translate', 'extract-structured', 'pitch-patch'],
  anthropic: ['explain', 'code-explain'],
  qwen: actionsInFamily('language'),
} as const satisfies Readonly<Record<string, readonly AiActionId[]>>
