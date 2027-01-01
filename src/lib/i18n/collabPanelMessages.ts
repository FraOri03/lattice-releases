/** What the shell says about collaboration: notifications, the read-only banner and the connection (40.18). */

const en = {
  notificationCenter: 'Notification center',
  notifications: 'Notifications',
  markAllRead: 'Mark all read',
  clearAll: 'Clear all',
  clearAllNotifications: 'Clear all notifications',
  nothingYetMentionsReplies: 'Nothing yet. Mentions, replies, assignments, invites and sync problems land here.',
  comment: 'Comment',
  exitPreview: 'Exit preview',
  previewing: (role: string) => `Previewing as ${role} — the project is read-only in this view.`,
  readOnlyFor: (role: string, comments: boolean) => `You are a ${role.toLowerCase()} in this project — content is read-only${comments ? ', comments are welcome' : ''}.`,
  unread: (n: number) => `Notifications — ${n} unread`,
}

const it: typeof en = {
  notificationCenter: 'Centro notifiche',
  notifications: 'Notifiche',
  markAllRead: 'Segna tutto come letto',
  clearAll: 'Cancella tutto',
  clearAllNotifications: 'Cancella tutte le notifiche',
  nothingYetMentionsReplies: 'Ancora niente. Menzioni, risposte, assegnazioni, inviti e problemi di sincronizzazione arrivano qui.',
  comment: 'Commenta',
  exitPreview: 'Esci dall’anteprima',
  previewing: (role: string) => `Anteprima come ${role}: in questa vista il progetto è in sola lettura.`,
  readOnlyFor: (role: string, comments: boolean) => `In questo progetto sei ${role.toLowerCase()}: il contenuto è in sola lettura${comments ? ', i commenti sono benvenuti' : ''}.`,
  unread: (n: number) => `Notifiche: ${n} da leggere`,
}

export const collabPanelCopy = { en, it }
