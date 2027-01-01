import PcMeters from './PcMeters'
import { usePcMeters } from './performance'

/** The PC's row in the sidebar, or nothing when it was hidden: then the PC is not read either. */
export default function SidebarMeters() {
  return usePcMeters((s) => s.shown) ? <PcMeters /> : null
}
