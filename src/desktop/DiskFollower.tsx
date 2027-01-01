import { useEffect } from 'react'
import { followDisk } from './diskFiles'
import { readFolders } from './folders'

/** Keeps the files of a folder and the disk together while the app is open (47.8). It shows nothing. */
export default function DiskFollower() {
  useEffect(() => {
    // another window may have picked one
    const read = () => void readFolders().catch(console.error)
    read()
    window.addEventListener('focus', read)
    const stop = followDisk()
    return () => {
      window.removeEventListener('focus', read)
      stop()
    }
  }, [])
  return null
}
