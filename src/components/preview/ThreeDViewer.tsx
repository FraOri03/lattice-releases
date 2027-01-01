import { useEffect, useRef, useState } from 'react'
import * as THREE from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { OBJLoader } from 'three/addons/loaders/OBJLoader.js'
import { MTLLoader } from 'three/addons/loaders/MTLLoader.js'
import { STLLoader } from 'three/addons/loaders/STLLoader.js'
import type { AssetDoc } from '@/types/model'
import { getAssetUrl } from '@/lib/assets/AssetRegistry'
import { bundleUrls } from '@/lib/assets/AssetBundle'
import { useStore } from '@/store/useStore'
import { importFiles } from '@/lib/import/ImportService'
import {
  addThemedGrid,
  applySceneTheme,
  asFallbackMaterial,
  removeThemedGrid,
  setThemedGridHeight,
} from '@/lib/three/sceneTheme'
import { sceneTheme } from '@/lib/theme/sceneTheme'
import { previewCopy } from '@/lib/i18n/previewMessages'
import { useLocale } from '@/lib/i18n'

/**
 * Loads and displays a GLB/GLTF/OBJ(+MTL)/STL model with orbit controls.
 *
 * Multi-file assets (Phase 8): when the asset carries a bundle map,
 * every relative reference (buffers, textures, materials) resolves
 * through it via a three.js LoadingManager URL modifier. Anything the
 * model requests that the bundle can't satisfy is COLLECTED and shown —
 * with a "Relink missing files" picker — instead of a silently empty
 * viewport.
 */
