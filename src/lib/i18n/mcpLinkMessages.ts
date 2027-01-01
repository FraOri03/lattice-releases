/** The AI panel's link to what is open or selected (44.7). */

const en = {
  title: 'MCP link',
  copy: 'Copy MCP link',
  copied: 'Copied',
  failed: 'The browser did not allow copying: select the link and copy it.',
  link: 'The link',
  view: 'This view',
  whole: (title: string): string => `Copy the link to all of “${title}”`,
  selected: (n: number): string => (n === 1 ? '1 element selected' : `${n} elements selected`),
  capped: (n: number): string => `The link names the first ${n}.`,
  /** said only where an AI client cannot read what the link points to */
  onlyDecks: 'AI clients can read only presentations so far. For the rest, the link tells them what it is and opens it for people.',
}

const it: typeof en = {
  title: 'Link MCP',
  copy: 'Copia link MCP',
  copied: 'Copiato',
  failed: 'Il browser non ha permesso la copia: seleziona il link e copialo.',
  link: 'Il link',
  view: 'Questa vista',
  whole: (title) => `Copia il link di tutto “${title}”`,
  selected: (n) => (n === 1 ? '1 elemento selezionato' : `${n} elementi selezionati`),
  capped: (n) => `Il link indica i primi ${n}.`,
  onlyDecks: 'Per ora i client AI leggono solo le presentazioni. Per il resto, il link dice loro di che cosa si tratta e lo apre alle persone.',
}

export const mcpLinkCopy = { en, it }
