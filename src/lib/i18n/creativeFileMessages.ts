import { useLocale } from './index'

/** The sidebar's creative files, and their trash. Read with the section, after the first load. */
const en = {
  title: 'Creative files',
  open: 'Click to open',
  deleteBody:
    'It goes to the trash and can be restored for 30 days. Where it is placed, on a board or in another file, ' +
    'it stays visible until it is deleted for good.',
  inTrash: (name: string) => `“${name}” is in the trash. Restore it from Home to open it.`,
}

const it: typeof en = {
  title: 'File creativi',
  open: 'Clic per aprire',
  deleteBody:
    'Va nel cestino e può essere ripristinato per 30 giorni. Dove è inserito, su una board o in un altro file, ' +
    'resta visibile finché non viene eliminato per sempre.',
  inTrash: (name) => `“${name}” è nel cestino. Ripristinalo da Home per aprirlo.`,
}

export const creativeFileCopy = { en, it }

export const useCreativeFileCopy = () => creativeFileCopy[useLocale()]
