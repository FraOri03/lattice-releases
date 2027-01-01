import { githubCopy } from '@/lib/i18n/githubMessages'
import { preferredLocale } from '@/lib/i18n/localePreference'
import { env, hasGithubOAuth } from '@/lib/env'
import { vaultLocal } from '@/lib/storage/vaultLocal'
import { vaultKey } from '@/lib/storage/vaultScope'

/**
 * GithubCodeProvider — GitHub integration for CODE DOCUMENTS ONLY.
 *
 * Scope contract (enforced here, documented in the README):
 *  - only Lattice code documents sync to GitHub — never rich documents,
 *    boards, assets, notes or spreadsheets
 *  - commits happen ONLY on explicit user action ("Sync code to GitHub")
 *  - the repo's default branch is protected by default: Lattice always
 *    commits to a feature branch and refuses to write to the default one
 *
 * Connection methods:
 *  - OAuth popup via the /api/github/oauth Vercel function (needs
 *    VITE_GITHUB_CLIENT_ID + server-side GITHUB_CLIENT_SECRET)
 *  - personal access token paste — works everywhere, including local dev
 *    with no OAuth app configured
 */

const API = 'https://api.github.com'
/**
 * The key the token USED to live under, kept only so it can be cleared.
 *
 * 22.19: a `repo`-scoped OAuth token — read and write on every repository
 * the account owns, public and private — was written here in plain text and
 * left on disk between visits. `vaultKey` scopes it per account, which is
 * the fix #257 needed and got; it does nothing about the fact that any
 * script running on the origin can read it, which is the exposure that
 * matters. Lattice imports, parses and renders untrusted content
 * extensively — DOCX, ODT, PPTX, markdown, web embeds — so an XSS on the
 * origin is not a remote scenario, it is the scenario this class of change
 * exists to survive.
 *
 * 17.2 (#85) already decided this question in the other direction for the
 * Google access token, and `sessionClient.ts` carries the reasoning at
 * length. The GitHub integration never received the same treatment, and its
 * credential is the more powerful of the two.
 */
const LEGACY_TOKEN_KEY = vaultKey('lattice-github-token')
// The account this browser last connected as. A login and an avatar, never
// a credential: it stays on disk so the UI can say WHO needs reconnecting
// rather than pretending GitHub was never set up.
const USER_KEY = vaultKey('lattice-github-user')

const words = () => githubCopy[preferredLocale()].errors

/** Where somebody chooses the repositories, or null without an App. */
export const githubInstallUrl = (slug = env.githubAppSlug): string | null =>
  slug ? `https://github.com/apps/${encodeURIComponent(slug)}/installations/new` : null

interface RepoAnswer {
  full_name: string
  default_branch: string
  private: boolean
  description: string | null
}

export interface GithubUser {
  login: string
  name: string
  avatarUrl: string
}

export interface GithubRepo {
  fullName: string
  defaultBranch: string
  private: boolean
  description: string
}

export interface GithubTreeEntry {
  path: string
  type: 'blob' | 'tree'
  sha: string
  size?: number
}

export interface CommitFileSpec {
  path: string
  content: string
}

export class GithubApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message)
  }
}

class GithubCodeProvider {
  /**
   * The token, in memory and nowhere else (22.19).
   *
   * The cost is honest and stated: a reload has no token, so the connect
   * step has to be repeated. Holding a `repo` credential on disk to save
   * that click is the trade 17.2 already refused for a weaker credential.
   */
  private token: string | null = null

  constructor() {
    this.forgetStoredToken()
  }

  /**
   * Clear the token an older build left on disk.
   *
   * Runs once, at construction, so a browser that has been through the
   * previous version does not keep carrying the credential around. There is
   * deliberately no attempt to adopt it into memory first: a token whose
   * whole problem is that it was persisted is not one to keep using
   * silently, and the user reconnects the same way they would after any
   * reload.
   */
  private forgetStoredToken(): void {
    try {
      vaultLocal.removeItem(LEGACY_TOKEN_KEY)
    } catch {
      // a browser with storage disabled has nothing to clear
    }
  }

  getToken(): string | null {
    return this.token
  }

  isConnected(): boolean {
    return !!this.token
  }

  /**
   * The account this browser last connected as, whether or not there is a
   * live token. `isConnected()` is the question about the credential; this
   * one is about whose it was, and answering it is what lets the UI say
   * "reconnect as ada" instead of showing a first-run screen every reload.
   */
  getCachedUser(): GithubUser | null {
    try {
      const raw = vaultLocal.getItem(USER_KEY)
      return raw ? (JSON.parse(raw) as GithubUser) : null
    } catch {
      return null
    }
  }

