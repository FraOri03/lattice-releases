/** The bar over a document and its page menu. Apart from `documentMessages`, which travels with the text editor itself. */

import type { PageMargin } from '@/types/model'

const en = {
  pageLayout: 'Page layout',
  layout: 'Layout',
  continuous: 'Continuous',
  pages: 'Pages',
  pageSize: 'Page size',
  margins: 'Margins',
  /** The page menu's own button, e.g. "A4 · Normal margins". */
  pagedLayout: (size: string, margin: PageMargin) => `${size} · ${{ narrow: 'Narrow', normal: 'Normal', wide: 'Wide' }[margin]} margins`,
  margin: { narrow: 'Narrow', normal: 'Normal', wide: 'Wide' } as Record<PageMargin, string>,
  dashedLines: (size: string) => `Dashed lines mark where pages break. Exact pagination happens on export (PDF/print) at ${size}.`,
  isEditing: (name: string) => `${name} is editing…`,
  oneContinuousSurfaceBest: 'One continuous surface, best for reading on screen. Switch to Pages for a print-accurate layout.',

  documentTitle: 'Document title',
  commentsOnThisDocument: 'Comments on this document',
  versionHistory: 'Version history',
  closeDocument: 'Close document',
  comments: (n: number) => `Comments${n ? ` (${n} open)` : ''}`,
}

const it: typeof en = {
  pageLayout: 'Layout di pagina',
  layout: 'Layout',
  continuous: 'Continuo',
  pages: 'Pagine',
  pageSize: 'Formato pagina',
  margins: 'Margini',
  pagedLayout: (size, margin) => `${size} · Margini ${{ narrow: 'stretti', normal: 'normali', wide: 'larghi' }[margin]}`,
  margin: { narrow: 'Stretti', normal: 'Normali', wide: 'Larghi' },
  dashedLines: (size) => `Le linee tratteggiate segnano dove finisce una pagina. L’impaginazione esatta si fa all’esportazione (PDF o stampa), in formato ${size}.`,
  isEditing: (name) => `${name} sta scrivendo…`,
  oneContinuousSurfaceBest: 'Una superficie continua, comoda da leggere a schermo. Passa a Pagine per un layout fedele alla stampa.',

  documentTitle: 'Titolo del documento',
  commentsOnThisDocument: 'Commenti su questo documento',
  versionHistory: 'Cronologia versioni',
  closeDocument: 'Chiudi documento',
  comments: (n: number) => `Commenti${n ? ` (${n} aperti)` : ''}`,
}

export const documentBarCopy = { en, it }
