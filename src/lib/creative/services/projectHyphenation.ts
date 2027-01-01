import { storage as defaultStorage, type StorageProvider } from '@/lib/storage/StorageProvider'
import { readPatterns, installPatterns } from './hyphenation'
import { ProjectRecords } from './projectPalette'

/**
 * The hyphenation patterns a project has added (29.4), by language, as the
 * files they came from. Which patterns a project may use is its owner's to
 * know: none comes with the app.
 */

export type HyphenationFiles = Readonly<Record<string, string>>

const isFiles = (v: unknown): v is HyphenationFiles => !!v && typeof v === 'object' && Object.values(v).every((x) => typeof x === 'string')

/** A file of patterns larger than this is not one. */
export const MAX_PATTERNS = 2_000_000

export class ProjectHyphenation extends ProjectRecords<HyphenationFiles> {
  private readonly followed = new Set<string>()

  constructor(storage: StorageProvider = defaultStorage, channelName: string | null = 'lattice.creative.hyphenation') {
    super('creative:hyphenation:', {}, isFiles, storage, channelName)
  }

  /** Divide words by a project's patterns, now and as they change: what an environment asks when it opens a document. */
  async activate(projectId: string): Promise<void> {
    if (!this.followed.has(projectId)) {
      this.followed.add(projectId)
      this.subscribe(projectId, apply)
    }
    apply(await this.load(projectId))
  }

  /** Add a language's patterns, or with `null` take them away. `false`: there are none in that file. */
  setLanguage(projectId: string, language: string, text: string | null): boolean {
    if (text !== null && (text.length > MAX_PATTERNS || !readPatterns(text))) return false
    this.update(projectId, (files) => {
      const { [language]: _, ...rest } = files
      return text === null ? rest : { ...rest, [language]: text }
    })
    if (text === null) installPatterns(language, null)
    apply(this.get(projectId))
    return true
  }
}

const READ = new Map<string, { text: string; patterns: ReturnType<typeof readPatterns> }>()

function apply(files: HyphenationFiles): void {
  for (const [language, text] of Object.entries(files)) {
    let have = READ.get(language)
    if (have?.text !== text) READ.set(language, (have = { text, patterns: readPatterns(text) }))
    installPatterns(language, have.patterns)
  }
}

export const projectHyphenation = new ProjectHyphenation()
