import type { PictureOrigin } from '../../../interop/pictureOrigin'

/** What is said of frames handed to the other environments, and of numbered pictures (30.12, 30.13). */
export const exchangeEn = {
  exchange: {
    frameTitle: (film: string, at: string) => `${film} ${at}`,
    note: (o: PictureOrigin) =>
      [
        `A frame of “${o.title}”${o.part ? `, ${o.part}` : ''}${o.moment ? `, at ${o.moment}` : ''}: ${o.width} × ${o.height}, sRGB.`,
        ...(o.shows.length ? [`It shows: ${o.shows.join(', ')}.`] : []),
        o.look.length ? `In its pixels: ${o.look.join(', ')}.` : 'Without effects or grade.',
      ].join('\n'),
    pictures: (n: number, name: string) => `${name} (${n} pictures)`,
  },
}

export const exchangeIt: typeof exchangeEn = {
  exchange: {
    frameTitle: (film, at) => `${film} ${at}`,
    note: (o) =>
      [
        `Un fotogramma di «${o.title}»${o.part ? `, ${o.part}` : ''}${o.moment ? `, a ${o.moment}` : ''}: ${o.width} × ${o.height}, sRGB.`,
        ...(o.shows.length ? [`Mostra: ${o.shows.join(', ')}.`] : []),
        o.look.length ? `Nei suoi pixel: ${o.look.join(', ')}.` : 'Senza effetti né grading.',
      ].join('\n'),
    pictures: (n, name) => `${name} (${n} immagini)`,
  },
}
