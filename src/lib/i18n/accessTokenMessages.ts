import type { TokenPermission } from '@/types/accessToken'
import { useLocale } from './index'

/**
 * The copy of Settings → Security → Access tokens (41.7), out of `messages.ts`
 * because only that card's chunk reads it. `it` is checked against `typeof en`.
 */

const en = {
  title: 'Access tokens',
  intro:
    'A token lets a script or an AI client act for you, with only the permissions you give it. It can never approve models, delete a file or a presentation, or manage people.',
  none: 'You have no access tokens.',
  failed: 'The access tokens could not be read.',
  retry: 'Try again',
  name: 'Name',
  namePlaceholder: 'GPU machine, Claude on my laptop…',
  permissions: 'What it may do',
  permission: {
    'models:read': 'Read the approved models, and download them',
    'projects:read': 'Read your projects’ files and your AI jobs',
    'files:write': 'Add images and import files into your synced Google Drive projects',
    'jobs:run': 'Start and cancel AI jobs, which cost money',
    'content:read': 'Read the presentations in your projects',
    'content:write': 'Make and change presentations, live; you can undo it',
  } satisfies Record<TokenPermission, string>,
  lifetime: 'Ends after',
  hours: (n: number) => (n < 48 ? `${n} hours` : `${n / 24} days`),
  cap: 'Most it may spend, in dollars',
  parallel: 'Jobs at once',
  create: 'Create token',
  createdTitle: 'Copy it now: it will not be shown again.',
  copy: 'Copy',
  copied: 'Copied',
  done: 'I have saved it',
  revoke: 'Revoke',
  revokeAria: (name: string) => `Revoke ${name}`,
  active: 'Active',
  noneActive: 'No token is active.',
  long: 'Long-lived',
  short: (days: number) => `Short-lived, up to ${days} days`,
  ended: (count: number) => `Expired or revoked (${count})`,
  ends: (date: string) => `ends ${date}`,
  expired: (date: string) => `expired ${date}`,
  revoked: (date: string) => `revoked ${date}`,
  lastUsed: (date: string) => `last used ${date}`,
  neverUsed: 'never used',
  spends: (usd: string, jobs: number) => `up to ${usd}, ${jobs} at once`,
  uses: 'Recent uses',
  outcome: { allowed: 'allowed', refused: 'refused' },
}

const it: typeof en = {
  title: 'Token di accesso',
  intro:
    'Un token permette a uno script o a un client AI di agire per te, con i soli permessi che gli dai. Non può mai approvare modelli, cancellare file o presentazioni, o gestire persone.',
  none: 'Non hai token di accesso.',
  failed: 'Non è stato possibile leggere i token di accesso.',
  retry: 'Riprova',
  name: 'Nome',
  namePlaceholder: 'Macchina GPU, Claude sul mio portatile…',
  permissions: 'Che cosa può fare',
  permission: {
    'models:read': 'Leggere i modelli approvati e scaricarli',
    'projects:read': 'Leggere i file dei tuoi progetti e i tuoi lavori AI',
    'files:write': 'Aggiungere immagini e importare file nei propri progetti sincronizzati con Google Drive',
    'jobs:run': 'Avviare e annullare lavori AI, che costano',
    'content:read': 'Leggere le presentazioni dei tuoi progetti',
    'content:write': 'Creare e modificare presentazioni, dal vivo; puoi annullare',
  },
  lifetime: 'Scade dopo',
  hours: (n) => (n < 48 ? `${n} ore` : `${n / 24} giorni`),
  cap: 'Spesa massima, in dollari',
  parallel: 'Lavori insieme',
  create: 'Crea token',
  createdTitle: 'Copialo adesso: non verrà più mostrato.',
  copy: 'Copia',
  copied: 'Copiato',
  done: 'L’ho salvato',
  revoke: 'Revoca',
  revokeAria: (name) => `Revoca ${name}`,
  active: 'Attivi',
  noneActive: 'Nessun token è attivo.',
  long: 'Lunga durata',
  short: (days) => `Breve durata, fino a ${days} giorni`,
  ended: (count) => `Scaduti o revocati (${count})`,
  ends: (date) => `scade il ${date}`,
  expired: (date) => `scaduto il ${date}`,
  revoked: (date) => `revocato il ${date}`,
  lastUsed: (date) => `usato l’ultima volta il ${date}`,
  neverUsed: 'mai usato',
  spends: (usd, jobs) => `fino a ${usd}, ${jobs} insieme`,
  uses: 'Usi recenti',
  outcome: { allowed: 'permesso', refused: 'rifiutato' },
}

export function useAccessTokenCopy(): typeof en {
  return useLocale() === 'it' ? it : en
}

export const accessTokenCopyForTests = en
