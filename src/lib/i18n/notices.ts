import { messages } from './catalogs'
import { preferredLocale } from './localePreference'
import type { CollabRole } from '@/types/collab'

/** What the app's own services say, in the reader's language: they are not components and cannot call `useI18n`. */
export const notices = () => messages[preferredLocale()].notices

export const roleWord = (role: CollabRole): string => messages[preferredLocale()].roles[role] ?? role
