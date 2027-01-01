/** What a file holds, counted in words: the sidebar's rows and the board's cards say the same. */

export const unitEn = {
  units: {
    words: (n: number) => `${n} ${n === 1 ? 'word' : 'words'}`,
    cells: (n: number) => `${n} ${n === 1 ? 'cell' : 'cells'}`,
    sheets: (n: number) => `${n} ${n === 1 ? 'sheet' : 'sheets'}`,
    slides: (n: number) => `${n} ${n === 1 ? 'slide' : 'slides'}`,
    lines: (n: number) => `${n} ${n === 1 ? 'line' : 'lines'}`,
    cards: (n: number) => `${n} ${n === 1 ? 'card' : 'cards'}`,
    edited: (date: string) => `edited ${date}`,
    imported: 'imported',
    /** What a new sheet of a spreadsheet is called. */
    sheetTab: (n: number) => `Sheet ${n}`,
    fromDocx: 'from DOCX',
  },
}

export const unitIt: typeof unitEn = {
  units: {
    words: (n) => `${n} ${n === 1 ? 'parola' : 'parole'}`,
    cells: (n) => `${n} ${n === 1 ? 'cella' : 'celle'}`,
    sheets: (n) => `${n} ${n === 1 ? 'foglio' : 'fogli'}`,
    slides: (n) => `${n} slide`,
    lines: (n) => `${n} ${n === 1 ? 'riga' : 'righe'}`,
    cards: (n) => `${n} ${n === 1 ? 'scheda' : 'schede'}`,
    edited: (date) => `modificato il ${date}`,
    imported: 'importato',
    sheetTab: (n) => `Foglio ${n}`,
    fromDocx: 'da DOCX',
  },
}
