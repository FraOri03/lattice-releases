import { useEffect, useState } from 'react'
import { readComfyEngine } from './comfyEngine'
import DriveFolderCard from './DriveFolderCard'
import UpdateCard from './UpdateCard'

/** Not over somebody's presentation. */
function useFullscreen(): boolean {
  const [full, setFull] = useState(() => !!document.fullscreenElement)
  useEffect(() => {
    const look = () => setFull(!!document.fullscreenElement)
    document.addEventListener('fullscreenchange', look)
    return () => document.removeEventListener('fullscreenchange', look)
  }, [])
  return full
}

/** What the program asks, in a corner. It covers nothing and takes no focus: it can wait. */
export default function ProgramCards() {
  // where ComfyUI is, before anything asks for it
  useEffect(() => void readComfyEngine(), [])
  if (useFullscreen()) return null
  return (
    <div className="fixed right-4 bottom-4 z-[55] flex w-[340px] max-w-[calc(100vw-32px)] flex-col gap-3">
      <DriveFolderCard />
      <UpdateCard />
    </div>
  )
}
