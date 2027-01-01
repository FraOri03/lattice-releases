import { useLocale } from './index'

/** The words of the trash for what this person may only look at. */
const en = {
  viewOnly: 'View only',
  note: 'Some of these files belong to a project you can only view. Somebody who can edit it can restore them or delete them for good.',
  purgeOn: (date: string) => `Permanently removed on ${date}.`,
}

const it: typeof en = {
  viewOnly: 'Sola lettura',
  note: 'Alcuni di questi file sono di un progetto che puoi solo vedere. Può ripristinarli o eliminarli per sempre chi può modificarlo.',
  purgeOn: (date) => `Rimosso definitivamente il ${date}.`,
}

export const trashRightsMessages = { en, it }

export const useTrashRightsCopy = () => trashRightsMessages[useLocale()]
