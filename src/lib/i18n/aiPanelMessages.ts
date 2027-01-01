/**
 * Words only the AI panel says (44.7). They are here and not with the rest of
 * its words in `messages.ts` because that file is in the first load and the
 * panel is not.
 */

const en = {
  /** what a full bar means, by how the spending could be measured */
  creditsBasis: {
    cost: 'Each bar is that provider’s share of what has been spent.',
    tokens:
      'None of this could be priced, so each bar is that provider’s share of the tokens used.',
    none: 'Nothing has run on any of these yet.',
  },
  creditsWindowNote: 'Claude is measured against the limits you set instead.',
  moreInSettings: 'Keys, engine, licences and privacy',
}

const it: typeof en = {
  creditsBasis: {
    cost: 'Ogni barra è la quota di spesa di quel provider.',
    tokens:
      'Niente di tutto questo ha un prezzo calcolabile, quindi ogni barra è la quota di token usati da quel provider.',
    none: 'Su nessuno di questi è ancora stato eseguito niente.',
  },
  creditsWindowNote: 'Claude invece è misurato sui limiti che hai impostato tu.',
  moreInSettings: 'Chiavi, motore, licenze e privacy',
}

export const aiPanelCopy = { en, it }
