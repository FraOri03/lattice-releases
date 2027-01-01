import { initialShot, readPlan, type WorldPlan } from './worldPlan'

/** Public place coordinates only. The original deck stays in its owner's vault. */
export function cornoTour():WorldPlan {
  const peak = {label:'Corno alle Scale',latitude:44.1195401,longitude:10.8301904}
  const town = {label:'Vidiciatico',latitude:44.1705692,longitude:10.8738828}
  return readPlan({
    style:{
      theme:'midnight', surface:'satellite', satellite:1, relief:1.35, pinHeight:220,
      fontSize:18, roadWidth:.7, routeWidth:3,
      paint:{
        pins:{color:'#ffad43'}, text:{visible:false}, roads:{opacity:.18,minZoom:11},
        rail:{visible:false}, borders:{visible:false}, route:{visible:false},
      },
    },
    markers:[town,peak],
    stops:[
      {...initialShot,label:'Terra'},
      {longitude:10.93,latitude:44.24,zoom:8.5,pitch:24,bearing:12,label:'Appennino'},
      {...peak,zoom:13.55,pitch:56,bearing:34},
      {...peak,zoom:13.55,pitch:56,bearing:34,orbit:true,label:'Orbita'},
    ],
    automatic:true,seconds:4,
  })
}