  /**
   * Forget everything: the live token, the remembered account, and the key
   * an older build may still be holding.
   */
  disconnect(): void {
    this.token = null
    this.forgetStoredToken()
    vaultLocal.removeItem(USER_KEY)
  }

  private async request<T>(path: string, init: RequestInit = {}): Promise<T> {
    const token = this.getToken()
    if (!token) throw new GithubApiError(401, words().notConnected)
    const res = await fetch(`${API}${path}`, {
      ...init,
      headers: {
        Accept: 'application/vnd.github+json',
        Authorization: `Bearer ${token}`,
        'X-GitHub-Api-Version': '2022-11-28',
        ...(init.headers ?? {}),
      },
    })
    if (!res.ok) {
      const body = (await res.json().catch(() => ({}))) as { message?: string }
      throw new GithubApiError(res.status, body.message ?? words().api(res.status))
    }
    return (await res.json()) as T
  }

  /** Validate + store a personal access token; returns the user. */
  async connectWithToken(token: string): Promise<GithubUser> {
    const res = await fetch(`${API}/user`, {
      headers: {
        Accept: 'application/vnd.github+json',
        Authorization: `Bearer ${token.trim()}`,
      },
    })
    if (!res.ok) {
      throw new GithubApiError(
        res.status,
        res.status === 401 ? words().invalidToken : words().tokenRejected(res.status),
      )
    }
    const data = (await res.json()) as {
      login: string
      name: string | null
      avatar_url: string
    }
    const user: GithubUser = {
      login: data.login,
      name: data.name ?? data.login,
      avatarUrl: data.avatar_url,
    }
    this.token = token.trim()
    vaultLocal.setItem(USER_KEY, JSON.stringify(user))
    return user
  }

