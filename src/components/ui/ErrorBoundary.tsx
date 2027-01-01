import { Component, useState, type ErrorInfo, type ReactNode } from 'react'
import { messages, type Catalog } from '@/lib/i18n'
import { detached } from '@/lib/async/detached'
import { dropPrerender } from '@/lib/nav/landing'
import { isChunkLoadError, reloadAfterChunkError } from '@/lib/net/chunkRecovery'
import { useStore } from '@/store/useStore'

/**
 * What a crash is allowed to take with it (36.18).
 *
 * There was no error boundary anywhere in `src/`. React's rule without one is
 * that an exception thrown while rendering unmounts the whole root — so the
 * color picker's card checkboxes, throwing once, took the sidebar, the top
 * bar and everything on screen with them, and left a white page. A boundary
 * is the line a failure stops at; Lattice draws three:
 *
 * - **the app** (`main.tsx`): never a white page — what happened, and a reload;
 * - **a view** (`App.tsx`): the sidebar and the top bar stay, another view can be opened;
 * - **an environment's canvas and each of its panels** (`CreativeShell.tsx`): a panel
 *   that fails says so and can be reopened, and the drawing and the other panels go on.
 *
 * A dialog is inside whatever opened it — React's tree, not the DOM's, decides
 * which boundary catches, so a portalled picker that fails is its panel's
 * failure. Errors thrown in event handlers never reach a boundary; they are not
 * renders, and they do not unmount anything.
 */

export interface ErrorBoundaryProps {
  /** Shown in place of the children once they have thrown; `reset` renders them again. */
  fallback: (error: Error, reset: () => void) => ReactNode
  /** Where it happened, for the console: "panel core.swatches", "view board". */
  where: string
  /** A change in any of these renders the children again: another project, another view. */
  resetKeys?: readonly unknown[]
  children: ReactNode
}

interface State {
  error: Error | null
}

const sameKeys = (a: readonly unknown[] = [], b: readonly unknown[] = []) =>
  a.length === b.length && a.every((v, i) => Object.is(v, b[i]))

export class ErrorBoundary extends Component<ErrorBoundaryProps, State> {
  state: State = { error: null }

  static getDerivedStateFromError(error: unknown): State {
    return { error: error instanceof Error ? error : new Error(String(error)) }
  }

  componentDidCatch(error: unknown, info: ErrorInfo): void {
    // a notice under the static landing page is a notice nobody reads
    dropPrerender()
    console.error(`[lattice] ${this.props.where} stopped:`, error, info.componentStack)
  }

  componentDidUpdate(previous: ErrorBoundaryProps): void {
    if (this.state.error && !sameKeys(previous.resetKeys, this.props.resetKeys)) this.setState({ error: null })
  }

  reset = (): void => this.setState({ error: null })

  render(): ReactNode {
    return this.state.error ? this.props.fallback(this.state.error, this.reset) : this.props.children
  }
}

export interface CrashAction {
  label: string
  run: () => void
  disabled?: boolean
}

/**
 * The words a boundary puts where the failed part was: what stopped, what the
 * error said — folded, for whoever reports it — and how to go on.
 *
 * A chunk that did not load is not code that threw, and the actions written for
 * one do not reach the other: "Try again" asks `React.lazy` for a promise it
 * keeps rejected, and "Reload the page" asks a browser that may hold a broken
 * copy under the chunk's name for the same copy (2026-11-20, Trace and Forge).
 * So it gets its own sentence and one action, the reload that first fetches the
 * chunk and its imports again (`lib/net/chunkRecovery.ts`).
 */
export function CrashNotice(props: {
  title: string
  body?: string
  error: Error
  actions: CrashAction[]
  detailLabel: string
  compact?: boolean
}) {
  return isChunkLoadError(props.error) ? <ChunkNotice {...props} /> : <Notice {...props} />
}

function ChunkNotice({
  title,
  error,
  detailLabel,
  compact = false,
}: {
  title: string
  error: Error
  detailLabel: string
  compact?: boolean
}) {
  const words = crashWords()
  const [state, setState] = useState<'idle' | 'working' | 'offline'>('idle')
  const reload = () => {
    setState('working')
    reloadAfterChunkError(error)
      .then((outcome) => {
        if (outcome === 'offline') setState('offline')
      })
      .catch((reason: unknown) => {
        setState('idle')
        detached('chunk recovery')(reason)
      })
  }
  return (
    <Notice
      title={title}
      body={state === 'offline' ? words.chunkOffline : words.chunkBody}
      error={error}
      detailLabel={detailLabel}
      compact={compact}
      actions={[
        {
          label: state === 'working' ? words.reloading : words.reload,
          run: reload,
          disabled: state === 'working',
        },
      ]}
    />
  )
}

function Notice({
  title,
  body,
  error,
  actions,
  detailLabel,
  compact = false,
}: {
  title: string
  body?: string
  error: Error
  actions: CrashAction[]
  detailLabel: string
  compact?: boolean
}) {
  return (
    <div
      role="alert"
      className={
        compact
          ? 'flex flex-col gap-1.5 rounded-md border border-bord bg-panel2 p-2 text-[11px] text-ink'
          : 'flex min-h-0 min-w-0 flex-1 flex-col items-center justify-center gap-2 bg-bg p-6 text-center text-ink'
      }
    >
      <p className={compact ? 'font-semibold' : 'text-sm font-semibold'}>{title}</p>
      {body ? <p className={compact ? 'text-muted' : 'max-w-md text-xs text-muted'}>{body}</p> : null}
      <details className={`${compact ? '' : 'max-w-md'} text-left text-[10px] text-muted`}>
        <summary className="cursor-pointer">{detailLabel}</summary>
        <code className="mt-1 block break-words whitespace-pre-wrap">{error.message || error.name}</code>
      </details>
      <div className={`flex flex-wrap gap-1.5 ${compact ? '' : 'justify-center'}`}>
        {actions.map((action) => (
          <button
            key={action.label}
            type="button"
            disabled={action.disabled}
            aria-busy={action.disabled || undefined}
            className="cursor-pointer rounded-md border border-bord bg-panel px-2 py-1 text-[11px] text-ink hover:border-accent focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none disabled:cursor-wait disabled:opacity-60"
            onClick={action.run}
          >
            {action.label}
          </button>
        ))}
      </div>
    </div>
  )
}

/**
 * The words, read without hooks: the root's fallback renders when the app
 * above it has failed, and must not depend on anything having survived.
 */
function crashWords(): Catalog['crash'] {
  try {
    return messages[useStore.getState().locale].crash
  } catch {
    return messages.en.crash
  }
}

/** The app's last line (36.18): whatever fails, the page says so and offers a reload. */
export function AppBoundary({ children }: { children: ReactNode }) {
  return (
    <ErrorBoundary
      where="app"
      fallback={(error, reset) => {
        const words = crashWords()
        return (
          <div className="flex h-screen w-screen bg-bg">
            <CrashNotice
              title={words.app}
              body={words.appBody}
              error={error}
              detailLabel={words.detail}
              actions={[
                { label: words.reload, run: () => window.location.reload() },
                { label: words.retry, run: reset },
              ]}
            />
          </div>
        )
      }}
    >
      {children}
    </ErrorBoundary>
  )
}
