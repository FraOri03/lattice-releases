/** Folio's words about how paragraphs go through columns and frames (29.5). */
export const flowEn = {
  title: 'Columns and breaks',
  across: 'Set in',
  acrosses: { 0: 'The frame’s columns', 1: 'Across all the columns' } as Record<number, string>,
  acrossOf: (n: number) => `${n} columns of its own`,
  acrossHint: 'Text above is made even over its columns, and the text after it goes on under it.',
  startsIn: 'Begins in',
  starts: { anywhere: 'Where it comes', column: 'A new column', frame: 'A new frame', page: 'A new page' },
  orphans: 'Lines kept at the foot',
  widows: 'Lines kept at the head',
  keepWithNext: 'Keep with the next paragraph',
  keepTogether: 'Keep its lines together',
}
export const flowIt: typeof flowEn = {
  title: 'Colonne e interruzioni',
  across: 'Composto su',
  acrosses: { 0: 'Le colonne della cornice', 1: 'Tutta la larghezza' },
  acrossOf: (n) => `${n} colonne sue`,
  acrossHint: 'Il testo sopra si pareggia sulle sue colonne, e quello dopo continua sotto.',
  startsIn: 'Comincia in',
  starts: { anywhere: 'Dove capita', column: 'Una nuova colonna', frame: 'Una nuova cornice', page: 'Una nuova pagina' },
  orphans: 'Righe tenute al piede',
  widows: 'Righe tenute in testa',
  keepWithNext: 'Tieni unito al paragrafo seguente',
  keepTogether: 'Tieni unite le sue righe',
}
