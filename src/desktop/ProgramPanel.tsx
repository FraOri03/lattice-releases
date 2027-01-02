import { useState } from 'react'
import { Card, Choice, Toggle } from '@/components/settings/panels'
import { formatSize } from '@/components/storage/format'
import { useLocale } from '@/lib/i18n'
import { env } from '@/lib/env'
import { useDesktopCopy } from './desktopMessages'
import { useDriveFolder } from './driveFolder'
import { usePcMeters } from './performance'
import { useUpdates, type UpdateMode } from './updates'

/** Settings → Program: what only the Windows program has. */
export default function ProgramPanel() {
  return (
    <>
      <UpdatesCard />
      <DriveCard />
      <MetersCard />
      <LicencesCard />
    </>
  )
}

function UpdatesCard() {
  const t = useDesktopCopy()
  const { updates, press } = useUpdates()
  const [looking, setLooking] = useState(false)
  const check = async () => {
    setLooking(true)
    await press('check')
    setLooking(false)
  }
  // put away for later, it is still newer than this one
  const offered = updates?.phase === 'offered' || (updates?.phase === 'quiet' && !!updates.version)
  const said = (() => {
    if (looking) return t.updateLooking
    if (!updates || updates.reached === null) return ''
    if (offered) return t.updateBody(updates.version ?? '')
    switch (updates.phase) {
      case 'downloading':
        return t.updateDownloading
      case 'ready':
        return t.updateReadyBody
      case 'failed':
        return t.updateFailedBody
      default:
        return updates.reached ? t.updateNone : t.updateUnreached
    }
  })()
  return (
    <Card title={t.updatesTitle} body={t.updatesBody}>
      {updates && !updates.possible ? (
        <p>{t.updateImpossible}</p>
      ) : (
        <div className="flex flex-col gap-3">
          <Choice<UpdateMode>
            value={updates?.mode}
            options={[
              { value: 'auto', label: t.modeAuto },
              { value: 'ask', label: t.modeAsk },
              { value: 'never', label: t.modeNever },
            ]}
            onPick={(mode) => void press(mode)}
          />
          <div className="flex flex-wrap items-center gap-3">
            <button type="button" className="btn" disabled={looking || updates?.phase === 'downloading'} onClick={() => void check()}>
              {t.updateCheck}
            </button>
            {(offered || updates?.phase === 'ready') && (
              <button type="button" className="btn dh-primary" onClick={() => void press('install')}>
                {t.updateNow}
              </button>
            )}
            <span role="status">{said}</span>
          </div>
          <p className="text-muted">{t.updateThis(env.appVersion)}</p>
        </div>
      )}
    </Card>
  )
}

function DriveCard() {
  const t = useDesktopCopy()
  const locale = useLocale()
  const { drive, read, answer } = useDriveFolder()
  if (!drive) return null
  return (
    <Card title={t.driveTitle} body={t.driveBody}>
      {drive.folder ? (
        <div className="flex flex-col gap-3">
          <div className="flex items-center gap-3">
            <span className="min-w-0 flex-1 break-words">{drive.folder}</span>
            <Toggle on={!!drive.use} label={t.driveUse} onToggle={() => void answer(!drive.use)} />
          </div>
          {drive.use && <p className="text-muted">{read.files ? t.driveRead(read.files, formatSize(read.bytes, locale)) : t.driveReadNone}</p>}
        </div>
      ) : (
        <p>{t.driveMissing}</p>
      )}
    </Card>
  )
}

function MetersCard() {
  const t = useDesktopCopy()
  const { shown, show } = usePcMeters()
  return (
    <Card title={t.metersTitle} body={t.metersBody}>
      <div className="flex items-center gap-3">
        <span className="min-w-0 flex-1">{t.metersShow}</span>
        <Toggle on={shown} label={t.metersShow} onToggle={() => show(!shown)} />
      </div>
    </Card>
  )
}

function LicencesCard() {
  const t = useDesktopCopy()
  return (
    <Card title={t.licencesTitle} body={t.licencesBody}>
      <a className="btn w-fit" href="/licences.txt" target="_blank" rel="noreferrer">
        {t.licencesOpen}
      </a>
    </Card>
  )
}
