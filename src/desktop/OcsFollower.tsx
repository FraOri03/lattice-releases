import { useEffect } from 'react'
import { followFiles } from './ocsFiles'

/** Keeps projects and the files they are saved in together, and opens the ones the program was given, once there is a workspace to open them in (47.4). It shows nothing. */
export default function OcsFollower() {
  useEffect(() => followFiles(), [])
  return null
}
