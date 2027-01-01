import { useEffect, useState } from 'react'
import { authService } from '@/lib/auth/AuthService'
import { sessionClient } from '@/lib/auth/sessionClient'
import type { ProjectAiPolicy } from '@/lib/infra/resources'
import { AI_POLICY_SET_URL, AI_POLICY_URL, aiErrorOf, type AiPolicyResponse } from './protocol'

/**
 * The browser's copy of a project's AI policy (27.4.4, #574): fetched from
 * `/api/ai/policy` so the surface can predict a refusal with the function the
 * endpoints enforce (`policyRefusal`, `projectPolicy.ts`), and written through
 * `/api/ai/policy-set` by whoever may change the project's settings.
 *
 * A prediction and nothing more: an answer that could not be had is null, and
 * a null policy predicts nothing — the endpoint, which read the policy itself,
 * is the one that refuses. Kept for a minute, so a surface that remounts does
 * not ask again.
 */

const FRESH_MS = 60_000

const answers = new Map<string, { readonly at: number; readonly answer: AiPolicyResponse }>()
const listeners = new Set<() => void>()

const notify = () => {
  for (const listener of listeners) listener()
}

const token = () => authService.getAccessToken()

/** The last answer for a project, however old. */
export function cachedProjectAiPolicy(projectId: string): AiPolicyResponse | null {
  return answers.get(projectId)?.answer ?? null
}

/** Ask the deployment, unless a fresh answer is already here. Null when it cannot be asked. */
export async function fetchProjectAiPolicy(projectId: string, opts: { fresh?: boolean } = {}): Promise<AiPolicyResponse | null> {
  const held = answers.get(projectId)
  if (held && !opts.fresh && Date.now() - held.at < FRESH_MS) return held.answer
  try {
    const res = await sessionClient.post(AI_POLICY_URL, { projectId }, token)
    if (!res.ok) return held?.answer ?? null
    const answer = (await res.json()) as AiPolicyResponse
    answers.set(projectId, { at: Date.now(), answer })
    notify()
    return answer
  } catch {
    return held?.answer ?? null
  }
}

/** Replace a project's policy. The endpoint's refusal, by reason, when it says no. */
export async function saveProjectAiPolicy(
  projectId: string,
  policy: ProjectAiPolicy,
): Promise<{ readonly ok: true; readonly answer: AiPolicyResponse } | { readonly ok: false; readonly error: string }> {
  try {
    const res = await sessionClient.post(AI_POLICY_SET_URL, { projectId, policy }, token)
    const body: unknown = await res.json().catch(() => null)
    if (!res.ok) return { ok: false, error: aiErrorOf(body)?.error ?? `The server answered ${res.status}.` }
    const answer = body as AiPolicyResponse
    answers.set(projectId, { at: Date.now(), answer })
    notify()
    return { ok: true, answer }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'The server did not answer.' }
  }
}

/**
 * The project's policy for a surface, asked once when it mounts and kept in
 * step with a save made elsewhere. Null until it is known, and when `enabled`
 * is false — signed out, nothing to ask.
 */
export function useProjectAiPolicy(projectId: string | null, enabled: boolean): AiPolicyResponse | null {
  const [, bump] = useState(0)
  useEffect(() => {
    const listener = () => bump((n) => n + 1)
    listeners.add(listener)
    return () => {
      listeners.delete(listener)
    }
  }, [])
  useEffect(() => {
    if (projectId && enabled) void fetchProjectAiPolicy(projectId)
  }, [projectId, enabled])
  return projectId && enabled ? cachedProjectAiPolicy(projectId) : null
}
