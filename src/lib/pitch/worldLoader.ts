let pending: Promise<void> | undefined
export function loadEngine() {
  if ('maplibregl' in window) return Promise.resolve()
  return pending ??= import('./mapEngine').then(({engine}) => new Promise<void>((resolve, reject) => {
    const script = document.createElement('script')
    const url = URL.createObjectURL(new Blob([engine],{type:'text/javascript'}))
    script.src = url
    script.onload = () => { URL.revokeObjectURL(url); script.remove(); resolve() }
    script.onerror = () => { URL.revokeObjectURL(url); script.remove(); reject(Error('MapLibre')) }
    document.head.append(script)
  })).catch(e=>{pending=undefined;throw e})
}
