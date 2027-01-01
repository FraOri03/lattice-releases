import { GuideCenter } from './GuideCenter'
import { GuidedPath } from './GuidedPath'

/** The lazy half of `GuideLayer`: whichever of the two surfaces was asked for. */
export default function GuideHost({ view }: { view: 'path' | 'hub' }) {
  return view === 'path' ? <GuidedPath /> : <GuideCenter />
}
