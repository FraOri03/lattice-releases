import { useEffect, useState } from 'react'
import { sha256OfBlob } from '@/lib/assets/contentHash'
import { askProgram, askProgramForBytes } from './program'

/**
 * What Google Drive for desktop already holds on this PC (47.9,
 * `desktop/src/drive.rs`). Drive says what a file is, checksum included; if the
 * folder has those very bytes they come from there, and if not from the network.
 */
export interface DriveFolder {
  /** Where it is; `null` on a PC without it. */
  folder: string | null
  /** The user's answer, `null` until there is one. */
  use: boolean | null
}

/** A file as Drive describes it, and the folders it is in, from below Lattice's own. */
export interface OnDrive {
  names: string[]
  size: number
  sha256: string
  type: string
}

const CHANGED = 'lattice-drive-folder'
/** Google's program may have to fetch the file first, or be stuck: then it is left alone for a while. */
const PATIENCE = 60_000
const LEAVE_ALONE = 5 * 60_000

let stuckUntil = 0
/** Since the page opened: what did not have to be downloaded. */
let read = { files: 0, bytes: 0 }

/** The file from this PC, or `null` when the folder does not have exactly it. */
export async function fromDriveFolder(file: OnDrive, onProgress?: (loaded: number, total: number | null) => void): Promise<Blob | null> {
  if (Date.now() < stuckUntil) return null
  const query = new URLSearchParams([...file.names.map((name) => ['in', name]), ['size', String(file.size)]])
  const pieces: Blob[] = []
  try {
    for (let from = 0; from < file.size; ) {
      const piece = await askProgramForBytes(`drive/file?${query}&from=${from}`, AbortSignal.timeout(PATIENCE))
      if (!piece?.size) return null
      pieces.push(piece)
      from += piece.size
      onProgress?.(from, file.size)
    }
  } catch {
    stuckUntil = Date.now() + LEAVE_ALONE
    return null
  }
  const whole = new Blob(pieces, { type: file.type })
  if (whole.size !== file.size || (await sha256OfBlob(whole)) !== file.sha256) return null
  read = { files: read.files + 1, bytes: read.bytes + file.size }
  window.dispatchEvent(new Event(CHANGED))
  return whole
}

export function useDriveFolder(): { drive: DriveFolder | null; read: typeof read; answer: (use: boolean) => Promise<void> } {
  const [drive, setDrive] = useState<DriveFolder | null>(null)
  const [now, setNow] = useState(read)
  useEffect(() => {
    let over = false
    const look = () => {
      setNow(read)
      askProgram<DriveFolder>('drive').then(
        (said) => !over && setDrive(said),
        () => {},
      )
    }
    look()
    window.addEventListener(CHANGED, look)
    return () => {
      over = true
      window.removeEventListener(CHANGED, look)
    }
  }, [])
  const answer = async (use: boolean) => {
    await askProgram(`drive/${use ? 'yes' : 'no'}`, 'POST').catch(() => {})
    window.dispatchEvent(new Event(CHANGED))
  }
  return { drive, read: now, answer }
}
