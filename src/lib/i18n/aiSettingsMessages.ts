import { useLocale } from './index'

/**
 * The copy of Settings → AI's and Settings → API keys' cards and guide: kept out of `messages.ts`,
 * which is on the first load, because Settings loads on demand.
 */

const en = {
  cardInfoToggle: 'Show or hide information',
  cardFoldToggle: 'Collapse or expand the entry',
  /** What an action does, in a line — shown when the row’s information control is on. */
  actionDescription: {
    'text-to-image': 'Generates an image from a text prompt.',
    'styled-image': 'Generates an image from a prompt in a style (LoRA) you pick from the model registry.',
    'image-to-image': 'Uses the selected image and a prompt to generate a variant.',
    upscale: 'Increases the resolution of the selected image.',
    'background-removal': 'Removes the background from the selected image.',
    inpaint: 'Applies your edit instructions to the selected image.',
    'design-set': 'Processes the prompt with Google Gemini, using the key you have configured.',
    summarise: 'Creates a summary of the selected text.',
    rewrite: 'Rephrases the selected text following your instructions.',
    translate: 'Translates the selected text.',
    explain: 'Explains the content of the selected text.',
    'code-explain': 'Explains how the selected code works.',
    'extract-structured': 'Pulls the relevant details out of the selected content.',
    'pitch-patch': 'Proposes a change to the selected presentation component, for you to review.',
  },
  guideTitle: 'Lattice AI guide',
  guideHint: 'Open an entry to read more.',
  guideActionsBody:
    'Each row says where the action runs, what it is estimated to cost and whether it can start now. Open a row to see why it cannot, which engine runs it and where its result would land.',
  guidePrivacyBody:
    'For each group of actions: what leaves this device, who receives it and on what terms. What is the same for all of them is said once.',
  /**
   * The ceilings a user declares, because no vendor publishes one. The second
   * sentence is the one this feature owes: the five-hour and weekly windows
   * ration a Claude *subscription*, not an API key.
   */
  limitsTitle: 'Your own limits',
  limitsBody:
    'Lattice knows what it spent on the key you added and nothing about that key’s balance at the vendor, so it will not draw a bar against a ceiling nobody published. Put your own number here and the two Claude bars fill against it.',
  limitsNotApi:
    'The five-hour and weekly windows are how a Claude subscription is rationed, not an API key — nothing here reads a meter at Anthropic. Nothing is ever refused because of a number you set: it changes what the bars mean, not what runs.',
  /**
   * The map studio's two keys (#965), in the keys card with the vendors' ones:
   * the owner looks for every key in one place. They follow byok's rules, kept
   * by `lib/pitch/mapKeys`, and say so in the card's own words.
   */
  mapKeys: {
    heading: 'Maps in Pitch',
    google: 'Google Maps — 3D city',
    googleField: 'Google Maps browser key',
    googleNotes:
      'The map studio streams Google’s photorealistic 3D city with it. It goes straight from this browser to Google, and an exported deck never carries it. Restrict it to your site and the Maps JavaScript API: Google bills the project the key belongs to.',
    maptiler: 'MapTiler — satellite',
    maptilerField: 'MapTiler public key',
    maptilerNotes:
      'Optional: sharper satellite imagery in the map studio. A public key, sent to MapTiler with each tile request; an exported deck never carries it.',
    placeholder: 'Paste the key',
    badShape: 'This is not a key of this kind, so none is stored',
  },
}

const it: typeof en = {
  cardInfoToggle: 'Mostra o nascondi informazioni',
  cardFoldToggle: 'Compatta o espandi la voce',
  actionDescription: {
    'text-to-image': 'Genera un’immagine a partire da un prompt di testo.',
    'styled-image': 'Genera un’immagine da un prompt, nello stile (LoRA) che scegli dal registro dei modelli.',
    'image-to-image': 'Usa l’immagine selezionata e un prompt per generare una variante.',
    upscale: 'Aumenta la risoluzione dell’immagine selezionata.',
    'background-removal': 'Toglie lo sfondo dall’immagine selezionata.',
    inpaint: 'Applica le istruzioni di modifica all’immagine selezionata.',
    'design-set': 'Elabora il prompt con Google Gemini usando la chiave configurata.',
    summarise: 'Crea un riepilogo del testo selezionato.',
    rewrite: 'Riformula il testo selezionato seguendo le istruzioni.',
    translate: 'Traduce il testo selezionato.',
    explain: 'Spiega il contenuto del testo selezionato.',
    'code-explain': 'Spiega il funzionamento del codice selezionato.',
    'extract-structured': 'Ricava i dettagli rilevanti dal contenuto selezionato.',
    'pitch-patch': 'Propone una modifica al componente selezionato della presentazione, da rivedere.',
  },
  guideTitle: 'Guida Lattice AI',
  guideHint: 'Apri una voce per approfondire.',
  guideActionsBody:
    'Ogni riga dice dove gira l’azione, quanto costa a stima e se può partire adesso. Apri una riga per vedere perché non parte, quale motore la esegue e dove finirebbe il risultato.',
  guidePrivacyBody:
    'Per ogni gruppo di azioni: cosa esce da questo dispositivo, chi lo riceve e a quali condizioni. Ciò che è uguale per tutte è detto una volta sola.',
  limitsTitle: 'I tuoi limiti',
  limitsBody:
    'Lattice sa quanto ha speso con la chiave che hai aggiunto e non sa niente del saldo di quella chiave presso il fornitore, quindi non disegna una barra contro un tetto che nessuno pubblica. Metti qui il tuo numero e le due barre di Claude si riempiono su quello.',
  limitsNotApi:
    'Le finestre di 5 ore e settimanali sono il modo in cui viene razionato un abbonamento Claude, non una chiave API: qui non si legge nessun contatore di Anthropic. Un numero che imposti non rifiuta mai niente — cambia cosa significano le barre, non cosa viene eseguito.',
  mapKeys: {
    heading: 'Mappe in Pitch',
    google: 'Google Maps — città 3D',
    googleField: 'Chiave browser di Google Maps',
    googleNotes:
      'Lo studio mappe la usa per la città 3D fotorealistica di Google. Va direttamente da questo browser a Google, e un deck esportato non la contiene mai. Limitala al tuo sito e alla Maps JavaScript API: Google addebita i costi al progetto a cui appartiene la chiave.',
    maptiler: 'MapTiler — satellite',
    maptilerField: 'Chiave pubblica MapTiler',
    maptilerNotes:
      'Facoltativa: immagini satellitari più nitide nello studio mappe. È una chiave pubblica, inviata a MapTiler con ogni richiesta di tile; un deck esportato non la contiene mai.',
    placeholder: 'Incolla la chiave',
    badShape: 'Non è una chiave di questo tipo, quindi non è salvata',
  },
}

export function useAiSettingsCopy(): typeof en {
  return { en, it }[useLocale()]
}

export const aiSettingsCopyForTests = en
