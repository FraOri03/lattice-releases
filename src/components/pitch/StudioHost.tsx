import { lazy, Suspense, useState, type ComponentProps } from 'react'
import { planFromTerrain } from '@/lib/pitch/worldMap'
import type { WorldPlan } from '@/lib/pitch/worldPlan'
import type MapStudio from './MapStudio'
import WorldStudio from './WorldStudio'

const LocalStudio = lazy(() => import('./MapStudio'))
export type StudioProps = Omit<ComponentProps<typeof MapStudio>, 'onWorld'> & { fresh?: boolean }

export default function StudioHost(props: StudioProps) {
  const [world, setWorld] = useState(!!props.fresh || props.original.kind === 'globe')
  const [draft, setDraft] = useState<WorldPlan>()
  const [converted, preview] = useState<{plan:WorldPlan;index:number}>()
  return world ? <WorldStudio {...props} previous={draft} onLocal={props.fresh ? p => { setDraft(p); setWorld(false) } : undefined} /> :
    <Suspense fallback={null}>
      <LocalStudio {...props} onWorld={(terrain,index)=>{
        if (!terrain) { setWorld(true); return }
        const plan=planFromTerrain(terrain)
        if (plan) preview({plan,index:index ?? 0})
      }} />
      {converted && <WorldStudio {...props} previous={converted.plan} start={converted.index} back={()=>preview(undefined)} />}
    </Suspense>
}
