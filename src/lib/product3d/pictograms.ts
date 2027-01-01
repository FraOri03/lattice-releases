/**
 * The pictograms of the products and of their bindings: the owner's drawings
 * (Figma, "Folio × Forge / Libreria icone prodotto", node 486:192539), one SVG
 * each, as they are there. `no-inline` keeps them files, so that a chooser
 * downloads the ones it shows and the scripts carry none.
 */
const FILES = import.meta.glob('./assets/*.svg', { eager: true, query: '?url&no-inline', import: 'default' }) as Record<string, string>

const URLS = new Map(Object.entries(FILES).map(([path, url]) => [path.split('/').pop()!.replace(/\.svg$/, ''), url]))

/** Those of the chooser; `outline-…` is the same product as the small drawing beside its name. */
export const PICTOGRAM_IDS: readonly string[] = [...URLS.keys()].filter((id) => !id.startsWith('outline-')).sort()

export const pictogram = (id: string): string | undefined => URLS.get(id)
