import { readPlan, type Shot } from './worldPlan'

export const milanTitle='Milano · Piazza Gae Aulenti'
export function milanTour(){
  const center={latitude:45.48350,longitude:9.18955}
  const shot=(label:string,zoom:number,pitch:number,bearing:number,duration=4,ease:Shot['ease']='linear'):Shot=>
    ({...center,label,zoom,pitch,bearing,duration,ease,orbit:false})
  return readPlan({
    style:{surface:'satellite',satellite:1,cityMode:'google',cameraPath:true,satelliteLabels:false,focus:0,
      cityZones:[{...center,label:'Piazza Gae Aulenti',altitude:140,radius:1800}]},
    markers:[],automatic:true,seconds:4,
    stops:[
      shot('Milano · Porta Nuova',16.12,49,-68),
      shot('Verso la piazza',16.57,51,-40,5,'in'),
      shot('Piazza Gae Aulenti',17.02,52,4),
      shot('Le torri',17.3,49,48),
      shot('La fontana',17.57,38,92),
      shot('Piazza Gae Aulenti · Milano',17.84,16,128,5,'out'),
    ],
  })
}