export function ThreeDViewer({
  url,
  ext,
  asset,
  active = true,
}: {
  url?: string
  ext: string
  asset?: AssetDoc
  /** false = off-screen / page hidden: render on-demand only, no idle loop */
  active?: boolean
}) {
  const tx = previewCopy[useLocale()]
  const hostRef = useRef<HTMLDivElement>(null)
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading')
  const [missing, setMissing] = useState<string[]>([])
  const [reloadSeq, setReloadSeq] = useState(0)
  const relinkInput = useRef<HTMLInputElement>(null)
  const patchAsset = useStore((s) => s.patchAsset)
  const activeRef = useRef(active)
  const requestRenderRef = useRef<() => void>(() => {})
  const sceneRef = useRef<THREE.Scene | null>(null)
  const theme = useStore((s) => s.theme)
  const themeRef = useRef(theme)
  themeRef.current = theme
  // live bundle (relink updates it without unmounting)
  const liveBundle = useStore((s) =>
    asset ? s.assets[asset.id]?.bundle : undefined,
  )

  useEffect(() => {
    if (!url) return
    setStatus('loading')
    setMissing([])
    const host = hostRef.current!
    let disposed = false

    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true })
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
    host.appendChild(renderer.domElement)

    const scene = new THREE.Scene()
    sceneRef.current = scene
    const camera = new THREE.PerspectiveCamera(50, 1, 0.05, 200)
    camera.position.set(2.4, 1.8, 3.2)

    scene.add(new THREE.AmbientLight(0xffffff, 0.8))
    const key = new THREE.DirectionalLight(0xffffff, 2)
    key.position.set(4, 6, 4)
    scene.add(key)
    const fill = new THREE.DirectionalLight(0xffffff, 0.6)
    fill.position.set(-4, 2, -3)
    scene.add(fill)

    addThemedGrid(scene, themeRef.current)
    applySceneTheme(scene, themeRef.current)

    const controls = new OrbitControls(camera, renderer.domElement)
    controls.enableDamping = true

    const fitAndAdd = (obj: THREE.Object3D) => {
      if (disposed) return
      const box = new THREE.Box3().setFromObject(obj)
      if (box.isEmpty()) {
        setStatus('error')
        return
      }
      const size = box.getSize(new THREE.Vector3())
      const center = box.getCenter(new THREE.Vector3())
      const maxDim = Math.max(size.x, size.y, size.z) || 1
      const s = 2.2 / maxDim
      obj.scale.setScalar(s)
      obj.position.copy(center).multiplyScalar(-s)
      setThemedGridHeight(scene, (box.min.y - center.y) * s)
      scene.add(obj)
      setStatus('ready')
      requestRenderRef.current() // draw the first frame (on-demand)
    }

    let missingPaths: ReadonlySet<string> = new Set()
    const reportMissing = () => {
      if (!disposed && missingPaths.size) setMissing([...missingPaths].sort())
    }
    const onError = () => {
      if (!disposed) {
        setStatus('error')
        reportMissing()
      }
    }

    let cancelled = false
    const load = async () => {
      const bundle = liveBundle
      const files = await bundleUrls(bundle)
      if (cancelled || disposed) return
      missingPaths = files.missing

      const manager = new THREE.LoadingManager()
      manager.setURLModifier(files.modify)
      manager.onLoad = reportMissing
      manager.onError = () => reportMissing()

      if (ext === 'obj') {
        const finishObj = (obj: THREE.Object3D, hasMaterials: boolean) => {
          if (!hasMaterials) {
            obj.traverse((child) => {
              if ((child as THREE.Mesh).isMesh) {
                ;(child as THREE.Mesh).material = asFallbackMaterial(
                  new THREE.MeshStandardMaterial({
                    color: sceneTheme(themeRef.current).fallback,
                    metalness: 0.2,
                    roughness: 0.55,
                  }),
                )
              }
            })
          }
          fitAndAdd(obj)
        }
        const mtlId = bundle?.dependencies[findMtlKey(bundle)]
        const mtlUrl = mtlId ? await getAssetUrl(mtlId) : undefined
        if (mtlUrl) {
          new MTLLoader(manager).load(
            mtlUrl,
            (materials) => {
              materials.preload()
              new OBJLoader(manager)
                .setMaterials(materials)
                .load(url, (obj) => finishObj(obj, true), undefined, onError)
            },
            undefined,
            // broken MTL: still show the geometry with a neutral material
            () =>
              new OBJLoader(manager).load(
                url,
                (obj) => finishObj(obj, false),
                undefined,
                onError,
              ),
          )
        } else {
          new OBJLoader(manager).load(url, (obj) => finishObj(obj, false), undefined, onError)
        }
      } else if (ext === 'stl') {
        new STLLoader(manager).load(
          url,
          (geometry) => {
            const mesh = new THREE.Mesh(
              geometry,
              asFallbackMaterial(
                new THREE.MeshStandardMaterial({
                  color: sceneTheme(themeRef.current).fallback,
                  metalness: 0.25,
                  roughness: 0.5,
                }),
              ),
            )
            fitAndAdd(mesh)
          },
          undefined,
          onError,
        )
      } else {
        new GLTFLoader(manager).load(url, (gltf) => fitAndAdd(gltf.scene), undefined, onError)
      }
    }
    void load()

    // On-demand rendering (PERF-2): no continuous rAF while the model sits
    // still. A frame is scheduled on user interaction (OrbitControls 'change'),
    // while damping settles, on resize, and when the viewer becomes active.
    // Idle model + idle board ⇒ zero frames scheduled.
    let raf = 0
    let running = false
    const tick = () => {
      const changed = controls.update()
      renderer.render(scene, camera)
      if (activeRef.current && changed) {
        raf = requestAnimationFrame(tick)
      } else {
        running = false
      }
    }
    const requestRender = () => {
      if (!running && activeRef.current) {
        running = true
        raf = requestAnimationFrame(tick)
      }
    }
    requestRenderRef.current = requestRender
    controls.addEventListener('change', requestRender)

    const ro = new ResizeObserver(() => {
      const w = host.clientWidth
      const h = host.clientHeight
      if (!w || !h) return
      renderer.setSize(w, h)
      camera.aspect = w / h
      camera.updateProjectionMatrix()
      requestRender()
    })
    ro.observe(host)
    requestRender()

    return () => {
      disposed = true
      cancelled = true
      cancelAnimationFrame(raf)
      ro.disconnect()
      controls.dispose()
      removeThemedGrid(scene)
      scene.traverse((obj) => {
        const mesh = obj as THREE.Mesh
        if (mesh.isMesh) {
          mesh.geometry?.dispose()
          const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material]
          for (const m of mats) m?.dispose()
        }
      })
      renderer.dispose()
      renderer.domElement.remove()
      sceneRef.current = null
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [url, ext, reloadSeq, liveBundle])

  // The scene is built once inside the effect above; without this it keeps the
  // colours it was constructed with until a full reload (33.17).
  useEffect(() => {
    if (!sceneRef.current) return
    applySceneTheme(sceneRef.current, theme)
    requestRenderRef.current()
  }, [theme])

  // resume on-demand rendering when the viewer becomes visible again (PERF-2)
  useEffect(() => {
    activeRef.current = active
    if (active) requestRenderRef.current()
  }, [active])

  /** Import picked files as new dependencies and reload the model. */
  const relink = async (files: File[]) => {
    if (!asset || !files.length) return
    const { depKeyFor } = await import('@/lib/assets/AssetBundle')
    const outcomes = await importFiles(files)
    const additions: Record<string, string> = {}
    let i = 0
    for (const f of files) {
      const outcome = outcomes[i++]
      if (outcome?.kind === 'asset') additions[depKeyFor(f)] = outcome.asset.id
    }
    patchAsset(asset.id, {
      bundle: {
        dependencies: { ...(liveBundle?.dependencies ?? {}), ...additions },
      },
    })
    setReloadSeq((n) => n + 1)
  }

  const showDiagnostics = missing.length > 0 && (ext === 'gltf' || ext === 'obj')

  return (
    <div className="relative h-full w-full">
      <div ref={hostRef} className="nodrag nowheel h-full w-full overflow-hidden [&>canvas]:block" />
      {status !== 'ready' && !showDiagnostics && (
        <div className="placeholder absolute inset-0">
          {status === 'loading' ? tx.loadingModel : tx.couldNotLoadThis}
        </div>
      )}
      {showDiagnostics && (
        <div
          className="absolute inset-x-2 bottom-2 rounded-lg border border-[#ffa629]/50 bg-panel/95 p-2 text-[11px] shadow-lg"
          role="alert"
        >
          <p className="mb-1 font-semibold">
            {status === 'error' && tx.modelCouldNotLoad}
            {tx.missingFiles(missing.length)}
          </p>
          <p className="mb-1.5 font-mono text-[10px] break-all text-muted">
            {missing.slice(0, 4).join(' · ')}
            {missing.length > 4 ? ` ${tx.andMore(missing.length - 4)}` : ''}
          </p>
          {asset && (
            <button className="btn" onClick={() => relinkInput.current?.click()}>
              {tx.relinkMissingFiles}
            </button>
          )}
          <input
            ref={relinkInput}
            type="file"
            multiple
            hidden
            onChange={(e) => {
              // a copy: the browser's own list empties with the field, before relink gets to it
              void relink(Array.from(e.target.files ?? []))
              e.target.value = ''
            }}
          />
        </div>
      )}
      {status === 'ready' && !showDiagnostics && (
        <span className="pointer-events-none absolute right-2 bottom-1.5 text-[10px] text-muted">
          {tx.orbitHint}
        </span>
      )}
    </div>
  )
}

/** First .mtl key inside a bundle map ('' when none). */
function findMtlKey(bundle: { dependencies: Record<string, string> }): string {
  return Object.keys(bundle.dependencies).find((k) => k.endsWith('.mtl')) ?? ''
}