  /**
   * OAuth popup flow through the /api/github/oauth serverless function.
   * Only available when VITE_GITHUB_CLIENT_ID is configured.
   */
  connectWithOAuth(): Promise<GithubUser> {
    if (!hasGithubOAuth) {
      return Promise.reject(new Error(words().noOauth))
    }
    // What ties the answer to this request, so it has to be unguessable:
    // `Math.random` is not, and it was what stood here.
    const state = Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) =>
      b.toString(16).padStart(2, '0'),
    ).join('')
    const redirect = `${window.location.origin}/api/github/oauth`
    const url =
      `https://github.com/login/oauth/authorize?client_id=${encodeURIComponent(env.githubClientId)}` +
      // an App's permissions are its own: it has no scope to ask for
      `${env.githubAppSlug ? '' : '&scope=repo'}&state=${state}&redirect_uri=${encodeURIComponent(redirect)}`
    const popup = window.open(url, 'lattice-github-oauth', 'width=600,height=760')
    if (!popup) return Promise.reject(new Error(words().popupBlocked))

    return new Promise<GithubUser>((resolve, reject) => {
      const cleanup = () => {
        window.removeEventListener('message', onMessage)
        clearInterval(watchdog)
      }
      const onMessage = (e: MessageEvent) => {
        if (e.origin !== window.location.origin) return
        const data = e.data as { type?: string; token?: string; state?: string; error?: string }
        if (data?.type !== 'lattice-github-oauth') return
        cleanup()
        if (data.error || !data.token || data.state !== state) {
          reject(new Error(data.error || words().signInFailed))
          return
        }
        this.connectWithToken(data.token).then(resolve, reject)
      }
      const watchdog = setInterval(() => {
        if (popup.closed) {
          cleanup()
          reject(new Error(words().signInCancelled))
        }
      }, 800)
      window.addEventListener('message', onMessage)
    })
  }

  /* ---------------- repo browsing ---------------- */

  async listRepos(): Promise<GithubRepo[]> {
    // `ghu_` is a token a GitHub App issued for a person. It can see every
    // public repository, so `/user/repos` is not the list it can write to.
    const repos = this.getToken()?.startsWith('ghu_')
      ? await this.installedRepos()
      : await this.request<RepoAnswer[]>('/user/repos?sort=pushed&per_page=100')
    return repos.map((r) => ({
      fullName: r.full_name,
      defaultBranch: r.default_branch,
      private: r.private,
      description: r.description ?? '',
    }))
  }

  private async installedRepos(): Promise<RepoAnswer[]> {
    const all = async <T>(path: string, read: (answer: Record<string, T[]>) => T[]): Promise<T[]> => {
      const found: T[] = []
      for (let page = 1; ; page++) {
        const items = read(await this.request(`${path}?per_page=100&page=${page}`))
        found.push(...items)
        if (items.length < 100) return found
      }
    }
    const installations = await all<{ id: number }>('/user/installations', (a) => a.installations)
    const repos = await Promise.all(
      installations.map(({ id }) =>
        all<RepoAnswer>(`/user/installations/${id}/repositories`, (a) => a.repositories),
      ),
    )
    return repos.flat()
  }

  async listBranches(repo: string): Promise<string[]> {
    const branches = await this.request<{ name: string }[]>(
      `/repos/${repo}/branches?per_page=100`,
    )
    return branches.map((b) => b.name)
  }

  /** Full recursive file tree of a branch (blobs only). */
  async getTree(repo: string, branch: string): Promise<GithubTreeEntry[]> {
    const ref = await this.request<{ object: { sha: string } }>(
      `/repos/${repo}/git/ref/${encodeURIComponent(`heads/${branch}`)}`,
    )
    const commit = await this.request<{ tree: { sha: string } }>(
      `/repos/${repo}/git/commits/${ref.object.sha}`,
    )
    const tree = await this.request<{ tree: GithubTreeEntry[]; truncated: boolean }>(
      `/repos/${repo}/git/trees/${commit.tree.sha}?recursive=1`,
    )
    return tree.tree.filter((e) => e.type === 'blob')
  }

  /** Text content of one file at a branch head. */
  async getFileText(repo: string, branch: string, path: string): Promise<string> {
    const data = await this.request<{ content: string; encoding: string }>(
      `/repos/${repo}/contents/${path.split('/').map(encodeURIComponent).join('/')}?ref=${encodeURIComponent(branch)}`,
    )
    if (data.encoding !== 'base64') throw new Error(words().encoding(path))
    const bin = atob(data.content.replace(/\n/g, ''))
    const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0))
    return new TextDecoder().decode(bytes)
  }

  /* ---------------- committing (explicit user action only) ---------------- */

  /**
   * Commit files to a feature branch via the Git Data API, creating the
   * branch from the default branch when it doesn't exist yet. Refuses to
   * write to the default branch — that path stays protected for a future
   * pull-request flow.
   */
  async commitFiles(
    repo: string,
    branch: string,
    defaultBranch: string,
    files: CommitFileSpec[],
    message: string,
  ): Promise<{ commitSha: string; branchCreated: boolean; url: string }> {
    if (branch === defaultBranch) {
      throw new Error(words().protectedBranch(defaultBranch))
    }
    if (!files.length) throw new Error(words().nothingSelected)

    // head of the target branch, creating it from the default branch if new
    let branchCreated = false
    let headSha: string
    try {
      const ref = await this.request<{ object: { sha: string } }>(
        `/repos/${repo}/git/ref/${encodeURIComponent(`heads/${branch}`)}`,
      )
      headSha = ref.object.sha
    } catch (err) {
      if (!(err instanceof GithubApiError && err.status === 404)) throw err
      const base = await this.request<{ object: { sha: string } }>(
        `/repos/${repo}/git/ref/${encodeURIComponent(`heads/${defaultBranch}`)}`,
      )
      await this.request(`/repos/${repo}/git/refs`, {
        method: 'POST',
        body: JSON.stringify({ ref: `refs/heads/${branch}`, sha: base.object.sha }),
      })
      headSha = base.object.sha
      branchCreated = true
    }

    const headCommit = await this.request<{ tree: { sha: string } }>(
      `/repos/${repo}/git/commits/${headSha}`,
    )
    const newTree = await this.request<{ sha: string }>(`/repos/${repo}/git/trees`, {
      method: 'POST',
      body: JSON.stringify({
        base_tree: headCommit.tree.sha,
        tree: files.map((f) => ({
          path: f.path,
          mode: '100644',
          type: 'blob',
          content: f.content,
        })),
      }),
    })
    const newCommit = await this.request<{ sha: string }>(`/repos/${repo}/git/commits`, {
      method: 'POST',
      body: JSON.stringify({
        message,
        tree: newTree.sha,
        parents: [headSha],
      }),
    })
    await this.request(`/repos/${repo}/git/refs/${encodeURIComponent(`heads/${branch}`)}`, {
      method: 'PATCH',
      body: JSON.stringify({ sha: newCommit.sha }),
    })
    return {
      commitSha: newCommit.sha,
      branchCreated,
      url: `https://github.com/${repo}/commits/${branch}`,
    }
  }
}

/** Link info stored on a code document (metadata.github). */
export interface CodeGithubLink {
  repo: string
  branch: string
  path: string
}

export function codeGithubLink(metadata: Record<string, unknown>): CodeGithubLink | null {
  const g = metadata.github as CodeGithubLink | undefined
  return g && typeof g.repo === 'string' && typeof g.path === 'string' ? g : null
}

export const githubProvider = new GithubCodeProvider()
