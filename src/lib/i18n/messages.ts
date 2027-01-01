import type { Locale } from '@/types/model'
import type { CollabRole, InviteStatus } from '@/types/collab'
import { onboardingEn, onboardingIt } from './onboardingMessages'
import { firstRunEn, firstRunIt } from './firstRunMessages'
import { unitEn, unitIt } from './unitMessages'
import { seedEn, seedIt } from './seedMessages'
import { inspectorEn, inspectorIt } from './inspectorMessages'
import { creativeEn, creativeIt } from './creativeMessages'
import { connectionEn, connectionIt } from './connectionMessages'

export type { Locale }

/**
 * i18n catalogs. English is the source locale; `it` is type-checked against
 * `typeof en`, so a missing or misshaped Italian key is a compile error.
 *
 * First translation slice (Phase i18n-1): TopBar, ProfileMenu, ShareDialog.
 * A few strings interpolated here originate in other modules and are still
 * English — the collaboration mode blurb (`collabPresentation`), the transport
 * capability sentence (provider definitions) and SyncEngine error text. They
 * are the next slices; everything authored in the three components above is
 * translated.
 */
export const en = {
  /** relative timestamps, shared by ProfileMenu + ShareDialog */
  time: {
    never: 'never',
    justNow: 'just now',
    seconds: (n: number) => `${n}s ago`,
    minutes: (n: number) => `${n}m ago`,
    hours: (n: number) => `${n}h ago`,
    days: (n: number) => `${n}d ago`,
  },

  /**
   * What each tool is called, everywhere it is named: the top bar, the command
   * palette, the guide and the landing page (`portal.surfaces`, held to these by
   * toolNames.test.ts). The files a tool makes keep their own words — Doc writes
   * documents, Calc makes spreadsheets, Pitch makes presentations.
   */
  modes: {
    board: 'Board',
    graph: 'Graph',
    split: 'Split',
    doc: 'Doc',
    sheet: 'Calc',
    presentation: 'Pitch',
    code: 'Code',
    photo: 'Photo',
    /** the AI surface — a real entry since 21.3, not a placeholder */
    ai: 'AI',
    /** The generation queue (its own tab, beside ComfyUI). */
    aiQueue: 'Queue',
    /**
     * The ComfyUI workflow section. A proper noun and untranslated, and no
     * longer qualified as "the editor": the tab used to be a disabled
     * placeholder beside a shipped engine, so its label had to say which of
     * the two it was. Now it opens, so the tooltip carries that sentence and
     * the label is just the name.
     */
    comfy: 'ComfyUI',
    /** Planned environments. Proper nouns, so none of these translate. */
    trace: 'Trace',
    forge: 'Forge',
    folio: 'Folio',
    flux: 'Flux',
    /**
     * The project's files, models and transfers on the deployment's bucket
     * (39.1). Untranslated, as the owner's frames have it in both languages:
     * it names a place in the product, as Board does.
     */
    storage: 'Remote storage',
  },

  /** What a new file is called until it is named; numbered when the project has one by that name. */
  /** Said by the app's own services, outside any component. */
  notices: {
    callLoadFailed: 'Could not load the call. Check your connection and try again.',
    callJoinFailed: 'Could not join the project call',
    inviteUnchecked: ['Could not check this invite', 'Lattice could not reach the server to look it up. Check your connection and open the link again.'],
    inviteClosed: 'This invite is not open',
    invite: {
      title: 'Join this project?',
      body: (by: string, email: string, role: string) => `${by} invited ${email} as ${role}.`,
      confirm: 'Accept invite',
      accepted: 'Invite accepted',
      joinedAs: (role: string) => `You joined as ${role}`,
      notHereYet: 'The project has not reached this device yet. Open it from “Shared with me” to try again.',
      notYours: 'This invitation is not yours to accept',
      sentTo: (address: string) => `It was sent to ${address}. Sign in as that address to accept it.`,
      notOpen: 'It is no longer open.',
    },
    inviteStatus: {
      accepted: 'This invitation has already been accepted.',
      declined: 'This invitation was declined. Ask the sender for a new one.',
      revoked: 'This invitation was withdrawn by the sender.',
      expired: 'This invitation has expired. Ask the sender to resend it.',
      other: 'This invitation is no longer open.',
      needsLink: 'This invitation needs its link.',
      signIn: 'Sign in to accept this invitation.',
      reload: 'Your session could not be confirmed from this tab. Reload the page and send the invitation again.',
      noRecord: 'This project has no membership record on the server yet.',
      failed: (status: number) => `Request failed (${status})`,
    },
    projectNotHere: ['This project has not reached this device', 'You are a member of it. Open it from “Shared with me” to try again.'],
    lock: {
      asked: (who: string, file: string | null) => `${who} asked to edit ${file ?? 'a file'}`,
      release: 'Release your lock when you are done.',
      releaseNow: 'Release now',
      sent: ['Edit request sent', 'The current editor was asked to release the file.'],
    },
    invitedBy: (who: string) => `Invited by ${who}`,
    invitedAs: (role: string) => `You were invited as ${role}.`,
    driveFailed: 'Google Drive sync failed',
    realtimeFailed: ['Realtime connection failed', 'The realtime backend rejected the connection.'],
    mentioned: (name: string) => `${name} mentioned you`,
    replied: (who: string) => `${who} replied`,
    assigned: 'Comment assigned to you',
    resolved: (who: string | undefined) => `${who ?? 'Someone'} resolved your comment`,
    reopened: 'Your comment was reopened',
    permissions: 'Server permissions were not updated',
    tooDeep: ['This document is too deeply nested to index', 'It is still saved, and its search snippet and outline are not updated.'],
  },

  untitled: {
    note: 'Untitled note',
    doc: 'Untitled document',
    sheet: 'Untitled spreadsheet',
    present: 'Untitled presentation',
    code: 'untitled',
    board: 'Untitled board',
    file: 'Untitled file',
    project: 'Untitled project',
    section: 'Section',
    mainBoard: 'Main board',
  },

  topbar: {
    quickCreate: 'Quick create',
    createNewItem: 'Create new item',
    new: 'New',
    create: {
      note: 'Note',
      document: 'Document',
      spreadsheet: 'Spreadsheet',
      presentation: 'Presentation',
      codeFile: 'Code file',
      board: 'Board',
    },
    viewModeGroup: 'View mode',
    viewSuffix: (label: string) => `${label} view`,
    /** accessible name of a section tab (Board, Document, …) */
    sectionAria: (label: string) => `${label} section`,
    /** Split is a layout, not a section — its tooltips say what it does */
    splitOpen: 'Split view — open a second pane beside the current one',
    splitClose: 'Split view — close the second pane',
    splitUnavailable: 'Split view is not available for this section',
    splitTooNarrow: 'Split view needs a wider window — two panes would leave neither usable',
    graphOpen: 'Graph view — browse relationships instead of the editor',
    graphOpenInPane: 'Graph view — show the relationship browser in the second pane',
    graphCloseInPane: 'Graph view — hide it from the second pane',
    workspaceTitle: (name: string) => `Workspace: ${name}`,
    graph: 'Graph',
    renameBoard: 'Rename board',
    renameBoardReadOnly: 'Read-only — your role cannot rename boards',
    boardName: 'Board name',
    comments: 'Comments',
    commentsOpenAria: (n: number) => `Comments (${n} open)`,
    versionHistory: 'Version history & activity',
    versionHistoryAria: 'Version history and activity',
    search: 'Search',
    commandPalette: 'Search files, projects and commands',
    share: 'Share',
    shareTitleRealtime: 'Share — members, roles & invites · live for everyone',
    shareTitleScope: (scope: string) =>
      `Share — members, roles & invites · collaboration reaches ${scope}`,
    /** `visible`: the word on the button and its badge, so the name contains them (WCAG 2.5.3). */
    shareAria: (visible: string, scope: string) => `${visible} — collaboration reaches ${scope}`,
    themeToLight: 'Switch to light theme',
    themeToDark: 'Switch to dark theme',
    /**
     * The ComfyUI section's tooltip. Longer than any other section's because
     * this tab was disabled for a phase, and somebody who tried it then needs
     * one sentence saying it is not that any more — and saying which ComfyUI
     * it opens, since the answer is "the one on your machine".
     */
    comfySection: 'ComfyUI — open, edit and run the workflows behind the AI actions, on the ComfyUI on this machine',
    /** what each tool is for, beside its name: tooltips and the palette's section commands */
    domain: {
      board: 'infinite canvas',
      doc: 'notes & documents',
      sheet: 'spreadsheets',
      presentation: 'presentations',
      code: 'code files',
      photo: 'photo shoot planning',
      comfy: 'AI workflows',
      storage: 'the project’s files online',
      trace: 'vector & illustration',
      forge: 'image & painting',
      folio: 'layout & publishing',
      flux: 'video & motion',
    },
    /**
     * A tab may only quote its own phase. Borrowing the nearest number is how
     * this tooltip came to tell users that phase 21 — eleven of its thirteen
     * issues closed, its ComfyUI engine shipped and running jobs — was "not
     * built yet", on a tab that now opens an editor for that engine.
     */
    sectionTitle: (label: string, domain: string) => `${label} — ${domain}`,
    plannedTitle: (label: string, domain: string, phase: number) =>
      `${label} — ${domain} · phase ${phase}, not built yet`,
    plannedAria: (label: string) => `${label} — planned, not available yet`,
    /** The Remote storage tab (39.2): what is behind it, since the label is never shown. */
    storageTitle: 'Remote storage — the project’s files, models and transfers on the deployment’s storage',
    storageNarrow: 'A table of files beside its details and its own navigation needs a desktop’s width.',
    /**
     * A built environment this browser or window cannot open (36.16). Before
     * Trace was released every refusal a production build gave was `planned`,
     * so the phase was the whole answer; now the tab says what is missing here.
     */
    needsCapability: (label: string, missing: string) =>
      `${label} needs ${missing}, which this browser does not have`,
    needsWidth: (label: string, minWidth: number) =>
      `${label} needs a window at least ${minWidth}px wide`,
    /**
     * The AI tab. It stays icon-only at every width on purpose: the bar's
     * width budget was measured with this cluster contributing two icons and
     * no words (see lib/layout/topBarFit), and a ninth label would push the
     * switcher past the box it was measured into.
     */
    aiOpen: 'AI — actions, cost and privacy',
    aiClose: 'Close the AI panel',
    aiAria: (running: number) =>
      running > 0 ? `AI panel — ${running} running` : 'AI panel',
    aiQueueOpen: 'Creation queue — what is generating, and where it lands',
    aiQueueClose: 'Close the creation queue',
    aiQueueAria: (running: number) =>
      running > 0 ? `Creation queue — ${running} running` : 'Creation queue',
    /** whatever did not fit in the bar (12.3) */
    more: 'More controls',
  },

  /** the project call, in the top bar's status cluster */
  call: {
    join: 'Join call',
    joining: 'Joining…',
    inCall: 'In call',
    inCallTitle: 'You are in the project call — controls are in the call island, bottom right',
    joinTitle:
      'Join the project call — your microphone and camera stay off until you turn them on',
    retryTitle: (err: string) => `${err} — click to try again`,
    joinAria: 'Join call — the project’s own',
    unavailableAria: (why: string) => `Join call — ${why}`,
  },

  /** Realtime chip labels. The popover's prose is in `collabPanelMessages`. */
  realtime: {
    unconfigured: 'Realtime off',
    'no-account': 'Realtime: sign in',
    inactive: 'Realtime idle',
    connecting: 'Connecting…',
    connected: 'Live',
    reconnecting: 'Reconnecting…',
    offline: 'Offline',
    unauthorized: 'No access',
    error: 'Realtime error',
    // the visible word comes first: somebody using voice control says what
    // they read, and the name has to contain it (WCAG 2.5.3)
    aria: (label: string) => `${label}, realtime collaboration`,
    dialog: 'Realtime collaboration status',
    /** 22.15 — the server removed this session's access while it was open. */
    accessRemoved: 'Your access to this project was removed',
    accessRemovedBody:
      'The owner changed who can open this project. Nothing you edit here is saved or shared any more.',
    accessChanged: (role: string) => `Your role in this project is now ${role}`,
  },

  /** cloud-sync status chip in the top bar */
  syncChip: {
    offline: 'Offline',
    offlineTitle: 'You are offline — changes stay local and sync when you reconnect',
    connecting: 'Connecting…',
    driveError: 'Drive error',
    driveNotConnected: 'Google Drive is not connected',
    driveErrorTitle: (err: string) => `${err} — click for diagnostics`,
    driveErrorAria: (err: string) => `Drive error: ${err}. Click for diagnostics.`,
    local: 'Local',
    localTitle: 'Cloud sync is off — click to connect Google Drive',
    syncing: 'Syncing…',
    synced: 'Synced',
    syncError: 'Sync error',
    pending: (n: number) => `${n} pending`,
    drive: 'Drive',
    driveTitle: 'Google Drive sync — click to see the file queue',
    driveAria: (label: string, isError: boolean) =>
      `Google Drive: ${label}${isError ? ' — click for diagnostics' : ' — click to see the file queue'}`,
  },

  /**
   * What the live regions say (22.7).
   *
   * Deliberately built from the chips' own labels rather than from a second
   * set of words: a screen-reader user and a sighted user describing the
   * same problem should use the same phrase.
   */
  /** The build identity, and the one click that puts it on the clipboard. */
  build: {
    copy: 'Copy build details',
    copied: 'Build details copied',
    copiedBody: 'Paste them into the bug report — they name the exact build.',
    /** Said next to the identity, because a pin is not an identity (22.10). */
    identityHint: 'This names the exact build. Two deploys never share it.',
  },

  a11y: {
    syncAnnouncement: (label: string) => `Drive sync: ${label}`,
    realtimeAnnouncement: (label: string) => `Realtime collaboration: ${label}`,
    peersJoined: (names: string[]) =>
      names.length === 1
        ? `${names[0]} joined the project`
        : `${names.length} people joined the project: ${names.join(', ')}`,
    peersLeft: (names: string[]) =>
      names.length === 1
        ? `${names[0]} left the project`
        : `${names.length} people left the project`,
    /** The accessible name of one presence avatar. */
    peerAvatar: (name: string, where: string, role: string) =>
      role ? `${name} (${role}) — ${where}` : `${name} — ${where}`,
  },

  /** the overlay behind the chip: one row per file being transferred */
  syncQueue: {
    title: 'Sync queue',
    close: 'Close the sync queue',
    syncNow: 'Sync now',
    syncNowTitle: 'Pull from Drive, then push what changed here',
    clear: 'Clear finished',
    lastSync: (ago: string) => `Last sync ${ago}`,
    files: (settled: number, total: number) => `${settled} of ${total} files`,
    waiting: (n: number) => `${n} change${n === 1 ? '' : 's'} waiting to be sent`,
    empty: 'Nothing is being transferred.',
    emptyHint: 'Every file a sync moves shows up here, with the bytes it has moved.',
    failed: (n: number) => `${n} failed`,
    upload: 'Upload',
    download: 'Download',
    /** the file families, as the queue labels them */
    kind: {
      project: 'Project',
      doc: 'Document',
      companion: 'Readable copy',
      sheet: 'Sheet',
      code: 'Code',
      asset: 'Asset',
      backup: 'Conflict backup',
      scene: '3D scene',
      mesh: '3D mesh',
    } as Record<string, string>,
    /** A scene's losing version, kept as a scene of its own (28.16.3). */
    conflictCopy: (title: string) => `${title} (conflict copy)`,
    state: {
      queued: 'Queued',
      active: 'Transferring',
      done: 'Done',
      error: 'Failed',
      skipped: 'Skipped',
    } as Record<string, string>,
    /** why a queued file moved no bytes */
    reason: {
      'no-local-copy': 'not stored on this device',
      'missing-on-drive': 'not on Drive',
      'not-the-recorded-file': 'Drive’s copy is not the recorded file',
    } as Record<string, string>,
    /** shown while a transfer is running but its size is not yet known */
    unmeasured: 'size unknown',
    bytesOf: (loaded: string, total: string) => `${loaded} of ${total}`,
  },

  /**
   * The generation queue behind the clock in the top bar.
   *
   * Deliberately separate from `ai`, which is the panel's vocabulary: this
   * one is about time and destination, and every string in it has to be
   * true of a job that is still running.
   */
  aiQueue: {
    title: 'Creation queue',
    close: 'Close the creation queue',
    running: (n: number) => (n === 1 ? '1 running' : `${n} running`),
    idle: 'Nothing is generating',
    empty: 'Nothing is generating.',
    emptyHint:
      'Every AI job started from this browser shows up here — how far along it is, how long it has left, and the folder it will land in.',
    elapsed: 'Elapsed',
    remaining: 'Left',
    /** A ceiling, not a prediction. The glyph is what makes them different. */
    atMost: (duration: string) => `≤ ${duration}`,
    projectedTitle: 'Projected from the progress this job has reported so far',
    ceilingTitle:
      'Not a prediction: the most this action may take before it is timed out. A real estimate appears once the job reports its progress.',
    unknown: '—',
    unknownTitle: 'This job is past the time it was given, and nothing left to state is true.',
    destination: 'Goes to',
    /** The project, then the sidebar section the file appears in. */
    destAssets: (project: string) => `${project} · Files`,
    destAssetsDrive: (path: string) => `Saved in this browser, then mirrored to ${path}`,
    destAssetsLocal:
      'Saved in this browser. Connect Drive and it is mirrored there as well.',
    destScene: (project: string) => `Photo · ${project}`,
    destSceneTitle:
      'A set design is structure, not a file: it goes straight into Photo mode and is kept with the project.',
    destInline: 'Back into the editor',
    destInlineTitle: 'This action answers with text. Nothing is written to a folder.',
    finished: 'Finished',
    took: (duration: string) => `took ${duration}`,
    openPanel: 'AI panel',
    openPanelTitle: 'Actions, cost and privacy',
  },

  profile: {
    signIn: 'Sign in',
    signInTitle: 'Sign in',
    signOut: 'Sign out',
    lock: 'Lock now',
    lockTitle: 'Close this device’s data in every tab. Your password opens it again.',
    exitGuest: 'Exit guest mode',
    exitGuestTitle: 'Leave guest mode and go back to the login screen',
    accountTitle: (name: string) => `${name} — account`,
    localOnlyAccount: 'local-only account',
    connectedServices: 'Connected services',
    connect: 'Connect',
    manage: 'Manage',
    connected: 'connected',
    off: 'off',
    driveFolder: (folder: string) => `folder “${folder}”`,
    driveNeedsOAuth: 'needs OAuth setup',
    driveConnecting: 'connecting…',
    driveNotConnected: 'not connected',
    githubDetail: (login: string) => `@${login} · code sync`,
    githubCodeOnly: 'code sync only',
    cloudSync: 'Cloud sync',
    syncNow: 'Sync now',
    fix: 'Fix',
    lastSync: (ago: string, pending: number) =>
      `last sync ${ago}${pending ? ` · ${pending} pending` : ''}`,
    conflicts: (n: number) =>
      `${n} conflict${n > 1 ? 's' : ''} resolved (newest won; older copies kept on Drive)`,
    /** persistent sync state line */
    status: {
      idle: 'Waiting for changes',
      connecting: 'Connecting to Drive…',
      syncing: 'Syncing…',
      synced: 'Up to date',
      offline: 'Offline — will resume',
      error: 'Sync error',
      disabled: 'Cloud sync off',
    } as Record<string, string>,
    /** language switcher */
    language: 'Language',
    english: 'English',
    italian: 'Italiano',
    /** 31.3 — the way into the admin surface, for an administrator only. */
    admin: 'Platform administration',
    adminTitle: 'Open the platform administration surface',
  },

  /**
   * The admin control plane (Phase 31).
   *
   * Its own catalog rather than a corner of `dashboard`, for the same reason
   * it is its own surface: the dashboard names things that belong to the
   * person reading it, and every string here names somebody else's.
   */
  admin: {
    surface: 'Administration',
    /** On every screen of the surface, never only the first. */
    banner: (address: string) => `Administration — acting as ${address}`,
    bannerHint: 'You are looking at other people’s projects, not your own.',
    leave: 'Leave admin',
    leaveTitle: 'Leave administration and return to the dashboard',
    left: 'Left administration.',
    /**
     * The session said yes and the server said no — a revoked allowlist
     * entry, or a session that ended while the surface was open. The
     * surface says so and leaves; it does not sit there empty.
     */
    refused:
      'Administration is not available for this account any more. You have been returned to the dashboard.',
    empty: 'Nothing to show yet.',
    emptyHint: 'Choose a project to inspect.',
    /**
     * The panes. `projects` is first because it is the only one that does
     * not start with an id an operator already has; the rest are in the
     * order 31 built them, which is ascending order of harm.
     */
    panes: {
      label: 'Administration sections',
      projects: 'Projects',
      inspect: 'Inspector',
      report: 'Report',
      resources: 'Resources',
      invites: 'Invitations',
      recovery: 'Recovery',
      identity: 'Identity',
    },

    /** 32.5 — the deployment, rather than one project you already suspect. */
    projects: {
      title: 'Projects',
      hint: 'Every project any store on this deployment names. Nothing here repairs anything.',
      /** The deployment, in four numbers. They do not move with the filters. */
      counters: {
        total: 'projects',
        findings: 'with findings',
        pending: 'pending invitations',
        legacy: 'with legacy identities',
      },
      filters: {
        search: 'Search',
        searchHint: 'Project name, id, owner or member address',
        status: 'Consistency',
        role: 'Holds the role',
        inviteStatus: 'Has an invitation',
        owner: 'Owner address',
        activeSince: 'Active since',
        activeUntil: 'Active until',
        any: 'Any',
        findingsOnly: 'Findings only',
        healthyOnly: 'Nothing to do',
        pendingInvites: 'Pending invitations',
        legacyIdentities: 'Legacy/local identities',
        ownerless: 'No owner',
        unclaimedSlots: 'Unclaimed slots',
        includeDeleted: 'Include deleted',
        clear: 'Clear filters',
        refresh: 'Refresh',
      },
      columns: {
        name: 'Name',
        projectId: 'Project id',
        owner: 'Owner',
        members: 'Members',
        invites: 'Invitations',
        acl: 'Consistency',
        activity: 'Last activity',
        state: 'State',
        actions: 'Actions',
      },
      /**
       * What the DATABASE can see. The realtime room is a round trip per
       * project, so the room's verdict is the drawer's answer and the
       * report's, never this column's.
       */
      status: {
        deleted: 'Deleted',
        members: 'Members',
        'owner-missing': 'No owner in the ACL',
        'invites-only': 'Invitations only',
        'index-only': 'Never shared',
        unknown: 'Unknown to every store',
      } as Record<string, string>,
      state: {
        live: 'Live',
        trashed: 'In a trash',
        deleted: 'Deleted',
      },
      /** '' is a real answer: no client has ever published a name for it. */
      unnamed: 'No name published',
      /**
       * #379. `account_projects` is per account by design, so a shared
       * project has one name per member and they can disagree. The overview
       * shows the most recently published one and says how many there were,
       * rather than presenting a choice as a fact.
       */
      nameDisagreement: (n: number) => `${n} different names published`,
      nameDisagreementWhy:
        'Each account files a project under its own name, so a shared project ' +
        'has one name per member. This is the most recently published one.',
      /** Said out loud, because it is a finding rather than a blank. */
      ownerMissing: 'Owner missing',
      legacyBadge: 'Legacy/local identities',
      noActivity: 'Never',
      unclaimed: (n: number) => `${n} unclaimed`,
      invitesCell: (pending: number, accepted: number, revoked: number) =>
        `${pending} pending, ${accepted} accepted, ${revoked} revoked`,
      findings: (n: number) => `${n} ${n === 1 ? 'finding' : 'findings'}`,
      range: (from: number, to: number, total: number) => `${from}–${to} of ${total}`,
      previous: 'Previous',
      next: 'Next',
      loading: 'Loading…',
      empty: 'No store on this deployment names a project yet.',
      emptyFiltered: 'No project matches these filters.',
      inspect: 'Inspect',
      open: 'Open',

      /** 32.6 — one project, without losing the list. */
      drawer: {
        label: (projectId: string) => `Project ${projectId}`,
        close: 'Close',
        sections: {
          identity: 'Project',
          links: 'Go to',
          membership: 'Membership',
          invitations: 'Invitations',
          acl: 'Postgres and realtime',
          audit: 'Recent administrative actions',
        },
        fields: {
          owner: 'Owner',
          status: 'Consistency',
          verdict: 'Verdict, room included',
          members: 'Members',
          activity: 'Last activity',
          trashed: 'State',
        },
        /** Said out loud: the index is a device's statement, not an authority. */
        nameSource:
          'The name comes from the account index — one device\u2019s statement about its own tree. The ACL is the only authority on access.',
        reconcileHint:
          'Reconciling is Recovery\u2019s two-phase flow: the diff first, the winning side chosen per address, and nothing applied that was not first shown.',
        links: {
          inspect: 'Inspector',
          report: 'Report',
          invites: 'Invitations',
          recovery: 'Recovery',
          identity: 'Diagnose',
        },
        membership: {
          address: 'Address',
          postgres: 'Postgres',
          room: 'Realtime',
          identity: 'Identity',
          actions: 'Identity checks',
        },
        /** What an address IS, when it is not an account. */
        kind: {
          account: 'Account',
          'local-placeholder': 'Local placeholder',
          guest: 'Guest',
          unresolved: 'Reaches no account',
          'stale-binding': 'Bound to the wrong account',
        } as Record<string, string>,
        facts: {
          persistent: 'persistent',
          notPersistent: 'not persistent',
          removable: 'removable',
          notRemovable: 'not removable here',
          linkable: 'can be linked to an account',
          notLinkable: 'cannot be linked',
        },
        mismatch: 'The two stores disagree about this address.',
        noMembers: 'No store names anybody in this project.',
        noConflicts: 'The two stores agree about every address.',
        noAudit: 'Nothing administrative has happened to this project.',
        noActor: 'no operator',
        noAddress: 'no address',
        /** 32.7 — the section the reset lives in. */
        reset: 'Reset collaboration state',
        /** 32.9 — and the section below it. */
        deleteSection: 'Delete permanently',
      },

      /** 32.7 — planned, applied, and announced to the room. */
      reset: {
        /** 32.8 — two depths, the second a superset of the first. */
        depth: 'How far this goes',
        depths: {
          collaboration: 'Collaboration state',
          project: 'Project, owner-only',
        } as Record<string, string>,
        depthHint: {
          collaboration:
            'Access only: everybody but the owner loses it, every pending invitation is withdrawn, and the live sessions of the people removed end now rather than at the next token turnover.',
          project:
            'Everything above, and then the stale tree rows that describe this project in the accounts that can no longer open it. Refused when the owner is a placeholder, because owner-only is not a coherent state if nobody can sign in as the owner.',
        } as Record<string, string>,
        forgets: (n: number) =>
          `${n} stale ${n === 1 ? 'tree row is' : 'tree rows are'} dropped from accounts that can no longer open this project.`,
        forgotten: (n: number) => `${n} stale tree rows dropped.`,
        problem: {
          'owner-is-placeholder':
            'The owner is a placeholder rather than an account — nobody can ever sign in as it — so this project cannot be left owner-only. Give it a real owner first, or reset the collaboration state instead.',
        } as Record<string, string>,
        /** The line that has to be true, and is: no content is touched. */
        notContent:
          'Documents, boards, sheets and files are untouched: the server holds none of them, and the copies that exist belong to the people who made them.',
        hint: 'Keeps the project and its owner. Everybody else loses access, every pending invitation is withdrawn, and the live sessions of the people removed are ended rather than left to expire on their own.',
        plan: 'Plan the reset',
        planning: 'Planning\u2026',
        replan: 'Plan it again',
        apply: 'Apply this reset',
        applying: 'Resetting\u2026',
        applied: 'Collaboration state reset.',
        keepsOwner: (email: string) => `${email} keeps the project as its owner.`,
        removes: (n: number) => `${n} ${n === 1 ? 'person loses' : 'people lose'} access`,
        revokes: (n: number) =>
          `${n} pending ${n === 1 ? 'invitation is' : 'invitations are'} withdrawn`,
        noop: 'Nothing to do: the owner is already the only member and nothing is pending.',
        /** What is bought, and what is not. */
        effect:
          'No document, board, sheet or file is touched. This changes who may open the project, and nothing that is in it.',
        revoked: (n: number) => `${n} withdrawn.`,
        tokens: (n: number) =>
          `${n} live ${n === 1 ? 'session' : 'sessions'} ended immediately rather than at the next token turnover.`,
      },

      /** 32.10 — one action over the selected projects. */
      bulk: {
        label: 'Bulk actions',
        selected: (n: number) => `${n} selected`,
        select: 'Select this project',
        selectAll: 'Select every project on this page',
        clear: 'Clear the selection',
        running: 'Working\u2026',
        ops: {
          'reconcile-preview': 'Reconcile preview',
          'revoke-pending': 'Withdraw pending invitations',
          'reset-plan': 'Preview a reset',
          'reset-apply': 'Reset collaboration state',
        } as Record<string, string>,
        export: 'Export diagnostics',
        exported: (n: number) => `Diagnostics exported for ${n} projects.`,
        done: (ok: number, total: number) => `${ok} of ${total} projects.`,
        removes: (n: number) => `${n} removed`,
        revokes: (n: number) => `${n} withdrawn`,
        conflicts: (n: number) => `${n} disagreements`,
        unknownFailure: 'failed',
        /** Absent on purpose, and said so. */
        noBulkDelete:
          'Permanent deletion has no bulk form. Each one requires its own project id typed out, so fifty deletions are fifty confirmations \u2014 which is the point rather than an omission.',
      },

      /** 32.9 — the one action here that cannot be undone. */
      delete: {
        hint: 'Records a tombstone: the project stops existing for Lattice, a client that was offline cannot bring it back on reconnect, and a client that is synced drops its local copy.',
        plan: 'Plan the deletion',
        planning: 'Planning\u2026',
        replan: 'Plan it again',
        apply: 'Delete this project',
        deleting: 'Deleting\u2026',
        deleted: 'Project deleted.',
        owner: (email: string) => `Owned by ${email}.`,
        members: (n: number) => `${n} ${n === 1 ? 'membership' : 'memberships'} removed`,
        invites: (n: number) =>
          `${n} pending ${n === 1 ? 'invitation' : 'invitations'} withdrawn`,
        trees: (n: number) =>
          `${n} ${n === 1 ? 'account loses' : 'accounts lose'} this project from their tree.`,
        summary: (members: number, invites: number, trees: number) =>
          `${members} memberships, ${invites} invitations, ${trees} tree rows.`,
        /** What the bucket gave up (27.3.8), and what a job's retention still keeps. */
        storage: (deleted: number, retained: number) =>
          `${deleted} ${deleted === 1 ? 'file' : 'files'} removed from storage${retained ? `; ${retained} kept while a job\u2019s retention runs` : ''}.`,
        /** Not a reassurance — a boundary. Everything here is still there. */
        remainsTitle: 'What is NOT deleted',
        remains: {
          audit: 'The audit trail. Deliberately: a record a deletion could erase proves nothing.',
          tombstone: 'The tombstone itself, permanently — it is what stops the project coming back.',
          'offline-copies':
            'Copies on devices that never reconnect. Nothing can reach those.',
          drive:
            'Files in the owner\u2019s Google Drive. This deployment holds a per-user grant and has no credential for anybody else\u2019s Drive.',
          'retained-objects':
            'A job\u2019s inputs and results in this deployment\u2019s storage, while their retention runs: up to a week after the project\u2019s last job. Everything else the project stored there is deleted with it.',
        } as Record<string, string>,
        irreversible:
          'There is no undo. The tombstone table is append-only, in the grants as well as in the code, because a deletion an operator could quietly lift is a deletion nothing can rely on.',
        typeToConfirm: (phrase: string) => `Type ${phrase} to confirm`,
        deletedOn: (when: string) => `Deleted on ${when}.`,
        problem: {
          'unknown-project': 'No store on this deployment names that project.',
          'already-deleted': 'This project is already deleted.',
        } as Record<string, string>,
      },
    },

    /** 31.6 — the second proof, prompted for without losing the action. */
    stepUp: {
      title: 'Confirm this action',
      body: (address: string) =>
        `This changes somebody else’s project. Enter the six-digit code sent to ${address}.`,
      minutes: (n: number) => `The confirmation lasts ${n} minutes and is not extended by use.`,
      code: 'Confirmation code',
      /** The row naming whose verified address the code went to (39.3). */
      operator: 'Operator',
      send: 'Send a code',
      sending: 'Sending…',
      resend: 'Send another code',
      confirm: 'Confirm',
      confirming: 'Confirming…',
      cancel: 'Cancel',
      /** One sentence for every failure, as the sign-in path already does. */
      bad: 'That code is not valid. Request a new one.',
      unavailable:
        'This server cannot send a confirmation code, so this action is unavailable here.',
      /** Said after a successful retry, so the operator knows it went through. */
      done: 'Confirmed.',
    },

    /** 31.7 — the first write in the phase, and the mildest. */
    invites: {
      title: 'Invitations',
      hint: 'What this project has offered. Works even when its ACL is the thing that is broken.',
      projectId: 'Project id',
      load: 'Load',
      loading: 'Loading…',
      none: 'This project has offered no invitations.',
      revoke: 'Revoke',
      revoking: 'Revoking…',
      revoked: 'Invitation revoked.',
      resend: 'Resend',
      resending: 'Sending…',
      resent: 'Invitation sent again.',
      /** Delivery is reported rather than assumed — 18.2's rule, unchanged. */
      delivery: {
        sent: 'Delivered to the provider.',
        failed: 'The message was not sent.',
        unavailable: 'No mail backend on this deployment — nothing was sent.',
      } as Record<string, string>,
      /**
       * Why an expired invitation has no Resend here, while the project's own
       * members do. Stated on screen because it looks like a missing feature.
       */
      expiredNoResend:
        'Expired. An administrator cannot resend from outside the project — that would extend a lapsed grant. Revoke it and ask its sender to invite again.',
      checkAddress: 'Address to check',
      /** The admin-side half of the 409 an inviter got. */
      claim: {
        title: 'Who claims this address',
        none: 'No store claims this address is a member. An invitation to it would not be refused.',
        refused: 'An invitation to this address would be refused as already a member.',
        postgres: (role: string) => `Postgres ACL: ${role}`,
        room: (role: string) => `Realtime room ACL: ${role}`,
        absent: 'does not name it',
      },
    },

    /** 31.8 — nothing is applied that was not first shown. */
    recovery: {
      title: 'Membership recovery',
      hint: 'Plan the diff, read it, then apply it. The apply is refused if anything moved in between.',
      projectId: 'Project id',
      intent: 'What to do',
      address: 'Address',
      role: 'Role',
      plan: 'Plan it',
      planning: 'Planning…',
      apply: 'Apply this plan',
      applying: 'Applying…',
      applied: 'Applied.',
      replan: 'Plan it again',
      kinds: {
        reconcile: 'Reconcile the two stores',
        remove: 'Remove a member',
        'set-role': 'Change a role',
        reset: 'Reset to owner only',
      } as Record<string, string>,
      /** Said before the plan is even computed, for the blunt instrument. */
      kindHint: {
        reconcile:
          'Converge Postgres and the realtime room. You choose the winning side for every address they disagree about.',
        remove: 'Take one address out of both stores, in one plan.',
        'set-role': 'Change one address’s role in both stores.',
        reset:
          'The most destructive action here: every collaborator except the owner loses access and has to be invited again.',
      } as Record<string, string>,
      columns: {
        postgres: 'Postgres',
        room: 'Room',
        next: 'After',
      },
      /** '—' means "this store does not name them", never "no role". */
      absent: '—',
      removedNone: 'Nobody loses access.',
      removed: (emails: string[]) =>
        `${emails.length} ${emails.length === 1 ? 'person loses' : 'people lose'} access: ${emails.join(', ')}`,
      winner: (email: string) => `Winning side for ${email}`,
      keepPostgres: 'Postgres',
      keepRoom: 'Room',
      /** Why a plan cannot be applied — one sentence each, no diff beside it. */
      problem: {
        'no-owner':
          'This would leave the stored ACL with no owner, which is the original bug. Refused.',
        'no-owner-to-keep': 'Neither store names an owner, so there is nothing to reset to.',
        'unknown-address': 'Neither store names that address.',
        'no-membership': 'Neither store holds a membership for this project.',
      } as Record<string, string>,
      /** The apply reports which stores it reached. */
      wroteBoth: 'Written to Postgres and to the realtime room.',
      wrotePostgres:
        'Written to Postgres. This deployment has no realtime backend, so there was no room to write.',
    },

    /** 31.9 — the ACL is right about the address and wrong about the person. */
    identity: {
      title: 'Identity diagnostics',
      hint: 'An address or a user id, and every account it reaches. Rewriting an ACL cannot fix what is wrong here.',
      query: 'Address or user id',
      look: 'Diagnose',
      looking: 'Reading…',
      userRow: (id: string) => `User row ${id}`,
      identities: 'Ways of signing in',
      bindings: 'Memberships bound to this row',
      noBindings: 'No membership points at this row.',
      sessions: (n: number) => `${n} live ${n === 1 ? 'session' : 'sessions'}`,
      verified: 'verified',
      unverified: 'not verified — resolves to nobody',
      placeholder: 'placeholder — no provider subject recorded',
      /** Stated as findings rather than left for the reader to notice. */
      findings: {
        'multiple-user-rows':
          'This address reaches more than one account. That is the finding: two sign-in routes produced two user rows, and only one of them is the person signing in.',
        'unverified-only':
          'Every identity carrying this address is unverified, so it resolves to nobody.',
        'no-user-row': 'No identity anywhere carries this.',
        'stale-binding':
          'A membership points at a user row that no longer holds the address its slot was opened with.',
      } as Record<string, string>,
      /** The unlink. */
      unlink: 'Force unlink',
      unlinkPlan: 'Plan the unlink',
      unlinkPlanning: 'Planning…',
      unlinkApply: 'Apply this unlink',
      unlinkApplying: 'Unlinking…',
      unlinkDone: 'Identity detached.',
      /** Said before the apply, because it is what the operator is buying. */
      unlinkEffect:
        'Detaches one way of signing in. No account, project, membership or content is removed.',
      clears: (n: number) =>
        `${n} membership ${n === 1 ? 'pointer' : 'pointers'} will be cleared. The ACL keeps its addresses and roles.`,
      endsSessions: (n: number) =>
        `${n} live ${n === 1 ? 'session ends' : 'sessions end'} — a session holding the old resolution is the bug continuing.`,
      problem: {
        'unknown-identity': 'That account no longer holds this identity.',
        'last-verified-identity':
          'This is the last verified way into the account. Detaching it would lock its owner out of their own work, so it is refused.',
      } as Record<string, string>,
    },

    /** 31.4 — one project, from every store that claims to know it. */
    inspect: {
      title: 'Project Inspector',
      /** Said on the screen, because it is the property that makes it safe. */
      hint: 'What each store holds, side by side. Nothing here repairs anything.',
      projectId: 'Project id',
      look: 'Inspect',
      looking: 'Reading…',
      readAt: (when: string) => `read at ${when}`,
      postgres: 'Postgres ACL',
      room: 'Realtime room ACL',
      invitations: 'Invitations',
      owner: 'Owner',
      /** The original bug's fingerprint, named rather than left to be noticed. */
      noOwner: 'no owner in this store',
      /**
       * Three different facts, three different sentences. Collapsing them is
       * exactly what hid the bug this phase is about.
       */
      state: {
        unconfigured: 'This deployment has no realtime backend, so there is no room ACL.',
        absent: 'This store holds no record for this project.',
        empty: 'A record exists here and names nobody.',
        present: (n: number) => `${n} ${n === 1 ? 'address' : 'addresses'}`,
      },
      bound: (userId: string) => `bound to ${userId}`,
      unbound: 'unclaimed — still answers to the address',
      resolves: (userId: string) => `address resolves to ${userId}`,
      resolvesToNobody: 'no user row holds this address',
      noInvitations: 'This project has never offered an invitation.',
      invitedBy: (name: string) => `invited by ${name}`,
      expires: (when: string) => `expires ${when}`,
      /** The row lags the clock; both values are shown, and this is the row's. */
      stored: (status: string) => `stored as ${status}`,
      status: {
        pending: 'Pending',
        accepted: 'Accepted',
        declined: 'Declined',
        revoked: 'Revoked',
        expired: 'Expired',
      } as Record<InviteStatus, string>,
      notFound: 'No project by that id is known to any store.',
    },

    /** 31.5 — which projects to suspect, rather than one you already do. */
    report: {
      title: 'Discrepancy report',
      hint: 'A verdict per project, from the ACL store and the audit trail. Nothing here repairs anything.',
      run: 'Run the report',
      running: 'Scanning…',
      /** Never "every project": the sweep is bounded, and says so. */
      scanned: (n: number) => `${n} ${n === 1 ? 'project' : 'projects'} scanned`,
      alsoInspect: 'Ids to include, comma separated',
      healthy: 'Nothing to do',
      /** The count line an operator scans before reading a single row. */
      damaged: (n: number) => `${n} ${n === 1 ? 'finding' : 'findings'}`,
      none: 'No project in this sweep needs anything doing.',
      healsIn: (count: number, hours: number) =>
        `healed ${count} times in the last ${hours}h`,
      conflictOn: (email: string) => `disagreement about ${email}`,
      /** '—' reads as "this store does not name them at all". */
      absentRole: '—',
      verdict: {
        converged: 'Converged',
        'partial-postgres': 'Partial Postgres ACL',
        'postgres-only': 'Postgres only',
        'room-only': 'Room only',
        divergent: 'Divergent',
        'repeatedly-healed': 'Repeatedly healed',
      } as Record<string, string>,
      /** Each class carries what to do about it, or says there is nothing. */
      advice: {
        converged: 'The stores agree. Nothing to do.',
        'partial-postgres':
          'A stored ACL with no owner — the original bug’s fingerprint. Opening the project repairs it automatically; check the report again afterwards.',
        'postgres-only':
          'Normal. This project has never opened a realtime session, so there is no room ACL to disagree with.',
        'room-only':
          'The membership exists only in the realtime room. Reconcile it into Postgres before anything else writes a partial ACL.',
        divergent:
          'Both stores are populated and disagree. No existing code path repairs this: the merge would resolve it silently in favour of one side, so choose the winner deliberately.',
        'repeatedly-healed':
          'The repair keeps running, which means something keeps re-breaking this project. Find the writer before reconciling again.',
      } as Record<string, string>,
    },
  },

  roles: {
    owner: 'Owner',
    admin: 'Project admin',
    editor: 'Editor',
    commenter: 'Commenter',
    viewer: 'Viewer',
  } as Record<CollabRole, string>,

  roleDesc: {
    owner: 'Full access — delete project, transfer ownership, manage everything',
    admin: 'Manage files and members (except the owner), edit all content',
    editor: 'Create, edit and delete boards, docs, sheets, presentations and code',
    commenter: 'View everything, add comments, resolve own comments',
    viewer: 'Read-only access',
  } as Record<CollabRole, string>,

  share: {
    title: (name: string) => `Share “${name}”`,
    subtitle: (role: string, members: number, pending: number) =>
      `You are ${role} · ${members} member${members !== 1 ? 's' : ''}${
        pending ? ` · ${pending} pending` : ''
      }`,
    tabMembers: 'Members',
    tabSettings: 'Settings',
    close: 'Close share dialog',
    bannerRealtime: 'Live for everyone',
    bannerScope: (scope: string) => `Collaboration reaches ${scope}`,
    // invite composer
    invitePlaceholder: 'Invite by email…',
    inviteeEmail: 'Invitee email',
    inviteeRole: 'Role for the invitee',
    invite: 'Invite',
    cannotManage: 'Your role can’t manage members.',
    invalidEmail: 'Invalid email address',
    inviteCreated: (email: string) => `Invite created for ${email}`,
    inviteCreatedBody:
      'Link copied — send it yourself. It works wherever this project’s data is reachable (same browser, or same Drive).',
    inviteEmailed: (email: string) => `Invitation e-mailed to ${email}`,
    inviteEmailedBody: 'The link is on your clipboard too, if you would rather send it yourself.',
    inviteMailFailed: 'The invitation exists, but the e-mail was not sent',
    inviteMailFailedBody: 'The link is copied — send it yourself, or try resending later.',
    inviteNotReserved: 'The invitation exists, but the server did not reserve their access',
    inviteNotReservedBody: (error: string) =>
      `${error} Until it does, they will open the project and the realtime backend will refuse them.`,
    inviteNoServerRecord: 'This project is not shared on the server yet',
    inviteNoServerRecordBody:
      'An invitation sent from here would exist in this browser only — no e-mail, and a link nobody else can open. Open the project once with collaboration connected, then invite.',
    // member row
    you: '(you)',
    activeAgo: (ago: string) => `active ${ago}`,
    roleForAria: (name: string) => `Role for ${name}`,
    removeAria: (name: string) => `Remove ${name}`,
    removeFromProject: 'Remove from project',
    removeTitle: (name: string) => `Remove ${name}?`,
    removeBody: 'They lose access to this project. Their comments and activity are kept.',
    remove: 'Remove',
    transferTitleFor: (name: string) => `Transfer ownership to ${name}`,
    transferToMember: 'Transfer ownership to this member',
    transferTitle: 'Transfer ownership?',
    transferBody: (name: string) =>
      `${name} becomes the owner; you become an admin. This cannot be undone by you.`,
    transfer: 'Transfer',
    // invite row
    pending: 'pending',
    invitedLine: (role: string, ago: string, resent: string | null) =>
      `${role} · invited ${ago}${resent ? ` · resent ${resent}` : ''}`,
    copyLink: 'Copy invite link',
    copiedTitle: 'Invite link copied',
    copiedBody: 'Send it to the person you invited.',
    noLinkTitle: 'No link on this device',
    noLinkBody:
      'The server keeps only a fingerprint of the link, so it exists on the device that created it and nowhere else. Resend the invitation to mint a fresh one.',
    resendFailed: 'The invitation could not be resent.',
    resendTitle: 'Resend (mints a new link; the previous one stops working)',
    resendAria: 'Resend invite',
    revoke: 'Revoke invite',
    revokeAria: (email: string) => `Revoke the invitation sent to ${email}`,
    revokedTitle: 'Invitation revoked',
    revokedBody: (email: string) =>
      `The link sent to ${email} no longer opens anything.`,
    revokeFailed: 'The invitation was not revoked',
    revokeHalfDone: 'Revoked here, not on the server',
    revokeHalfDoneBody: (email: string, reason: string) =>
      `The invitation is withdrawn, but ${email} still holds a reserved role on the server. ${reason}`,
    // the mark on an avatar — scoped to the project, because the role is
    adminMark: (role: string, project: string) =>
      `${role} of “${project}” — can manage members and invitations`,
    adminMarkMine: (role: string, project: string) =>
      `You are ${role} of “${project}” — you can manage members and invitations`,
    // what the server enforces, as opposed to what this device believes
    serverTitle: 'What the server enforces',
    serverBody:
      'The list above is this device’s. The realtime token is minted from this one, so where they disagree, this is what actually decides.',
    serverRefresh: 'Re-read from the server',
    serverNoRooms:
      'This project has no realtime rooms yet. Its owner creates them by opening the project once with realtime connected; until then nobody is enforced and nobody is refused.',
    serverDeniedTitle: 'The server does not recognise you here',
    serverEmpty: 'The server lists nobody for this project.',
    serverBound: 'claimed',
    serverBoundWhy:
      'This address has been proved by whoever signed in with it, and the slot now answers only to them.',
    serverUnbound: 'reserved',
    serverUnboundWhy: 'Reserved for this address; nobody has signed in and claimed it yet.',
    serverOnly: 'not in your list',
    serverMissingTitle: 'In your list, not on the server',
    serverMissingBody:
      'These people see the project and can edit it on their own device, and every realtime write they make is refused. Reserving the address is what makes the grant real.',
    serverReserve: 'Reserve on the server',
    serverReserved: (email: string) => `${email} now has access on the server too.`,
    serverReserveFailed: 'The server refused the reservation',
    // members footer note
    footerNote:
      'An invitation can only be accepted by the address it was sent to. To see the app as another role without a second person, use “Preview as role” in Settings.',
    // settings tab
    previewAsRole: 'Preview as role',
    previewAsRoleBody:
      'See the project the way a member with a different role sees it — read-only boards, hidden actions, comment-only access. Owner only; affects only you.',
    ownerMe: 'Owner (me)',
    transport: 'Collaboration transport',
    transportBody: 'Lattice never fakes realtime. What each available transport really delivers:',
    active: 'active',
    /** a transport this build has, that is not carrying anything right now (#779) */
    notRunning: 'not running',
    realtimeNotConfigured: 'Realtime across devices: not available here',
    realtimeNotConfiguredBody:
      'Tabs of this browser already edit together; other devices sync through Google Drive. Realtime across devices is switched on by whoever runs this installation of Lattice.',
    publicLinks: 'Public links',
    publicLinksBody:
      'Sharing with people is role-based and server-enforced: invite them above and the realtime backend rejects anything their role does not allow. Truly public no-login links need an anonymous read-only viewer, which is not built yet — until then, share a copy instead: documents export to HTML/PDF/DOCX, presentations to PDF/PPTX, and the whole vault to a .lattice.json file. Nothing is ever exposed publicly by default.',
    rolesHeading: 'Roles',
  },

  /**
   * Mode toolbars (Phase 11.1). Every entry names something the product can
   * already do — the audit rule is that a toolbar never advertises a tool
   * that does not exist, so this catalogue stays deliberately short.
   */
  toolbar: {
    groups: {
      select: 'Selection tools',
      create: 'Creation tools',
      history: 'History',
      annotate: 'Annotation tools',
      integrate: 'Import and export',
    },
    photo: {
      label: 'Photo tools',
      select: 'Select',
      selectTip: 'Select tool',
      pan: 'Pan',
      panTip: 'Pan tool, or hold Space',
      addCamera: 'Add camera',
      addLight: 'Add light source',
      addPerson: 'Add person',
      addProp: 'Add generic prop',
      undo: 'Undo',
      redo: 'Redo',
      importScene: 'Import scene JSON',
      exportScene: 'Export scene as JSON',
      ai: 'AI assistant',
      aiTip: 'AI set designer',
    },
    /** The four-mode bar (the frames' "Lattice Toolbar"): one bar, four families of tools. */
    bar: {
      modes: 'Toolbar modes',
      mode: { board: 'Board', document: 'Document', ai: 'AI' } as Record<'board' | 'document' | 'ai', string>,
      /** a mode's button is named for the mode, so it never shares a name with a tool (the Document tool) */
      modeLabel: (name: string) => `${name} mode`,
      quick: 'Quick actions',
      moreActions: 'More actions',
      undo: 'Undo',
      redo: 'Redo',
      versions: 'Versions…',
      findCommand: 'Find command…',
      importFiles: 'Import files…',
      comments: 'Comments',
      addComment: 'Add comment',
      discussions: 'Discussions',
      newSection: 'New section',
      quickDocument: 'Document',
      references: 'References',
      link: 'Link…',
      webPage: 'Web page…',
      traceArtboard: 'Trace artboard…',
      model3d: '3D model…',
      photoScene: 'Photo scene…',
      write: 'Writing',
      insert: 'Insert',
      aiActions: 'AI actions',
      comfy: 'ComfyUI',
      queue: 'Queue',
      storage: 'Remote storage',
      openTools: (name: string) => `Open ${name} tools`,
    },
    board: {
      label: 'Board tools',
      /** the pointer (36.28): the board as it always was, or the hand */
      select: 'Select',
      selectTip: 'Select — drag the empty canvas to move around, Shift and drag to select',
      hand: 'Hand',
      handTip: 'Hand — drag anywhere to move around the board, over cards too',
      openPointerTools: 'Open select and hand tools',
      section: 'Section',
      sectionTip: 'Add section — a labelled group on the board',
      note: 'Note',
      document: 'Document',
      spreadsheet: 'Spreadsheet',
      presentation: 'Presentation',
      code: 'Code',
      image: 'Image',
      video: 'Video',
      threeD: '3D',
      photo: 'Photo',
      link: 'Link',
      webEmbed: 'Web embed',
      import: 'Import',
      comment: 'Comment',
      commentTip: 'Comment — click to pin, drag to comment on an area',
      /** menu triggers are named for what they open, never a bare "More" */
      /** the tools that did not fit on the bar (12.4) */
    moreTools: 'More board tools',
    openCardTools: 'Open card tools',
      openMediaTools: 'Open media, embed & import tools',
      addTool: (tool: string) => `Add ${tool.toLowerCase()}`,
    },
    document: {
      label: 'Document formatting',
      groups: {
        textStyle: 'Text style',
        lists: 'Lists',
        blocks: 'Blocks',
        insert: 'Insert',
      },
      undo: 'Undo',
      redo: 'Redo',
      blockType: 'Block type',
      text: 'Text',
      heading: (level: number) => `Heading ${level}`,
      bold: 'Bold',
      italic: 'Italic',
      underline: 'Underline',
      strike: 'Strikethrough',
      inlineCode: 'Inline code',
      link: 'Link',
      bulletList: 'Bullet list',
      numberedList: 'Numbered list',
      checklist: 'Checklist',
      quote: 'Quote',
      codeBlock: 'Code block',
      callout: 'Callout',
      divider: 'Divider',
      insertTable: 'Insert table',
      insertImage: 'Insert image',
      embedAsset: 'Embed asset',
      table: {
        group: 'Table',
        addRow: 'Add row below',
        addColumn: 'Add column right',
        deleteRow: 'Delete row',
        deleteColumn: 'Delete column',
        headerRow: 'Toggle header row',
        deleteTable: 'Delete table',
      },
      linkPrompt: {
        title: 'Link',
        body: 'Paste a URL, or leave it empty to remove the link.',
        label: 'URL',
        confirm: 'Apply',
      },
    },
    /** Notes are markdown, not rich text: this bar is deliberately tiny. */
    note: {
      label: 'Note actions',
      viewGroup: 'View',
      write: 'Write',
      preview: 'Preview',
      exportMd: 'Export as Markdown',
      promote: 'Promote to document',
      close: 'Close editor',
    },
    sheet: {
      label: 'Cell formatting',
      groups: {
        clipboard: 'Clipboard',
        textStyle: 'Text style',
        colour: 'Colour',
        alignment: 'Alignment',
        format: 'Number format',
        styles: 'Cell styles',
        structure: 'Rows and columns',
        data: 'Data',
      },
      paste: 'Paste',
      cut: 'Cut',
      copy: 'Copy',
      undo: 'Undo',
      redo: 'Redo',
      bold: 'Bold',
      italic: 'Italic',
      underline: 'Underline',
      fontFamily: 'Font',
      fonts: {
        default: 'Default',
        sans: 'Sans',
        serif: 'Serif',
        mono: 'Mono',
      },
      fontSize: 'Font size',
      textColour: 'Text colour',
      fillColour: 'Fill colour',
      pickColour: (what: string) => `${what} — click to pick`,
      clearColour: (what: string) => `Clear ${what.toLowerCase()}`,
      borders: 'Borders',
      borderKinds: {
        placeholder: 'Borders…',
        all: 'All borders',
        outline: 'Outline',
        none: 'No border',
      },
      alignLeft: 'Align left',
      alignCenter: 'Align centre',
      alignRight: 'Align right',
      alignTop: 'Align top',
      alignMiddle: 'Align middle',
      alignBottom: 'Align bottom',
      wrap: 'Wrap text',
      numberFormat: 'Number format',
      /** every NumFmt needs a label here — the select is typed off this map */
      formats: {
        general: 'General',
        number: 'Number 1,234.56',
        integer: 'Integer 1,235',
        percent: 'Percent 12.3%',
        currency: 'Currency €',
        date: 'Date',
        time: 'Time',
        datetime: 'Date-time',
      },
      thousands: 'Thousands separator',
      increaseDecimals: 'Increase decimals',
      decreaseDecimals: 'Decrease decimals',
      decimalsNow: (n: number) => `${n} decimal place${n === 1 ? '' : 's'} now`,
      cellStyle: 'Cell style',
      cellStylePlaceholder: 'Cell styles…',
      cellStyles: {
        normal: 'Normal',
        good: 'Good',
        bad: 'Bad',
        neutral: 'Neutral',
        heading: 'Heading',
      },
      insertRow: 'Insert row',
      insertRows: (n: number) => `Insert ${n} rows above`,
      insertRowOne: 'Insert 1 row above',
      deleteRow: 'Delete row',
      deleteRowOne: (row: number) => `Delete row ${row}`,
      deleteRowsRange: (from: number, to: number) => `Delete rows ${from}–${to}`,
      insertCol: 'Insert column',
      insertCols: (n: number) => `Insert ${n} columns left`,
      insertColOne: 'Insert 1 column left',
      deleteCol: 'Delete column',
      deleteColsSelected: 'Delete the selected columns',
      sortAsc: 'Sort ascending',
      sortAscTip:
        'Sort ascending by the active column — the whole table when one cell is selected',
      sortDesc: 'Sort descending',
      sortDescTip: 'Sort descending by the active column',
      dedupe: 'Remove duplicate rows',
      dedupeDone: (n: number) => `Removed ${n} duplicate row${n === 1 ? '' : 's'}`,
      dedupeNone: 'No duplicates found',
      dedupeNoneDetail: 'Every row in the range is unique.',
      findReplace: 'Find & replace',
      find: 'Find',
      replaceWith: 'Replace with',
      matchCase: 'Match case',
      replaceAll: 'Replace all',
      close: 'Close',
      replaced: (n: number) => `Replaced in ${n} cell${n === 1 ? '' : 's'}`,
      nothingToReplace: 'Nothing to replace',
      noMatch: (find: string) => `No cell matched “${find}”.`,
    },
    /**
     * Code has no toolbar and this phase does not invent one — it has a tab
     * strip and a file header, and these are their strings.
     */
    code: {
      tabs: 'Open code files',
      closeTab: (file: string) => `Close ${file}`,
      closeWorkspace: 'Close code workspace',
      fileName: 'File name',
      fileNamePlaceholder: 'filename',
      language: 'Language',
      lines: (n: number) => `${n} lines`,
      editor: 'Code editor',
      /** The status line under the editor (37.18): its keys, and where the file is linked. */
      status: 'Ctrl+F find · Ctrl+H replace · edits auto-save to the vault',
      notLinked: 'not linked',
      linked: (repo: string, branch: string) => `${repo} · ${branch}`,
      linkedOffline: (repo: string, branch: string) => `${repo} · ${branch} (offline)`,
      linkedTitle: (repo: string, branch: string) => `Linked to ${repo} (branch ${branch})`,
      linkedOfflineTitle: (repo: string, branch: string) =>
        `Linked to ${repo} (branch ${branch}) — GitHub not connected in this session`,
      notLinkedTitle: 'No GitHub repository linked — open the GitHub dialog from the profile menu',
    },
  },

  /** The open-entity tab strip (Phase 11.3) */
  tabs: {
    strip: 'Open in this project',
    empty: 'Nothing open yet',
    close: (name: string) => `Close ${name}`,
    next: 'Next tab',
    previous: 'Previous tab',
    closeCurrent: 'Close the current tab',
    /** A Trace drawing's tab before the drawings have been read (37.23). */
    drawing: 'Drawing',
    /** A Forge image's tab before the images have been read (28.1). */
    image: 'Image',
    /** A 3D scene's tab before the documents have been read (28.16.2). */
    scene: 'Scene',
    /** A Folio publication's tab before the documents have been read (29.1). */
    layout: 'Publication',
    /** A Flux project's tab before the documents have been read (30.1). */
    film: 'Film',
    /** A product's tab before the documents have been read (28.18). */
    product: 'Product',
    /** A tab's menu, and its groups as Chrome has them (37.25). */
    menu: 'Tab options',
    newGroup: 'Add tab to new group',
    toGroup: 'Add tab to group',
    leaveGroup: 'Remove from group',
    moveLeft: 'Move tab left',
    moveRight: 'Move tab right',
    atStart: 'It is already first',
    atEnd: 'It is already last',
    closeTab: 'Close tab',
    group: {
      menu: 'Group options',
      unnamed: 'Unnamed group',
      unnamedIn: (color: string) => `Unnamed group (${color.toLowerCase()})`,
      chip: (name: string, count: number) => `${name} — ${count} ${count === 1 ? 'tab' : 'tabs'}`,
      name: 'Group name',
      rename: 'Rename group',
      color: 'Colour',
      colors: {
        grey: 'Grey',
        blue: 'Blue',
        red: 'Red',
        yellow: 'Yellow',
        green: 'Green',
        pink: 'Pink',
        purple: 'Purple',
        cyan: 'Cyan',
        orange: 'Orange',
      },
      collapse: 'Collapse group',
      expand: 'Expand group',
      moveLeft: 'Move group left',
      moveRight: 'Move group right',
      atStart: 'It is already first',
      atEnd: 'It is already last',
      ungroup: 'Ungroup',
      close: 'Close group',
    },
  },

  /**
   * The shell's side panels — the sidebar and the inspector (Phase 12.2).
   *
   * The verb takes the panel's title instead of being glued to it at the call
   * site: only the catalog knows how a name sits inside a sentence in its own
   * language, down to whether it is lowercased at all.
   */
  panel: {
    navigation: 'Navigation',
    inspector: 'Inspector',
    show: (title: string) => `Show ${title.toLowerCase()}`,
    hide: (title: string) => `Hide ${title.toLowerCase()}`,
    resize: (title: string) => `Resize ${title.toLowerCase()}`,
  },

  /** Home — the surface shown when no project is open (Phase 11.2) */
  dashboard: {
    title: 'Home',
    /**
     * Time-of-day rather than "welcome back": it carries information (it
     * tells you the app knows what time it is where you are) and it avoids
     * having to guess at anyone's grammatical gender in translation.
     */
    greeting: (name: string) => {
      const hour = new Date().getHours()
      const part = hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening'
      return name ? `${part}, ${name}` : part
    },
    overview: 'Workspace at a glance',
    boards: 'Boards',
    files: 'Files',
    /** Not the whole vault's size, which is the sidebar's: what was brought in. */
    storage: 'Imported files',
    nothingStored: '0 KB',
    localOnly: 'Local vault — nothing leaves this browser',
    syncedAgo: (when: string) => `Cloud vault — synced ${when}`,
    syncPending: 'Cloud vault — not synced yet',
    boardCount: (n: number) => `${n} ${n === 1 ? 'board' : 'boards'}`,
    fileCount: (n: number) => `${n} ${n === 1 ? 'file' : 'files'}`,
    inWorkspace: (workspace: string) => `in ${workspace}`,
    newProject: 'New project',
    search: 'Search',
    searchHint: 'Search files, boards and projects',
    recent: 'Recent',
    starred: 'Starred',
    projects: 'Projects',
    archived: 'Archived',
    recentFiles: 'Recent files',
    openRecent: (title: string, project: string) => `Open ${title} in ${project}`,
    openProject: (name: string) => `Open project ${name}`,
    updated: (when: string) => `Updated ${when}`,
    starredBadge: 'Starred',
    archivedBadge: 'Archived',
    noDescription: 'No description',
    emptyTitle: 'No projects in this workspace yet',
    emptyBody: 'A project holds its own boards, notes, documents and files.',
    workspaces: 'Workspaces',
    projectCount: (n: number) => `${n} ${n === 1 ? 'project' : 'projects'}`,
  },
  /**
   * The account index (24.9) — the tree the server owns.
   *
   * Every string here is careful about the same distinction the module is:
   * a project that exists and is not on this device is not a project that is
   * missing, and the row says which.
   */
  accountIndex: {
    title: 'Not on this device yet',
    why: 'Your account has these, and this browser has not fetched them. Opening one brings it here.',
    rowHint: 'Open to bring it to this device',
    /**
     * The `unverified` case, said plainly.
     *
     * No membership covers the project, so the only device that can hand it
     * over is one that already holds it. Promising "open to bring it here"
     * about a project that has never been shared would be a promise the
     * fetch cannot keep.
     */
    rowHintLocalOnly: 'Never shared — only a device that holds it can send it',
    fetching: 'Fetching…',
    notLocal: 'Not local',
    unnamed: 'Untitled project',
    openFailed: 'That project could not be brought here',
  },
  /**
   * The workspace switcher and its management surface (24.6, 24.7).
   *
   * Every destructive line here states a consequence in a COUNT rather than
   * an adjective: "its 12 projects move to Personal" is checkable, "this
   * cannot be undone" on an action that can be is not.
   */
  workspaceMenu: {
    rename: 'Rename',
    changeIcon: 'Change icon',
    manageOne: 'Manage…',
    archive: 'Archive',
    unarchive: 'Unarchive',
    delete: 'Delete workspace',
    new: 'New workspace',
    manage: 'Manage workspaces…',
    personalWhy: 'The personal workspace stays: it is where a deleted workspace’s projects go.',
    lastWhy: 'This is the only workspace besides Personal.',
    createTitle: 'New workspace',
    editTitle: 'Workspace',
    name: 'Name',
    icon: 'Icon',
    /** What each of the twelve drawn icons is called (37.20), for the dialog's radio buttons. */
    icons: {
      home: 'Home',
      building: 'Building',
      graduation: 'Graduation cap',
      briefcase: 'Briefcase',
      compass: 'Compass',
      tools: 'Tools',
      globe: 'Globe',
      cinema: 'Clapperboard',
      puzzle: 'Puzzle',
      lightning: 'Lightning',
      leaf: 'Leaf',
      telescope: 'Telescope',
      archive: 'Archive box',
      folder: 'Folder',
      rocket: 'Rocket',
      bulb: 'Light bulb',
      palette: 'Palette',
      books: 'Books',
      flask: 'Flask',
      crane: 'Building site',
      target: 'Target',
      sprout: 'Sprout',
      microscope: 'Microscope',
      pencil: 'Pencil',
    },
    defaultName: 'New workspace',
    create: 'Create workspace',
    save: 'Save',
    confirmArchiveTitle: (name: string) => `Archive “${name}”?`,
    confirmArchiveBody: (n: number) =>
      `It stops appearing in the switcher, and its ${n} ${n === 1 ? 'project stays' : 'projects stay'} exactly where they are. Unarchiving brings it back.`,
    confirmDeleteTitle: (name: string) => `Delete “${name}”?`,
    confirmDeleteBody: (n: number) =>
      `Nothing is lost: its ${n} ${n === 1 ? 'project moves' : 'projects move'} to the personal workspace. The workspace itself is removed.`,
  },
  /** Manage workspaces (24.7) — the surface behind the switcher's last item. */
  workspaceManager: {
    title: 'Workspaces',
    subtitle: 'What each one holds, who can reach it, and the way out.',
    close: 'Close',
    listLabel: 'Your workspaces',
    people: 'People with access',
    peopleWhy:
      'Membership in Lattice is per project, not per workspace: this is everyone who can reach at least one project in here, gathered from those projects. It is not a workspace roster, and adding someone to it is done from a project’s Share dialog.',
    noPeople: 'Nobody outside this account can reach a project in here.',
    viaProjects: (n: number) => `in ${n} ${n === 1 ? 'project' : 'projects'}`,
    projects: 'Projects',
    projectsWhy:
      'Live projects only. A project in the trash is not in the workspace any more, and counting it here would disagree with every list that shows it.',
    storage: 'Storage',
    storageWhy: 'Measured from this vault’s assets, the same figure the storage panel reports.',
    storageUnknown: 'not measured yet',
    cloudSync: 'Cloud sync',
    connected: 'Connected',
    notConnected: 'Not connected',
    syncWhy: 'This reports the connection, not the intention: the vault mirrors as a whole.',
    personal: 'Personal',
    archived: 'Archived',
    invite: 'Invite',
    inviteWhy: 'Invitations are issued per project, from that project’s Share dialog.',
    leave: 'Leave workspace',
    leaveWhy:
      'Leaving is not built: the projects you own in here would be left with no owner, and silently orphaning them is the one answer that is not defensible. Transfer ownership from each project’s Share dialog first — the phase that makes workspace membership a real model will make this a single action.',
    empty: 'No projects in this workspace yet.',
  },
  /**
   * The project menu (24.3). One list, three surfaces — the card, the list
   * row and the navigation's project entries — so the labels live here rather
   * than in any of them.
   */
  projectMenu: {
    label: (name: string) => `Actions for ${name}`,
    more: (name: string) => `More actions for ${name}`,
    open: 'Open',
    openInNewWindow: 'Open in new window',
    star: 'Star',
    unstar: 'Unstar',
    rename: 'Rename',
    renameLabel: (name: string) => `Rename ${name}`,
    duplicate: 'Duplicate',
    move: 'Move to workspace',
    moveNowhere: 'There is nowhere else to move it to.',
    alreadyHere: 'Already here',
    share: 'Share…',
    copyLink: 'Copy project link',
    linkCopied: 'Project link copied',
    archive: 'Archive',
    unarchive: 'Unarchive',
    trash: 'Move to trash',
    undo: 'Undo',
    readOnly: (role: string) =>
      `Your role in this project is ${role}, which cannot make this change.`,
    copySuffix: (name: string) => `${name} copy`,
    duplicating: 'Duplicating…',
    duplicateFailed: 'That project could not be duplicated',
  },
  /**
   * The New project dialog (24.1) — the strings of a decision, not of a record.
   *
   * `defaultName` is the placeholder AND the fallback, deliberately the same
   * word: what the field shows you is what you get if you press Create without
   * typing, so the dialog never has to explain the rule.
   */
  newProject: {
    title: 'New project',
    name: 'Name',
    defaultName: 'New project',
    workspace: 'Workspace',
    workspaceWhy: 'Where it is created. This is the only moment the answer is free.',
    description: 'Description',
    descriptionHint: 'Optional — shown on the project’s card',
    icon: 'Icon',
    color: 'Colour',
    customise: 'Customise',
    customiseWhat: 'description, icon and colour',
    storage: 'Storage',
    storageInUse: '· in use',
    storageLocal: 'Local vault',
    storageLocalWhy: 'Kept in this browser. Nothing leaves this device.',
    storageLocalOff:
      'Not available while Drive sync is on: the vault is mirrored as a whole, not project by project.',
    storageDrive: 'Google Drive',
    storageDriveWhy: 'Mirrored to the Lattice folder on your Drive, like everything else in this vault.',
    storageDriveOff: 'Drive is not connected. Connect it in settings and every project here is mirrored.',
    close: 'Close',
    cancel: 'Cancel',
    create: 'Create project',
  },
  /**
   * The dashboard's six destinations (13.1, built in 15.1).
   *
   * `description` is the question each destination answers, straight from the
   * IA table — it is what the surface is *for*, and it stays true whether or not
   * the surface can be filled yet. What each one is allowed to SAY when it
   * cannot be filled lives in `honest` below.
   */
  destinations: {
    navLabel: 'Dashboard',
    workspaceLabel: 'Active workspace',
    /** The switcher's trigger carries the current answer, not just its topic. */
    workspaceTrigger: (name: string) => `Active workspace: ${name}`,
    projectCount: (n: number) => `${n} ${n === 1 ? 'project' : 'projects'}`,
    title: {
      home: 'Home',
      recents: 'Recents',
      starred: 'Starred',
      shared: 'Shared with me',
      invites: 'Invites',
      trash: 'Trash',
    },
    /**
     * What a badge's number counts (24.5).
     *
     * A function per destination rather than one generic "n items", because
     * the whole value of the badge is the promise it makes: *pending* is what
     * makes an invitation count actionable, and a screen reader hearing "2"
     * beside "Invitations" learns nothing the sighted reader does not already
     * have from the label.
     */
    badge: {
      shared: (n: number) => `${n} shared with you`,
      invites: (n: number) => `${n} pending`,
      trash: (n: number) => `${n} ${n === 1 ? 'item' : 'items'} in the trash`,
    },
    description: {
      home: 'What is in this workspace, and what you touched last.',
      recents: 'What you have opened, newest first.',
      starred: 'What you pinned, and where it is.',
      shared: 'What someone else has given you access to.',
      invites: 'Who is asking, and what you would be agreeing to.',
      trash: 'What you deleted, and how long you have.',
    },
  },
  /**
   * The three sections that cannot be complete before the server (13.3, 15.5).
   *
   * Every `why…` string names **the constraint, not the schedule**: "needs the
   * server planned for phase 18" is a fact about the product, "coming soon" is
   * a promise nobody is holding. And none of them says a section is empty —
   * that is the false negative the whole rule exists to prevent.
   */
  honest: {
    shared: {
      intro:
        'Access is granted per project, never workspace-wide: being in someone’s workspace does not give you their other projects.',
      scopeBrowser: 'This browser',
      scopeDrive: 'This Google Drive',
      scopeBrowserWhy: 'Shared inside this browser profile — visible on this device only.',
      scopeDriveWhy: 'Reaching you through the owner’s Google Drive folder.',
      unknownOwner: 'Owner not recorded',
      notHereYet: 'Shared with you',
      /** The row's own subtitle before its name has arrived. */
      notHereYetHint: 'Open to bring it to this device',
      fetching: 'Preparing…',
      fetchingHint: 'Fetching this project from the people who have it',
      openShared: 'Open this shared project',
      retry: 'Try again',
      remove: 'Remove from this device',
      failed: {
        'not-a-member': 'The server no longer lists you as a member of this project.',
        unreachable: 'Could not reach the server to check your access. Try again.',
        'no-realtime':
          'This build has no realtime backend, so a project can only be opened on a device that already holds it.',
        timeout:
          'No one online has a copy to send. Ask someone with access to open it once, then try again.',
        refused:
          'The realtime backend does not recognise you on this project. Ask its owner to re-share it.',
      },
      scopeServer: 'server',
      scopeServerWhy:
        'The server knows you are a member. Opening it joins the project’s realtime rooms and brings a copy to this device.',
      whyPartial:
        'Only projects whose data already reaches this browser can be listed — shared inside this profile, or through a Drive folder you both hold. The full index needs a database and a signed-in session; this deployment has neither.',
      empty: 'No one has shared a project into this browser or this Drive folder.',
      grants: {
        admin: 'Manages members, roles and project settings. Cannot delete the project.',
        editor: 'Creates and edits boards, documents, notes, sheets and code.',
        commenter: 'Reads everything and leaves comments. Cannot change content.',
        viewer: 'Read-only access. Cannot comment or edit.',
      },
      role: (role: string) => `Role: ${role}`,
    },
    invites: {
      received: 'Received',
      sent: 'Sent',
      whyNoInbox:
        'Invitations waiting for you are read from the server, which needs a database and a signed-in session. This deployment has neither, so you learn of an invitation by opening its link.',
      receivedIntro: (addresses: string) =>
        `Invitations waiting for the addresses you have verified: ${addresses}.`,
      receivedEmpty: 'Nothing is waiting for you.',
      loading: 'Looking…',
      invitedBy: (who: string, role: string) => `${who} invited you as ${role}`,
      expires: (when: string) => `expires ${when}`,
      accept: 'Accept',
      decline: 'Decline',
      accepted: 'Invitation accepted',
      answerFailed: 'That invitation could not be answered',
      sentIntro:
        'Invitations you issued, gathered from the projects this device holds. Delivery is manual: copy the link and send it yourself.',
      sentEmpty: 'You haven’t invited anyone from this device yet.',
      copyLink: 'Copy link',
      copied: 'Link copied',
      status: {
        pending: 'Pending',
        accepted: 'Accepted',
        declined: 'Declined',
        revoked: 'Revoked',
        expired: 'Expired',
      },
      /** Said once, so no row implies a delivery the app cannot see. */
      noDeliveryClaim:
        'There is still no e-mail backend, so nothing here says delivered or failed. Expiry is real from phase 18.1: an invitation stops working two weeks after it was sent.',
      invitedTo: (email: string, project: string) => `${email} · ${project}`,
    },
    // `trash.why` was deleted in 34.12 (#415), and independently in 35.1. It
    // described a limitation that 15.6 removed — soft delete shipped, #115 is
    // closed, and the dashboard renders a Trash destination one object away
    // from this — and it had no render site at all, so nothing had ever shown
    // it to be wrong. Copy that nobody renders is copy nobody re-reads;
    // `portalClaims.test.ts` now asserts every `honest.*` group is rendered.
  },
  /**
   * The two personal shelves (15.2). Every sentence with a name in it is a
   * function taking the name — no concatenation at the call site, so Italian
   * can put the pieces in its own order.
   */
  shelves: {
    today: 'Today',
    yesterday: 'Yesterday',
    workspaceFilter: 'Filter by workspace',
    allWorkspaces: 'All workspaces',
    noProject: 'No project',
    noWorkspace: 'No workspace',
    rowMeta: (project: string, workspace: string, when: string) =>
      `${project} · ${workspace} · ${when}`,
    starredMeta: (kind: string, project: string | null, workspace: string) =>
      project ? `${kind} · ${project} · ${workspace}` : `${kind} · ${workspace}`,
    kind: {
      project: 'Project',
      board: 'Board',
      doc: 'Document',
      note: 'Note',
      sheet: 'Spreadsheet',
      present: 'Presentation',
      code: 'Code file',
      asset: 'File',
    },
    recentsNote: (cap: number) =>
      `Written automatically as you open things, kept on this device only, and capped at the last ${cap} entries. It is not a backup and it does not sync — anything you want to keep in reach belongs in Starred.`,
    recentsEmptyTitle: 'Nothing opened yet',
    recentsEmptyBody: 'This list fills itself as you open boards, documents and files.',
    starredEmptyTitle: 'Nothing starred yet',
    starredEmptyBody: 'The star on any row or card pins it here, across every workspace.',
    noResultsBody: 'Choose “All workspaces” to see everything again.',
    selectedCount: (n: number) => `${n} selected`,
    unstarSelected: 'Unstar selected',
  },
  /**
   * The state a section shows instead of content (13.2 §5, 13.3).
   *
   * Every one follows the same shape: **what happened · what is still safe ·
   * what to do next**. A state that cannot name a cause is not ready to ship,
   * which is why `error` says the files are still on disk and `offline` says
   * the local ones still open.
   *
   * `unavailable` is the sixth, and the one the other five cannot express. Its
   * body is supplied by the caller, because the reason is different for every
   * section and naming the constraint is the whole point — "needs the server
   * planned for phase 18" is a fact, "coming soon" is a promise nobody holds.
   */
  states: {
    loading: (what: string) => `Reading ${what}…`,
    errorTitle: (what: string) => `Couldn’t read ${what}`,
    errorBody: 'Nothing has been lost — your files are still on this device. Reloading rebuilds the index.',
    errorAction: 'Reload',
    offlineTitle: 'You’re offline',
    offlineBody: 'What lives on this device still opens. Anything stored elsewhere reappears when the connection does.',
    noResultsTitle: 'Nothing matches these filters',
    noResultsBody: 'No item matches what you have narrowed to.',
    noResultsAction: 'Clear filters',
    unavailableTitle: (what: string) => `${what} isn’t available yet`,
  },
  /**
   * The status bars at the foot of the dashboard's navigation (13.3 shape 1).
   *
   * Two of the three are mostly reserved, and each `…Why` line says which
   * constraint holds it there — never a schedule, and never a number the app
   * could not have measured.
   */
  status: {
    /** 37.19: the card the states sit in, and the opened state's card. */
    title: 'Status',
    usage: 'Usage',
    categories: 'Categories',
    collapse: (state: string) => `Close ${state}`,
    off: 'off',
    runpod: 'RunPod credit',
    apiKey: 'API key',
    balance: 'Balance',
    notSet: 'not set',
    /*
     * RunPod credit. The row was reserved and empty from 13.3, because
     * nothing read RunPod; now an administrator's browser asks the server for
     * what RunPod reports. A dash is a figure RunPod did not send, never zero
     * and never a sum of the others.
     */
    spentToday: 'Spent today',
    spendPerHour: 'Spend per hour',
    perHour: (amount: string) => `${amount}/h`,
    runway: 'Runway',
    runwayLine: (hours: number) =>
      hours < 1 ? 'under 1 h' : hours < 48 ? `about ${Math.round(hours)} h` : `about ${Math.round(hours / 24)} days`,
    runpodRefusedPill: 'refused',
    runpodUnavailablePill: 'unavailable',
    runpodAdminsOnly: 'Only the deployment’s administrators see its RunPod balance.',
    runpodLoading: 'Asking RunPod…',
    runpodFailed: 'The request did not complete. Opening this card tries again.',
    runpodNoKey: 'No RunPod key is set on the server.',
    runpodRefused: 'RunPod turned down the server’s key.',
    runpodDown: 'RunPod did not answer.',
    runpodReadAt: (time: string) => `Read from RunPod at ${time}.`,
    runpodStale: 'The latest request failed; this is the last reading.',
    runpodWhy:
      'A dash is a figure RunPod did not report, not zero. The balance comes from an interface RunPod retires in 2027.',
    system: 'System',
    cpu: 'CPU',
    memory: 'Memory',
    gpu: 'GPU',
    disk: 'Disk',
    network: 'Network',
    systemWhy:
      'The browser can’t read these without a native host, so the row reports nothing rather than a plausible-looking guess.',
    storage: 'Storage',
    // "local" whether or not a mirror exists: this headline is the vault on
    // THIS device, and labelling it "Drive" was the bug
    storageLine: (size: string, synced: boolean) =>
      `${size} · ${synced ? 'local, mirrored' : 'local'}`,
    localVault: 'Local vault',
    assets: 'Assets',
    documents: 'Documents',
    documentsLine: (n: number) => `${n} ${n === 1 ? 'file' : 'files'}`,
    vaultLine: (size: string, files: number) =>
      `${size} · ${files} ${files === 1 ? 'file' : 'files'}`,
    driveMirror: 'Drive mirror',
    driveAccount: 'Google account',
    quotaLine: (used: string, limit: string) => `${used} of ${limit} used`,
    measuring: 'measuring…',
    connected: 'connected',
    notConnected: 'not connected',
    trash: 'Trash',
    trashLine: (size: string, n: number) => `${size} · ${n} held`,
    freeSpace: 'Free space',
    /*
     * The explanations, one per reading rather than one per panel.
     *
     * These were a single paragraph under the Storage rows, and it was the
     * wrong shape twice over: six lines of prose in front of the four numbers
     * somebody opened the panel to read, and one block covering four
     * unrelated facts, so the sentence that answered your question was never
     * the one you were looking at. Split, and behind an info button, each is
     * addressable by the row it belongs to.
     */
    howAria: (subject: string) => `How ${subject} works`,
    composition: 'What is using it',
    documentsAndIndexes: 'Documents and indexes',
    /**
     * A figure, not a sentence.
     *
     * It used to read "5.2 GB of the 5.2 GB this browser allows", which is
     * prose in a column of numbers — too long for the sidebar, and ambiguous
     * about which number is free and which is the ceiling. `freeSpaceWhy`
     * behind the ⓘ already says what the allowance is; the row says how much
     * of it is left, under the label that names it.
     */
    allowance: (free: string, limit: string) => `${free} of ${limit}`,
    allowanceUnknown: 'This browser will not say how much room is left.',
    unmeasured: 'not measured here',
    detailsInSettings: 'Full breakdown in settings',
    thisDevice: 'This device',
    compositionWhy:
      'The bar is the vault itself, not how full the browser is — a few hundred kilobytes against a ten-gigabyte allowance would draw nothing readable. Assets are the only part carrying a byte size of their own; everything else this origin holds, the documents and the indexes over them, is measured together. Deleted items keep their bytes until the purge, so the trash gets its own slice.',
    vaultWhy:
      'What this origin actually occupies on disk, documents included. Assets are counted separately because only they carry a byte size of their own — a document’s cost is whatever its serialised body takes in IndexedDB, and that is visible only in the total.',
    trashWhy:
      'A delete hides the record without moving it, so these bytes are genuinely still occupied. They are left out of the asset figure rather than counted twice, and the space comes back at the purge, not at the delete.',
    freeSpaceWhy:
      'What this browser will still let Lattice use, not what is free on the disk — the disk’s figure is unreadable from a browser and is not guessed at here. Browsers are also allowed to round this to defeat fingerprinting, so read it as a scale rather than as a byte count.',
    driveWhy:
      'Measured on Drive, never derived from the local total. The mirror is normally the bigger of the two: it also holds each project’s metadata and a readable copy of every document.',
  },
  /**
   * Trash (15.6). Every string here is careful about two facts the prototype's
   * own copy is careful about: the space is not free until the purge, and
   * Lattice's trash is not Drive's.
   */
  trash: {
    countLine: (n: number, size: string) =>
      `${n} ${n === 1 ? 'item' : 'items'} · ${size} still occupied until each one’s countdown ends`,
    nothingLine: (days: number) => `Nothing deleted · ${days}-day retention on this device`,
    retentionNote: (days: number) =>
      `Deleted items stay on this device for ${days} days, then Lattice removes them permanently — the countdown on each row is the real remaining time, not a suggestion. Space is only reclaimed after the purge. Anything also held in Google Drive is removed there at the same moment, and never before: emptying this trash is what reaches Drive, not the delete that put it here.`,
    emptyTrash: 'Empty trash',
    deletePermanently: 'Delete permanently',
    emptyTitle: 'Trash is empty',
    emptyBody: (days: number) =>
      `Deleted projects and files wait here for ${days} days before Lattice removes them for good. Nothing is waiting right now.`,
    rowMeta: (kind: string, location: string, when: string, by: string | null) =>
      by ? `${kind} · was in ${location} · deleted ${when} by ${by}` : `${kind} · was in ${location} · deleted ${when}`,
    parentDeleted: 'parent deleted',
    purgingTonight: 'Purging tonight',
    inDays: (n: number) => `in ${n} ${n === 1 ? 'day' : 'days'}`,
    purgeOn: (date: string) => `Permanently removed on ${date}. Restore before then to keep it.`,
    restore: 'Restore',
    restoreToWhy: (location: string) => `Restore to ${location}`,
    restoreToTopWhy:
      'Its project is in the trash too, so this comes back on its own — restore the project to put it back where it was.',
    deleteForever: (name: string) => `Delete ${name} forever`,
    /**
     * The Delete forever contract (24.4).
     *
     * The title names the item and the body names what leaves with it, in
     * counts rather than adjectives — "this project and its contents" is a
     * sentence you can agree to without knowing what you agreed to.
     */
    deleteForeverShort: 'Delete forever',
    cancel: 'Cancel',
    confirm: 'Confirm',
    confirmTitle: (name: string) => `Delete “${name}” permanently?`,
    confirmProjectBody: (n: { boards: number; files: number }) =>
      `This project goes with ${n.boards} ${n.boards === 1 ? 'board' : 'boards'} and ${n.files} ${n.files === 1 ? 'file' : 'files'}. This action cannot be undone.`,
    confirmItemBody: (kind: string) =>
      `This ${kind.toLowerCase()} will be permanently deleted. This action cannot be undone.`,
    confirmDriveToo: 'The copy in your Google Drive folder is removed at the same moment.',
    confirmEmptyTitle: (n: number) =>
      `Delete all ${n} ${n === 1 ? 'item' : 'items'} permanently?`,
    confirmEmptyBody: (n: number, size: string) =>
      `${n} ${n === 1 ? 'item' : 'items'} will be permanently deleted and ${size} reclaimed. This action cannot be undone, and no copy is left on this device.`,
  },
  /** Row and card anatomy — the accessible names actions carry (13.5 §8). */
  cards: {
    openItem: (name: string) => `Open ${name}`,
    select: (name: string) => `Select ${name}`,
    starLabel: (name: string) => `Star ${name}`,
    unstarLabel: (name: string) => `Unstar ${name}`,
    gridView: 'Grid view',
    listView: 'List view',
    membersTitle: (n: number) => `${n} ${n === 1 ? 'member' : 'members'} with access`,
    /** Sync scope on a card — the vault's, stated rather than implied. */
    syncLocal: 'Local',
    syncDrive: 'Drive',
    syncLocalWhy: 'This vault stays in this browser — nothing is uploaded.',
    syncDriveWhy: 'This vault is mirrored to your Google Drive folder.',
  },
  /**
   * What `announce()` says (13.5 §5). Functions, never concatenated at the call
   * site — an announcement is a sentence, and sentences do not survive being
   * glued together across locales.
   */
  announcements: {
    starred: (name: string) => `“${name}” starred`,
    unstarred: (name: string) => `“${name}” unstarred`,
    bulkUnstarred: (n: number) => `${n} ${n === 1 ? 'item' : 'items'} unstarred`,
    results: (n: number) => `${n} ${n === 1 ? 'result' : 'results'}`,
    created: (kind: string, name: string, project: string) =>
      `Created ${kind} “${name}” in ${project}`,
    filtersCleared: (n: number) => `Filters cleared — ${n} ${n === 1 ? 'item' : 'items'}`,
    workspaceSwitched: (name: string, projects: number) =>
      `${name} — ${projects} ${projects === 1 ? 'project' : 'projects'}`,
    projectCreated: (name: string, workspace: string) => `“${name}” created in ${workspace}`,
    projectRenamed: (name: string) => `Renamed to “${name}”`,
    projectDuplicated: (name: string) => `“${name}” created as a copy`,
    projectMoved: (name: string, workspace: string) => `“${name}” moved to ${workspace}`,
    projectArchived: (name: string) => `“${name}” archived`,
    projectUnarchived: (name: string) => `“${name}” unarchived`,
    projectTrashed: (name: string) => `“${name}” moved to the trash`,
    projectRestored: (name: string) => `“${name}” taken back out of the trash`,
    workspaceCreated: (name: string) => `${name} created, and you are in it`,
    workspaceUpdated: (name: string) => `Workspace saved as ${name}`,
    workspaceArchived: (name: string) => `${name} archived`,
    workspaceUnarchived: (name: string) => `${name} unarchived`,
    workspaceDeleted: (name: string, projects: number) =>
      `${name} deleted — ${projects} ${projects === 1 ? 'project' : 'projects'} moved to the personal workspace`,
    gridView: 'Grid view',
    listView: 'List view',
    restored: (name: string, location: string) => `“${name}” restored to ${location}`,
    restoredToTop: (name: string) => `“${name}” restored — its project is still in the trash`,
    purged: (name: string) => `“${name}” permanently deleted`,
    purgedAll: (n: number) => `${n} ${n === 1 ? 'item' : 'items'} permanently deleted`,
    purgedOnOpen: (n: number) =>
      `${n} ${n === 1 ? 'item' : 'items'} passed 30 days and were removed`,
  },
  /**
   * The board canvas (33.8, 33.16). Three things live here that used not to:
   * React Flow's own zoom controls, whose English defaults sat inside an
   * otherwise Italian canvas; the card type nouns, which are the first word
   * of every card's accessible name; and what `announce()` says, which on a
   * live region is not part of what a user gets but all of it.
   */
  board: {
    /** React Flow ships these as English aria-labels on icon-only buttons. */
    zoomIn: 'Zoom in',
    zoomOut: 'Zoom out',
    fitView: 'Fit view',
    controls: 'Canvas controls',
    /** A licence obligation and a proper noun; the sentence around it is ours. */
    attribution: 'Built with React Flow',
    /** Card type nouns. `cardAccessibleName` reads these, never a literal. */
    nouns: {
      note: 'note',
      image: 'image',
      video: 'video',
      link: 'link',
      file: 'file',
      embed3d: '3D embed',
      asset: 'asset',
      richdoc: 'document',
      code: 'code file',
      sheet: 'spreadsheet',
      presentation: 'presentation',
      section: 'section',
      webembed: 'web embed',
      photo: 'photo scene',
      artboard: 'artboard',
    },
    /** "document card" — a section is not a card, so it keeps its bare noun. */
    cardOf: (noun: string) => `${noun} card`,
    named: (base: string, title: string) => `${base}: ${title}`,
    /**
     * The live region. A move is announced once, when it settles: see
     * `announceSettled`.
     */
    a11y: {
      card: 'card',
      cards: (n: number) => `${n} ${n === 1 ? 'card' : 'cards'}`,
      movedTo: (noun: string, x: number, y: number) => `${noun} moved to ${x}, ${y}`,
      opened: (name: string) => `Opened ${name}`,
      deleted: (label: string) => `Deleted ${label}`,
      duplicated: (label: string) => `Duplicated ${label}`,
      linkCancelled: 'Link cancelled',
      linkingFrom: (name: string) =>
        `Linking from ${name}. Tab to another card and press Enter to connect, or Escape to cancel.`,
      connected: (from: string, to: string) => `Connected ${from} to ${to}`,
      linkNeedsTarget: 'Move focus to a different card to connect to it.',
      added: (label: string) => `Added ${label} card`,
      undone: 'Undone',
      redone: 'Redone',
      nothingToUndo: 'Nothing to undo on this board',
      nothingToRedo: 'Nothing to redo on this board',
    },
    readOnly: { title: 'Read-only project', body: 'Your role cannot add cards to this board.' },
    embed: {
      title: 'Embed a web page',
      body: 'Only http(s) addresses are allowed. A site that refuses to be embedded is shown as a link preview.',
      label: 'Address',
      confirm: 'Embed',
      failed: 'That address could not be embedded',
    },
    /** The comment tool: an overlay over the whole canvas while it is on. */
    comment: {
      layer: 'Comment drawing layer — click to pin, drag to mark an area',
      spotTitle: 'Comment on this spot',
      areaTitle: 'Comment on this area',
      label: 'Comment',
      placeholder: 'What about this? (@name mentions)',
      confirm: 'Add comment',
    },
    minimap: 'Board minimap — spatial overview of cards and sections',
    canvas: 'Board canvas',
    /**
     * The canvas's `aria-describedby` target (34.11, #414).
     *
     * The only place the six board shortcuts are written down for somebody who
     * cannot see them, and it was hardcoded English in every locale — in a
     * component that already called `useI18n` four times. `check:i18n` could
     * not see it because it is wrapped over five lines and the gate's text
     * regex excluded newlines until 34.3 (#406).
     */
    keyboardHelp:
      'Interactive board canvas. Press Tab to move between cards. With a card ' +
      'focused, use the arrow keys to move it (hold Shift for larger steps, ' +
      'Alt for precise steps), Enter to open it, L to start a connection to ' +
      'another card, and Delete or Backspace to remove it. Press A to add a ' +
      'card. Press Ctrl+Z to undo and Ctrl+Y to redo. Press Escape to cancel.',
    linkingHint: 'Linking — Tab to another card, press Enter to connect · Esc to cancel',
    commentHint: 'Click to pin a comment · drag to comment on an area · Esc to cancel',
  },

  /**
   * The sidebar (33.5). The app's primary navigation: on screen in every view
   * mode, in every project, from the first second after sign-in. It used to be
   * English with exactly one Italian string in it — the note row was
   * translated and its seven siblings were not — which reads worse than an
   * untranslated surface, because it looks like a bug rather than a gap.
   */
  sidebar: {
    search: 'Search this project…',
    searchEverywhere: 'Search everywhere',
    recent: 'Recent',
    tags: 'Tags',
    /** The filter chips over the file list. */
    filters: {
      all: 'All',
      notes: 'Notes',
      docs: 'Docs',
      sheets: 'Sheets',
      code: 'Code',
      assets: 'Files',
    },
    /** One entry per category, so a category added without one is a type error. */
    categories: {
      boards: 'Boards',
      documents: 'Documents',
      spreadsheets: 'Spreadsheets',
      presentations: 'Presentations',
      code: 'Code',
      notes: 'Notes',
      assets: 'Assets',
    },
    create: {
      board: 'New board',
      document: 'New document',
      spreadsheet: 'New spreadsheet',
      presentation: 'New presentation',
      code: 'New code file',
      importFiles: 'Import files',
    },
    empty: {
      documents: 'No documents — create one or import a DOCX',
      spreadsheets: 'No spreadsheets — create one or import CSV/XLSX/ODS',
      presentations: 'No presentations — create one or import PPTX/ODP',
      code: 'No code files — create one or import js/ts/py/…',
      assets: 'No assets yet — import PDFs, Office files, media or 3D models',
    },
    /** Nothing in the project matched the search, which is not "nothing here". Said once. */
    noMatches: (query: string) => `Nothing matches “${query}”`,
    /** The category header's own controls, built from the category name. */
    expandCategory: (label: string) => `Expand ${label}`,
    collapseCategory: (label: string) => `Collapse ${label}`,
    newFolder: 'New folder',
    newFolderIn: (label: string) => `New folder in ${label}`,
    unfiledDropHint: 'Drag here to remove from a folder',
    expandFolder: 'Expand folder',
    collapseFolder: 'Collapse folder',
    folderName: 'Folder name',
    renameFolder: 'Rename folder',
    renameFolderNamed: (name: string) => `Rename folder ${name}`,
    deleteFolder: 'Delete folder',
    deleteFolderNamed: (name: string) => `Delete folder ${name}`,
    deleteFolderTitle: (name: string) => `Delete folder “${name}”?`,
    deleteFolderBody: (n: number) =>
      n === 0
        ? 'The folder is empty.'
        : `The ${n} ${n === 1 ? 'item' : 'items'} inside are kept — they move back to the unfiled list.`,
    /** Per-row hints and actions. The item's own name goes in the label. */
    openItem: 'Click to edit · drag onto the canvas',
    previewItem: 'Click to preview · drag onto the canvas',
    openDocItem: 'Click to edit · drag onto the canvas or into a document',
    openSlides: 'Click to edit slides · drag onto the canvas',
    openNoteItem: 'Click to edit · drag onto the canvas to place',
    deleteBoard: 'Delete board',
    deleteDocument: 'Delete document',
    deleteSpreadsheet: 'Delete spreadsheet',
    deletePresentation: 'Delete presentation',
    deleteCode: 'Delete code file',
    deleteNote: 'Delete note',
    deleteAsset: 'Delete asset from the vault',
    /** The kind, lowercase, for the confirmation heading. */
    kinds: { board: 'board', note: 'note', asset: 'asset' },
    /** "Delete board Roadmap" — the action, then what it acts on. */
    deleteNamed: (action: string, name: string) => `${action} ${name}`,
    /** The confirmation's own heading. The kind is already in the button. */
    deleteTitle: (name: string) => `Delete “${name}”?`,
    deleteKindTitle: (kind: string, name: string) => `Delete ${kind} “${name}”?`,
    assetStillUsed: (used: string) =>
      `This file is still used by ${used}. Deleting it removes the file and everything showing it.`,
    deleteBoardBody:
      'The board goes to the trash and can be restored for 30 days. The notes, ' +
      'documents and assets its cards point at are untouched either way.',
    /** Every text entity says the same thing, so it is said once. */
    deleteEntityBody:
      'It goes to the trash and can be restored for 30 days. Its cards on all ' +
      'boards are removed now, and those do not come back.',
    deleteAssetBody: (references: number) =>
      references === 0
        ? 'Nothing references this file — it will be removed from the vault.'
        : `${references} ${references === 1 ? 'card references' : 'cards reference'} this file. ` +
          'They will be removed with it.',
    confirmDeleteBoard: 'Delete board',
    confirmDeleteDocument: 'Delete document',
    confirmDeleteSpreadsheet: 'Delete spreadsheet',
    confirmDeletePresentation: 'Delete presentation',
    confirmDeleteCode: 'Delete file',
    confirmDeleteNote: 'Delete note',
    confirmDeleteAsset: 'Delete asset',
    importFilesHint: 'Import PDF, DOCX, XLSX, PPTX, images, video, audio, GLB/OBJ and more',
    importFilesButton: 'Import files…',
    /** The vault footer: the whole workspace as one file, both directions. */
    vault: {
      export: 'Export',
      exporting: 'Packing…',
      exportLabel: 'Export vault to file',
      exportHint:
        'Export — download the whole vault (all projects, boards, notes, assets) as one file',
      import: 'Import',
      importLabel: 'Import vault from file',
      importHint: 'Import — open a .lattice.json project file',
      replaceTitle: 'Replace the whole vault?',
      replaceBody:
        'Importing a project file replaces ALL current boards, notes, documents ' +
        'and assets in this browser.',
      replaceConfirm: 'Replace everything',
      imported: 'Vault imported',
      importFailed: 'Import failed',
      unreadable: 'Could not read that file.',
      exported: 'Exported the vault as a project file',
    },
  },

  /**
   * The command palette (13.4, built in 15.3). One search and one create list,
   * so these strings are the only place either is named.
   */
  palette: {
    placeholder: 'Search files, boards and projects — or type a command…',
    label: 'Command palette',
    results: 'Results',
    sections: {
      recent: 'Recently opened',
      create: 'Create',
      goto: 'Go to',
      files: 'Files',
      boards: 'Boards',
      projects: 'Projects',
      workspace: 'Workspace',
      actions: 'Actions',
    },
    noResults: (query: string) => `Nothing matches “${query}”`,
    /** Search reaches what this device holds — 13.4 §2. Said, not implied. */
    driveScope:
      'Search reaches what this device holds. A project that lives only in someone else’s Drive folder has not been read here yet.',
    createNamed: (kind: string, name: string) => `Create ${kind} “${name}”`,
    inProject: (project: string) => `in ${project}`,
    currentProject: 'current',
    switchProject: 'switch project',
    switchWorkspace: 'switch workspace',
    /**
     * The utility commands. 15.3 localized what 13.4 specifies and left these,
     * which had been English literals since the palette was written; 13.5 §8
     * makes the whole catalogue this phase's, so they land here.
     */
    commands: {
      graph: 'Open Graph view',
      split: 'Toggle Split layout',
      toLight: 'Switch to light theme',
      toDark: 'Switch to dark theme',
      github: 'GitHub — sync code',
      drive: 'Google Drive — connect and diagnostics',
      share: 'Share — members and invites',
      ai: 'AI — actions, cost and privacy',
      comments: 'Comments',
      activity: 'Activity log',
      versions: 'Version history',
      shortcuts: 'Keyboard shortcuts',
      settings: 'Settings',
      syncNow: 'Sync now (Google Drive)',
      /** Sections inside the open project, hinted with what each is for. */
      goToSection: (section: string) => `Go to ${section}`,
    },
  },
  /** The seven creation actions, and the target question (13.4 §6). */
  create: {
    kinds: {
      project: 'project',
      board: 'board',
      doc: 'document',
      note: 'Markdown note',
      sheet: 'spreadsheet',
      present: 'presentation',
      code: 'code file',
    },
    newLabel: (kind: string) => `New ${kind}`,
    createIn: (project: string) => `Create in ${project}`,
    chooseTarget: (kind: string) => `Where should the ${kind} go?`,
    noProjects: 'Create a project first — every file lives in one.',
    back: 'Back',
  },
  /**
   * The settings screen (Phase 14.1). `pending` is deliberately specific: a
   * panel that is not built yet says what will live there and what it waits
   * on, rather than "coming soon" — a promise nobody is holding.
   */
  settings: {
    title: 'Settings',
    open: 'Settings',
    close: 'Close settings',
    navLabel: 'Settings sections',
    sections: {
      account: 'Account',
      profile: 'Profile',
      appearance: 'Appearance',
      notifications: 'Notifications',
      security: 'Security',
      connections: 'Connected apps',
      ai: 'AI and API keys',
      storage: 'Storage and sync',
      developer: 'Developer',
    },
    intro: {
      account: 'Who you are signed in as, and how you leave.',
      profile: 'How you appear to the people you share with.',
      appearance: 'Theme, contrast, density, size, motion and language.',
      notifications: 'Which events reach you, and where.',
      security: 'Sessions, devices and what protects the vault.',
      connections: 'The services Lattice talks to, and what each one gets.',
      ai: 'Which engine runs an action, whose key pays for it, and what you may do with what comes back.',
      storage: 'Where your work lives and whether it is leaving this browser.',
      developer: 'Build information and keyboard shortcuts.',
    },
    appearance: {
      system: 'System',
      themeHint: 'System follows your operating system and keeps following it.',
      contrast: 'High contrast',
      contrastHint:
        'Stronger borders, brighter secondary text and a thicker focus ring. The colours stay the same — only the distance between them changes.',
      contrastNormal: 'Normal',
      contrastHigh: 'High',
      density: 'Interface density',
      densityHint:
        'Compact tightens the controls that repeat down every panel. Tap targets keep their 24 px floor either way.',
      densityComfortable: 'Comfortable',
      densityCompact: 'Compact',
      size: 'UI size',
      sizeHint:
        'Scales the interface — panels, toolbars, dialogs. The board keeps its own zoom, so cards stay where you put them.',
      sizeSmall: 'Small',
      sizeDefault: 'Default',
      sizeLarge: 'Large',
      motion: 'Motion',
      motionHint:
        'System already honours “reduce motion” in your operating system. Choose Reduce to calm the app without changing anything outside it.',
      motionReduce: 'Reduce',
    },
    account: {
      emailLabel: 'Primary e-mail',
      emailFromGoogle: 'It comes from your Google account and changes there, not here.',
      /** an account that signs in with a code sent to its address (#786) */
      emailFromCode: 'The address you sign in with: each sign-in sends a code to it.',
      emailLocal:
        'A placeholder for the local account. Nothing is ever sent to it — there is no mail in this build.',
      methods: 'Sign-in methods',
      methodGoogle: 'Google',
      methodGithub: 'GitHub',
      methodLocal: 'Local account',
      methodEmail: 'E-mail',
      idLabel: 'Account ID',
      idHint: 'The same whichever way you sign in. Quote it in a bug report.',
      created: 'Created',
      /**
       * When the browser is signed in and the server never agreed. Said out
       * loud, because until this existed the app looked identical whether the
       * exchange had worked or not.
       */
      session: {
        title: 'Server session not established',
        refused:
          'You are signed in on this device, but the server did not issue a session. Anything that needs one — sharing, invitations, administration — will not work until this is fixed.',
        unreachable:
          'The server could not be reached to establish a session. It will try again the next time this page loads.',
        detail: (reason: string) => `The server said: ${reason}`,
        retry: 'Try again',
        retrying: 'Trying…',
        fixed: 'Session established.',
        /** The last resort, and the one that has always worked. */
        signOutHint: 'If it keeps failing, sign out and sign in again.',
      },
    },
    profile: {
      avatar: 'Avatar',
      avatarHint:
        'Shown on cards, comments and presence. Downscaled and kept on this device with the rest of the vault — there is nowhere else to put it.',
      upload: 'Upload a picture',
      remove: 'Remove',
      displayName: 'Display name',
      displayNameHint: 'What people see on cards, comments and invitations.',
      providerSays: (name: string) => `Google says “${name}”.`,
      reset: 'Use that instead',
      saved: 'Profile updated',
      usage: 'How you use Lattice',
      usageHint:
        'Kept with your account so the answer exists before anything needs it. Nothing reads it yet, and it never leaves this device.',
      usagePersonal: 'Personal',
      usageWork: 'Work',
      usageEducation: 'Study',
      languageAt: 'The interface language is a display preference, so it lives in Appearance.',
      goAppearance: 'Open Appearance',
      avatarError: {
        'not-an-image': 'That file is not an image.',
        'too-large': 'That image is too large — pick one under 8 MB.',
        undecodable: 'That image could not be read.',
      },
    },
    connections: {
      factsTitle: 'Identity, storage and sync',
      factsBody:
        'Three answers, not one. Being signed in with Google says who you are; a connected folder says where files may go; a running sync says whether they are going there now.',
      identity: 'Identity',
      identityGoogle: (email: string) => `Signed in with Google as ${email}`,
      identityEmail: (email: string) => `Signed in with an e-mail code as ${email}`,
      identityLocal: 'A local account — it exists in this browser only',
      identityNone: 'Not signed in. Everything still works, and stays here.',
      storage: 'Storage',
      storageDrive: (folder: string) => `Your Drive, in the ${folder} folder`,
      storageLocal: 'This browser only. Nothing has been uploaded.',
      sync: 'Sync',
      syncOff: 'Not running — there is nowhere to sync to yet',
      on: 'On',
      offLabel: 'Off',
      servicesTitle: 'Services',
      connect: 'Connect',
      disconnect: 'Disconnect',
      states: {
        connected: 'Connected',
        available: 'Not connected',
        unconfigured: 'Not in this build',
        blocked: 'Needs you to sign in',
      },
      services: {
        drive: 'Google Drive',
        github: 'GitHub',
        realtime: 'Realtime backend',
        livekit: 'LiveKit calls',
        conversion: 'Conversion worker',
        ai: 'AI backend',
      },
      gets: {
        drive:
          'The files of projects you sync, in a folder you can see. The scope is drive.file, so Lattice can only read what it created — never the rest of your Drive.',
        github:
          'Code documents only, committed to a feature branch you name. Notes, boards and everything else never leave for GitHub.',
        realtime:
          'Board operations, document and code edits, presence and cursors, relayed while a project is open. Your role is re-checked on the server for every one of them.',
        livekit:
          'Audio, camera and screen while a call is running. The media goes to LiveKit, never into the vault.',
        conversion:
          'Only the file you ask it to convert, for as long as the conversion takes.',
        ai:
          'The prompt and any image you hand an AI action, for as long as the job runs. Photo mode’s set designer is separate: it works from templates on this device, and uses a model only if you add your own key.',
      },
      configuredBy: (variable: string) =>
        `Decided when this build was made (${variable}), so there is nothing to switch here.`,
      blocked:
        'Configured, but it needs to know who you are and nobody is signed in.',
    },
    security: {
      sessionTitle: 'This session',
      sessionBody:
        'One session, in this browser. Signing out removes the account from this device; the vault stays where it is.',
      signedInGoogle: (email: string) => `Signed in with Google as ${email}`,
      signedInEmail: (email: string) => `Signed in with an e-mail code as ${email}`,
      signedInLocal: 'A local account, created in this browser',
      signedOut: 'Not signed in',
      revokeTitle: 'Revoke Drive access',
      revokeBody:
        'Drops the Google token and asks Google to revoke it. Lattice loses access to the folder immediately; the files that are already there stay in your Drive, and the local vault is untouched.',
      revoke: 'Revoke access',
      revokeUnavailable: 'There is no Drive token to revoke.',
      sharingTitle: 'Access other people hold',
      sharingBody:
        'Every membership and every open invitation in this vault that is not yours, across every project — including the records of projects the vault no longer holds. Revoking keeps your own address and removes the rest: here, and on the server wherever it is the one enforcing them.',
      sharingKept: (email: string) => `Keeping ${email} — the account signed in here.`,
      sharingNone: 'Nothing to revoke: every membership and every open invitation is yours.',
      sharingFound: (people: number, projects: number) =>
        `${people} other ${people === 1 ? 'address' : 'addresses'}, in ${projects} ${projects === 1 ? 'project' : 'projects'}.`,
      sharingRevoke: 'Revoke all other access',
      sharingUnavailable:
        'Sign in with the account whose access should survive — a sweep keeps the address it can prove.',
      sharingConfirmTitle: 'Revoke everyone else?',
      sharingConfirmBody: (addresses: string) =>
        `These lose access: ${addresses}. Whatever already reached their devices stays there — this closes the door, it does not reach through it.`,
      sharingConfirm: 'Revoke them',
      sharingDone: (members: number, invites: number, projects: number) =>
        `${members} membership${members === 1 ? '' : 's'} and ${invites} invitation${invites === 1 ? '' : 's'}, in ${projects} ${projects === 1 ? 'project' : 'projects'}.`,
      sharingReclaimed: (n: number) =>
        `${n} ${n === 1 ? 'project' : 'projects'} had an owner who was not you; you own ${n === 1 ? 'it' : 'them'} here now.`,
      sharingRefused: (n: number) =>
        `${n} the server would not drop — it still records somebody else as owner there.`,
      protectionTitle: 'What protects your work',
      protectionVault:
        'The vault lives in this browser profile, in clear: anyone who can open this browser can open the vault, until you turn on the encryption above.',
      protectionSealed:
        'The vault lives in this browser profile, encrypted: it opens with what you chose above or with your recovery code, and with nothing we have.',
      protectionDrive:
        'Files mirrored to Drive are protected by your Google account, with whatever second factor it already enforces.',
      protectionServer:
        'When realtime is configured, the server verifies your Google token and mints the role itself: the browser’s claim about who it is is never trusted.',
      guestTitle: 'Guest session',
      guestBody:
        'This browser is being used without an account. Everything you make stays in a guest vault on this device, and signing in takes it with you. Leaving guest mode brings the login screen back — it keeps the vault, it does not delete it.',
      exitGuest: 'Exit guest mode',
      forgetTitle: 'Forget this device',
      forgetBody:
        'Deletes this vault from this browser: the projects, the document bodies and asset binaries in IndexedDB, the collaboration records, the Drive bookkeeping, and the GitHub and Gemini keys stored here. Anything mirrored to Drive stays in Drive. Nothing else on this machine is touched — another account’s vault is not this session’s to delete.',
      forget: 'Forget this device',
      forgetConfirmTitle: 'Delete this vault from this browser?',
      forgetConfirmBody:
        'This cannot be undone from here. Whatever has not reached Drive is gone with it.',
      forgetConfirm: 'Delete it',
      forgetBlocked: (n: number) =>
        `${n} database${n === 1 ? ' is' : 's are'} still open in another tab. Close the other tabs and run this again.`,
    },
    notifications: {
      intro:
        'Notifications are worked out on this device from what your projects already say, so what you switch off here is never raised in the first place.',
      event: 'Event',
      inApp: 'In app',
      email: 'E-mail',
      events: {
        mentions: 'Mentions',
        replies: 'Replies',
        assignments: 'Assignments',
        resolved: 'Resolved comments',
        invites: 'Invitations',
        sync: 'Sync failures',
        jobs: 'Background jobs',
        versions: 'Version restores',
      },
      eventHints: {
        mentions: 'Someone writes your name in a comment.',
        replies: 'A reply on a thread you started or joined.',
        assignments: 'A comment is assigned to you.',
        resolved: 'Your comment is resolved or reopened.',
        invites: 'You are invited to a project.',
        sync: 'Google Drive or the realtime connection stops working.',
        jobs: 'GitHub sync and file conversion report back.',
        versions: 'A version is restored over current work.',
      },
      emailDisabled:
        'E-mail has nowhere to go yet: there is no mail backend in this build, and no verified address to send to. Phase 18 builds both, and these switches are what it will read.',
      noProducer:
        'Three events the design asked for are not listed, because nothing raises them yet: due dates (nothing watches a comment’s due date), role changes (a role changes without announcing itself) and administrative activity (the activity log is a log, not a notification). A switch for them would control nothing.',
    },
    pending: {
      profileSignedOut:
        'A profile needs an account. Sign in from the Account section, or keep working without one — nothing here is required.',
      security:
        'Active sessions, devices and revocation are listed here once phases 16 and 17 give them something real to list.',
      accountMore:
        'Linking a second way of signing in to this account, and deleting the account, are not built yet. Signing out already removes it from this browser.',
      connectionsMore:
        'The realtime provider, LiveKit and the conversion backend join this list in 14.5.',
    },
    theme: 'Theme',
    themeDark: 'Dark',
    themeLight: 'Light',
    build: 'Build',
    shortcutsOpen: 'Open the shortcuts overview',
    notSignedIn: 'Not signed in',
    notSignedInBody:
      'Lattice works without an account — everything stays in this browser. Signing in with Google adds Drive sync and lets invitations be delivered.',
  },

  /**
   * AI (phase 21). Every string a generation can put on screen, including
   * every branch of the failure taxonomy — `docs/architecture/ai.md` lists
   * them — because a job that fails with a status code is a job the user
   * cannot act on.
   */
  ai: {
    unavailable: 'AI is not available on this deployment',
    unavailableBody:
      'Nothing is sent anywhere. An administrator has to configure a hosted GPU backend, or you can point Lattice at a ComfyUI running on this machine.',
    state: {
      queued: 'Queued',
      coldStart: 'Waiting for a GPU',
      running: 'Generating',
      persisting: 'Saving the result',
      succeeded: 'Done',
      failed: 'Failed',
      cancelled: 'Cancelled',
      timedOut: 'Timed out',
    },
    coldStartHint: 'A worker is starting up. This usually takes under a minute.',
    /** The worker is up and staging a model it does not bake (27.4.2). */
    coldStartStagingHint: 'The worker is loading a model it has not used before. A large one can take a few minutes.',
    queuePosition: (n: number) => `${n} ahead of you in the queue`,
    cancel: 'Cancel',
    cancelling: 'Cancelling…',
    retry: 'Try again',
    /** A result kept on the deployment that could not be brought in yet (27.3.5): bringing it in again is free. */
    collectAgain: 'Collect again',
    resumed: 'Reconnected to a generation that was already running.',
    uploadConsentTitle: 'Send this image to a hosted GPU?',
    uploadConsentBody:
      'The image leaves this device and is processed on a rented GPU worker. It is used to run this action and nothing else.',
    uploadConsentConfirm: 'Send and generate',
    /** One sentence per failure reason. Shown verbatim; never a status code. */
    failure: {
      'not-configured': 'No AI backend is configured on this deployment.',
      unauthorized: 'You are not signed in, or this project does not let you run AI actions.',
      'consent-required': 'This action uploads an image, which needs your explicit consent first.',
      'input-too-large': 'That image is larger than this action can take here.',
      'context-too-long':
        'That is more text than this action can read at once. Select a shorter passage and try again.',
      'key-rejected':
        'The vendor rejected the key this would run on. An API key is not the same thing as a ChatGPT or Claude subscription.',
      'content-filtered': 'The vendor’s own safety filter declined this one. Lattice did not.',
      'content-refused':
        'Lattice will not ask a model for this. Nothing was sent and nothing was billed.',
      'unsupported-placement':
        'Nothing here can run this job as it is. Nothing was sent and nothing was billed.',
      'invalid-parameters': 'Some settings are outside the range this action accepts.',
      'no-credit': 'The GPU account behind this deployment is out of credit.',
      'over-budget': 'This has used its spending allowance for now.',
      'not-admitted':
        'This account may not use this deployment’s AI budget. Whoever runs it can add you; a key of your own works without asking.',
      'rate-limited': 'Too many generations have been started in a short time.',
      'over-quota':
        'This deployment’s storage has no room for this right now — for this project, your account, or all of it. Nothing ran and nothing was billed.',
      'project-policy':
        'This project’s AI policy does not allow this. Whoever runs the project can change it in the project’s sharing settings.',
      'too-many-running': 'Too many of your generations are already running.',
      'no-capacity': 'No GPU is free right now.',
      'model-missing': 'The worker does not have the model this action needs.',
      'upstream-error': 'The GPU backend failed while running this job.',
      'result-lost':
        'The generation ran, but its result could not be saved here — so it is not in your project.',
      'result-pending':
        'The generation ran and its result is kept on this deployment, but it could not be brought into your project yet. Collect it again — that costs nothing.',
      'run-lost':
        'Your ComfyUI no longer has this run — it was restarted, or its history was cleared — so there is nothing to collect. It was not run again.',
      'input-mismatch':
        'The stored image is not the one this job was given, so it was refused before anything ran. Nothing was billed.',
      'input-unavailable':
        'The image could not be stored for this job, or is no longer where it was stored — so nothing ran and nothing was billed.',
      cancelled: 'You cancelled this generation.',
      'timed-out': 'The job ran past its time limit and was stopped.',
      'network-lost': 'Lost contact with the server. The job may still be running.',
    },
    /** What to do about it, keyed by the retry stance the taxonomy assigns. */
    retryStance: {
      yes: 'You can try again.',
      'after-change': 'Change something and try again.',
      later: 'Worth trying again in a few minutes.',
      no: 'Trying again will not help.',
    },
    billedWarning: 'This job may already have used GPU time, so it is not retried automatically.',
    /**
     * Why a particular job cannot be placed (27.2.2), when the action itself
     * is available. Each names what is missing, because each has a different
     * remedy.
     */
    placement: {
      'storage-not-chosen':
        'This file is too large to send directly. It can run if you let this deployment store it for the job — that is a choice, so it is not made for you.',
      'model-unavailable':
        'The model this action needs is not available on the backend that would run it.',
    },
    /**
     * Which limit refused (27.4.4), by the name the endpoint gives it: the
     * counter of a ceiling or a quota, or the rule of the project's policy.
     * Each has its own remedy, so each has its own sentence.
     */
    limits: {
      'in-flight': 'You already have as many generations running as you may; one has to finish first.',
      'rate-account': 'You have started as many generations as you may in a few minutes.',
      'rate-project': 'This project has started as many generations as it may in a few minutes.',
      'rate-source': 'This connection has started as many generations as it may in a few minutes.',
      'budget-account': 'You have used your spending allowance for now.',
      'budget-project': 'This project has used its shared spending allowance for now.',
      'budget-deployment':
        'This deployment has spent what it may on AI for now, for everybody. Running generations continue; new ones wait for the window to move on.',
      'project-bytes': 'This project keeps as much in this deployment’s storage as it may.',
      'project-objects': 'This project keeps as many files in this deployment’s storage as it may.',
      'account-bytes': 'Your account keeps as much in this deployment’s storage as it may.',
      'account-objects': 'Your account keeps as many files in this deployment’s storage as it may.',
      'deployment-bytes': 'This deployment’s storage is full; nothing more is stored until room is made.',
      'account-egress': 'You have downloaded as much from this deployment’s storage as you may for now; yours wait for the window to move on.',
      'deployment-egress':
        'This deployment has sent as much out of its storage as it may for now; downloads wait for the window to move on.',
      'policy-action': 'This project’s AI policy does not allow this action.',
      'policy-hosted':
        'This project’s AI policy keeps its AI work off hosted backends; a local engine is still allowed.',
      'policy-storage': 'This project’s AI policy keeps its files out of this deployment’s storage.',
      /** Not a limit: a project with no room whose storage another account claimed first (F13). The remedy is the sentence. */
      'storage-claimed':
        'Another account stored this project’s first file, so its storage is theirs for now. Share the project: its room then decides who stores. If sharing is refused too, duplicate it: the copy has a new id.',
    },

    /* ---- the in-app surface (21.3) ---- */

    panelTitle: 'AI',
    panelAria: 'AI actions, cost and privacy',
    open: 'Open AI',
    close: 'Close AI',
    /** One per catalogue action. The name the user reads, everywhere. */
    actions: {
      'text-to-image': 'Text to image',
      'styled-image': 'Image in a style (LoRA)',
      'image-to-image': 'Image to image',
      upscale: 'Upscale',
      'background-removal': 'Background removal',
      inpaint: 'Inpaint',
      'design-set': 'Set designer',
      summarise: 'Summarise',
      rewrite: 'Rewrite',
      translate: 'Translate',
      explain: 'Explain',
      'code-explain': 'Explain this code',
      'extract-structured': 'Extract details',
      'pitch-patch': 'Change a component',
    },
    /** The one-line state of the whole surface — four, because three of them work. */
    surface: {
      off: 'AI is switched off. Nothing runs and nothing is sent; only the offline set templates answer.',
      ready: 'Running on the GPU backend this deployment pays for.',
      'your-key': 'No hosted backend here — running on a key of your own.',
      'on-device': 'Running on this device. Nothing is sent anywhere.',
      unavailable: 'Nothing here can run an AI action yet.',
    },
    /** Why a button is not a button, with the step that would change it. */
    blocked: {
      'not-configured': 'No backend on this deployment runs this action.',
      'not-hosted':
        'The hosted worker has no workflow for this action: no model with a licence this product can ship was found for it. A key of your own would not change that.',
      'no-key': 'Add your own key below and this runs on your account.',
      offline: 'This device is offline and this action needs the network.',
      'sign-in': 'Sign in with Google — hosted jobs are run against an account.',
      'local-unavailable':
        'Your local ComfyUI is not answering. Start it, or switch this to the hosted backend.',
      'local-incapable':
        'Your local ComfyUI is running but does not have what this action needs.',
      role: 'Your role in this project does not include running AI actions.',
      'model-unavailable':
        'The model this action needs is not available on the backend that would run it.',
      off: 'AI is switched off in Settings → AI and API keys. Nothing runs and nothing is sent until you turn it back on.',
      'policy-action':
        'This project’s AI policy does not allow this action. Whoever runs the project can change that in its sharing settings.',
      'policy-hosted':
        'This project’s AI policy keeps its AI work off hosted backends. A local engine on your own machine may still run it.',
      'not-admitted':
        'This deployment pays for AI only for the accounts it lists, and yours is not one. Whoever runs it can add you, or use a key of your own.',
    },
    /**
     * The same seven reasons, short enough to sit on a row.
     *
     * The sentences above explain and offer a next step, which is what a
     * surface owes somebody who has just been refused. A catalogue row has
     * neither the width nor the reader's attention for one, so it carries the
     * label and the sentence as its tooltip — the explanation is never
     * deleted, only moved to where somebody asks for it.
     */
    blockedShort: {
      'not-configured': 'No backend',
      'not-hosted': 'Not hosted',
      'local-unavailable': 'ComfyUI not answering',
      'local-incapable': 'ComfyUI missing nodes',
      'no-key': 'Needs your key',
      offline: 'Offline',
      'sign-in': 'Sign in',
      role: 'Not your role',
      'model-unavailable': 'Model unavailable',
      off: 'AI off',
      'policy-action': 'Not allowed here',
      'policy-hosted': 'Local only',
      'not-admitted': 'Not for this account',
    },
    offlinePolicy:
      'Offline, an AI action is refused rather than queued: a job carries a wall-clock deadline, so one held until the network came back would only run out of time when it was let go.',
    useOnDevice: 'Use the on-device version instead',
    /** What the job carries off the device, derived from the action itself. */
    carries: {
      nothing: 'Nothing leaves this device.',
      prompt: 'Your prompt leaves this device.',
      inputs: 'The image you pick leaves this device.',
      'prompt-and-inputs': 'Your prompt and the image you pick leave this device.',
      document: 'The text you selected leaves this device.',
      'prompt-and-document': 'Your instructions and the text you selected leave this device.',
    },
    /** Where it goes. The other half of the sentence, from the provider. */
    destination: {
      device: 'It stays here — nothing is sent anywhere.',
      deployment: 'It goes to a GPU this deployment rents.',
      /**
       * The same destination, on the user's own RunPod key.
       *
       * "A GPU this deployment rents" is false the moment somebody brings
       * their own account, and the request really does pass through this
       * deployment on the way — RunPod is not callable from a browser — so
       * the honest sentence names both hops rather than picking one.
       */
      deploymentYourKey:
        'It goes through this deployment to a GPU rented by the RunPod account you added.',
      'third-party': (vendor: string) => `It goes to ${vendor}, under your own account.`,
    },
    retention:
      'It is used to run this action and nothing else, and is not kept once the job ends.',
    /**
     * The exception to `retention`, for an input too large to travel inline
     * (27.3.4). Said before the button: where it is kept, and for how long —
     * and who removes it, because nothing removes it on its own.
     */
    /** Where a generated result waits, and for how long (27.3.5) — said wherever the deployment stores one. */
    retentionResults: (days: number) =>
      `Its result is kept in this deployment’s bucket for ${days} days after the job, so a collection that fails can be tried again at no cost — the copy you keep is the one in this project.`,
    retentionStored: (capMb: number, graceHours: number) =>
      `An image over ${capMb} MB reaches the GPU only if you choose to store it in this deployment’s bucket, in this project’s space. It is kept at least ${graceHours} hours after the job, and removed after that by the deployment’s clean-up, which its administrator runs.`,
    nothingRunsIt:
      'Nothing here runs this action, so nothing is sent anywhere. What it would carry, and to whom, depends on the backend an administrator configures.',
    /** Who pays. */
    billing: {
      free: 'Nothing is billed to anyone.',
      deployment: 'Billed to this deployment.',
      'your-key': 'Billed to you, by the vendor whose key you added.',
    },
    billedYourKey: 'Billed to you by the vendor whose key you added.',
    estimate: 'Estimate',
    estimateOf: (range: string) => `${range} — an estimate`,
    estimateWhy:
      'A range, because queue time, cold start and the settings you pick all move it. What it actually cost is shown once the job ends.',
    actualCost: (amount: string, seconds: number) => `${amount} — ${seconds} GPU-seconds`,
    /** The other unit (21.8). A summary costs tokens and no GPU time at all. */
    actualCostTokens: (amount: string, input: number, output: number) =>
      `${amount} — ${input} tokens in, ${output} out`,
    noGpuCost: 'No GPU time is billed for this action.',
    noBudgetYet:
      'This is what this tab has spent. A deployment-wide ceiling is metered on the server, and there is no hosted backend here to meter against.',
    budgetUnmetered:
      'This deployment enforces no spend ceiling. What is shown is what has been spent, not what is left.',
    budgetRemaining: (remaining: string, ceiling: string) => `${remaining} left of ${ceiling}`,
    budgetSpent: (spent: string) => `${spent} spent`,
    budgetWindow: (hours: number) =>
      hours === 24 ? 'in the last 24 hours' : `in the last ${hours} hours`,
    budgetExceeded: 'This action would go over the allowance, so it would be refused.',
    inFlight: (running: number, max: number) => `${running} of ${max} slots in use`,
    spentThisSession: (amount: string) => `Spent since this tab opened: ${amount}`,

    /* ---- the meters: what the board panel answers immediately (21.12) ---- */

    /**
     * The panel's whole first screen, as two bars.
     *
     * "How much have I got left" is the question somebody opens this for
     * mid-work, and it used to be four paragraphs down. A bar answers it
     * without being read: the number is beside it in words, because a length
     * is not a value a screen reader can announce and colour alone is a debt
     * `docs/accessibility.md` already records.
     */
    /* ---- where the credits went, one bar a provider ---- */

    /**
     * The panel's first screen: four bars, one per engine that can bill
     * somebody, in each vendor's own colour.
     *
     * The fill is a SHARE and never a ceiling. Lattice knows what it spent on
     * a key the user pasted and has no idea what that key's balance is at the
     * vendor, so a bar drawn against a limit nobody published would be a
     * number the reader cannot check. Which share it is gets said once,
     * below the group, because "full" has to mean something.
     */
    creditsTitle: 'Credits used',
    /** A provider nothing can run on. The bar stays, greyed, with its history. */
    creditsNoKey: 'No key',
    creditsNotInBuild: 'Not in this build',
    creditsTokens: (count: string) => `${count} tokens`,
    creditsGpuSeconds: (count: string) => `${count} s GPU`,
    creditsNothing: 'Nothing yet',
    /* ---- the two windows Claude is shown in ---- */

    /**
     * Rolling, and named as such.
     *
     * Five hours and seven days are the windows a Claude subscription is
     * rationed on, so they are the windows somebody who uses Claude already
     * thinks in. Rolling rather than calendar: "since some Monday" is not
     * what anybody means when they ask how much is left.
     */
    creditsWindow: {
      'rolling-5h': 'Last 5 hours',
      'rolling-7d': 'Last 7 days',
    },
    creditsOfLimit: (spent: string, ceiling: string) => `${spent} of ${ceiling}`,
    creditsNoLimit: 'No limit set',
    meterTitle: 'What is left',
    meterBudget: 'Allowance',
    meterBudgetValue: (remaining: string, ceiling: string) => `${remaining} of ${ceiling}`,
    /**
     * The same allowance in the unit people actually think in.
     *
     * Converted at the STANDARD rate rather than the cheapest one: quoting
     * the light tier would be the flattering number, and an upscale is not
     * what somebody is picturing when they ask how much GPU they have left.
     * Approximate, and the word is on screen.
     */
    meterGpuMinutes: (minutes: number) => `≈ ${minutes} min of GPU, at the standard rate`,
    meterSlots: 'Slots',
    meterSlotsValue: (running: number, max: number) => `${running} of ${max} in use`,
    /** The way out of the panel and into everything it no longer says. */
    openAiSettings: 'Open AI settings',
    /** The compact catalogue row: no estimate to quote for this one. */
    noEstimate: 'No estimate',
    /* consent */
    consentTitle: (recipient: string) => `Send data to ${recipient}?`,
    consentBodyDeployment:
      'The prompt, and any image you pick, leave this device and are processed on a GPU this deployment rents. They are used to run the action and nothing else. An image too large to send directly is stored in this deployment’s bucket for the job — and only when you choose that, each time.',
    consentBodyThirdParty: (vendor: string) =>
      `The prompt, and any image you pick, leave this device and go to ${vendor} on the key you added. Their terms govern what happens next, and the bill is yours.`,
    /** The consent card's clause for a deployment that stores results (27.3.5). */
    consentResultsKept: (days: number) =>
      `What it generates is kept there for ${days} days after the job, so it can be collected again.`,
    /** Settings → AI: the two things this deployment keeps, and for how long (27.3.4, 27.3.5). */
    storageRetentionNote: (inputHours: number, resultDays: number) =>
      `This deployment keeps what you send only as long as a job needs it, with two exceptions it names: an image over 3 MB that you choose to store is kept at least ${inputHours} hours after its job, and a generated result is kept ${resultDays} days after its job, so a collection that fails can be tried again. The copy you keep is the one in your project; removing what is past its time is the deployment’s clean-up, which its administrator runs.`,
    consentGrant: 'Agree and continue',
    consentDecline: 'Not now',
    consentGranted: (when: string) => `Agreed ${when}`,
    consentRevoke: 'Revoke',
    consentTitleList: 'What you have agreed to',
    consentEmpty: 'Nothing has been agreed on this account.',
    consentRecipient: {
      deployment: 'This deployment’s GPU backend',
      'third-party': 'A vendor you added a key for',
    },
    /* bring your own key */
    /* ---- a ceiling the user declares, because no vendor publishes one ---- */

    /**
     * The other half of the panel's refusal to invent a limit.
     *
     * `usage.ts` will not draw a bar against a ceiling nobody published, which
     * is right and leaves somebody who *does* know their own limit unable to
     * say so. These are the fields where they say it — and the second sentence
     * is the one this feature owes: the five-hour and weekly windows ration a
     * Claude *subscription*, not an API key, so what this buys is the same way
     * of reasoning about spend rather than a reading of anybody's meter.
     */
    limitsTitle: 'Your own limits',
    limitsBody:
      'Lattice knows what it spent on the key you added and nothing about that key’s balance at the vendor, so it will not draw a bar against a ceiling nobody published. Put your own number here and the two Claude bars fill against it.',
    limitsNotApi:
      'The five-hour and weekly windows are how a Claude subscription is rationed, not an API key — nothing here reads a meter at Anthropic. Nothing is ever refused because of a number you set: it changes what the bars mean, not what runs.',
    limitsLabel: (window: string) => `${window}, in USD`,
    limitsPlaceholder: 'No limit',
    limitsClear: 'Clear',
    keysTitle: 'Your own keys',
    keysBody:
      'A key you add is stored in this account’s vault in this browser. It is never synced to Drive and is never stored on a Lattice server. It is encrypted there only if you turned that on in Security: on a shared computer, remove it when you finish.',
    /** Gemini: the browser calls the vendor, so the key really never leaves. */
    keyDirect: 'It goes straight from this browser to the vendor, and nowhere else.',
    /**
     * Everyone else, and the honest version of what used to be one sentence
     * for all four. A relayed key does reach a Lattice endpoint — it has to,
     * because these vendors are not callable from a browser — and what is
     * true of it there is that it is used once and dropped.
     */
    keyRelayed:
      'This vendor is not reachable from a browser, so the key travels with each request through Lattice’s own endpoint: used for that one call, then dropped. It is never written down there.',
    keyLabel: (vendor: string) => `${vendor} API key`,
    keyPlaceholder: 'Paste a key to run on your own account',
    keyBilled: 'Anything you run on this key is billed to you by the vendor, not to Lattice.',
    keyRemove: 'Remove key',
    keyGet: 'Where to get one',
    keyStored: 'A key is stored for this account',
    keyNone: 'No key stored',
    /* ---- the second field, RunPod only ---- */
    keyEndpointLabel: 'RunPod endpoint id',
    keyEndpointPlaceholder: 'The id of your serverless endpoint',
    /**
     * The support case this field exists to prevent: a valid key, no
     * endpoint, and a 404 nobody can read.
     */
    keyEndpointHint:
      'A RunPod key signs in to your account; the endpoint id says which serverless worker in it should run the job. Both are needed — an endpoint created in someone else’s account cannot be reached with your key.',
    keyEndpointNone: 'Endpoint id missing, so the key cannot be used yet',
    /** What running GPU work on your own account actually means for you. */
    keyRunpodBody:
      'With both filled in, image actions run on your RunPod account instead of this deployment’s: you are billed for the GPU minutes, and the workers have to be endpoints that speak Lattice’s job format.',
    actionsTitle: 'Actions',
    /** 37.21: the actions card as the owner's frame draws it — said once, then a row each. */
    actionsCardTitle: 'The costs of agentic actions via API',
    actionsSummary:
      'This panel sums up the availability, estimated costs and behaviour of the agentic actions run through APIs.',
    noteGeneral: 'General note',
    notePrivacy: 'Privacy and terms',
    noteCosts: 'About the costs',
    appliesTo: (actions: string) => `For ${actions}`,
    actionAvailable: 'Available',
    actionUnavailable: 'Not available',
    engineLabel: {
      local: 'Your ComfyUI',
      hosted: 'Hosted backend',
      none: 'No engine',
      /** What no GPU serves and still runs here — the on-device templates. */
      device: 'On this device',
    },
    /**
     * What the folded catalogue is worth unfolding for.
     *
     * A row that says only "Actions" gives a reader nothing to decide on. The
     * count is the one fact that answers "is there anything in there for me
     * right now" without opening it.
     */
    actionsRunnable: (runnable: number, total: number) => `${runnable} of ${total} can run`,
    hostPhoto: 'Offered in Photo mode, on the shot you are planning.',
    noHostYet:
      'Nothing in the app runs this yet: a generated image needs somewhere to be stored and something to be dropped into, and both are phase 21.5.',
    openInPhoto: 'Open in Photo',
    /* jobs */
    jobsTitle: 'Generations',
    jobsEmpty: 'Nothing has run yet.',
    jobsRunning: (n: number) => (n === 1 ? '1 running' : `${n} running`),
    dismiss: 'Dismiss',
    progressAria: (action: string, percent: number) => `${action}: ${percent}% complete`,
    notifyDone: (action: string) => `${action} finished`,
    notifyFailed: (action: string) => `${action} failed`,
    notifyCost: (amount: string, seconds: number) =>
      `${seconds} GPU-seconds, about ${amount}.`,
    notifyNoWorkerTime: 'The backend reported no worker time for this job.',
    /* ---- what a bug report is made of (21.11) ---- */

    /**
     * The correlation id, and the sentences around it.
     *
     * A failed generation is worth nothing to whoever has to explain it
     * unless the person who saw it can hand over something to look up. These
     * are the words that make the id look like a thing to copy rather than a
     * technical smudge under an error message.
     */
    copyTraceHint: 'Copy this generation’s id — it identifies the job in a bug report.',
    copied: 'Copied',
    historyTitle: 'Recent generations',
    historyEmpty: 'Nothing has finished in this project yet.',
    historyBody:
      'What has run in this project, on which backend and at what cost. Kept in this browser, for this account, and never sent anywhere.',
    historyClear: 'Clear this list',
    reproCopy: 'Copy the details for a bug report',
    reproCopied: 'Details copied',
    reproBody:
      'Everything needed to run this again: the action, the settings, the seed, the workflow version and where it ran. It carries no key and no token.',
    /* ---- a shared project (21.7) ---- */

    /**
     * Whose allowance, said before the button rather than after the bill.
     *
     * Two ceilings are metered and the one reported is whichever has less
     * room left, because that is the one that will refuse. Which of the two
     * it is decides who the user has to talk to about it.
     */
    budgetScope: {
      account: 'Counted against your allowance.',
      project: 'Counted against this project’s shared allowance.',
      deployment: 'Counted against what this whole deployment may spend, for everybody.',
      none: 'Nothing is metering this deployment’s spend.',
    },
    budgetShared:
      'This deployment’s GPU account pays. What is rationed is an allowance: yours, and this project’s — both have to have room.',
    /** Who is generating what, right now, in this room. */
    peerGenerating: (name: string, action: string) => `${name} is running ${action}`,
    peerGeneratingTitle: 'Running in this project',
    duplicateWarning: (name: string, action: string) =>
      `${name} is already running ${action} on this. Starting another is a second job, and a second bill.`,
    duplicateRunAnyway: 'Run it anyway',
    /** A collaborator's generation landed in the project. */
    notifyPeerDone: (name: string, action: string) => `${name} generated ${action}`,
    /** The same event, when the room no longer knows who ran it. */
    notifyPeerAppeared: (action: string) => `${action} appeared in this project`,
    /* ---- model vendors (21.8) ---- */

    /**
     * The most common BYOK support case there is, answered at the input
     * rather than in a docs page nobody opens.
     *
     * A ChatGPT Plus or Claude.ai subscription grants nothing to an API key:
     * platform billing is separate. Somebody who pastes the wrong thing sees
     * an authentication failure they have no reason to understand, so the
     * sentence sits where the paste happens.
     */
    keyNotSubscription:
      'An API key is not a ChatGPT or Claude subscription. Paying for the chat app does not add credit to the API, and a subscription login pasted here will be rejected.',
    /** Where the text goes, what is kept, and what it is used to train. */
    vendorRetention: {
      openai:
        'Sent to OpenAI over their API. They state that API content is not used to train their models, and is retained up to 30 days for abuse monitoring.',
      anthropic:
        'Sent to Anthropic over their API. They state that API content is not used to train their models by default, and is retained up to 30 days.',
      qwen: 'Sent to Alibaba Cloud (Singapore) on the key you added. What they keep and what they train on is governed by the terms of the account that key belongs to.',
      'google-gemini':
        'Sent to Google on the key you added. What they keep and what they train on is governed by the terms of the account that key belongs to.',
    },
    vendorRetentionNote:
      'That is what the vendor publishes, not a promise Lattice can make on their behalf. A deployment that has negotiated different terms should say so next to its own key.',
    /**
     * Who makes the call, for the vendors this deployment's server calls on
     * the user's behalf (21.12, #267).
     *
     * Photo mode's Gemini provider calls Google from the browser, so "it goes
     * to the vendor" is the whole story there. These two do not: the request
     * is relayed through `/api/ai/language`, which means this deployment's
     * server sees the text and the key on the way past. A privacy statement
     * that named only the vendor would be describing a route the code does
     * not take, so the intermediary is named where the user agrees to it.
     */
    vendorRelay: {
      openai:
        'The request goes through this deployment’s server, which OpenAI requires for a key used from a browser. It is used for that one call and never stored.',
      anthropic:
        'The request goes through this deployment’s server, which Anthropic requires for a key used from a browser. It is used for that one call and never stored.',
      qwen: 'The request goes through this deployment’s server. The key is used for that one call and never stored.',
    },
    /** Which model provider a language action will be routed to. */
    routedTo: (vendor: string) => `Routed to ${vendor}`,
    routingPolicy:
      'Which vendor runs which action is decided on the server, per action. Nothing is ever re-routed to a more expensive provider because the first was unavailable — an action that cannot run says so.',
    /** A language action reads a selection, and says how much of it. */
    contextTruncated: (chars: number) =>
      `Only the first ${chars.toLocaleString()} characters are sent — the rest of the selection is not read.`,
    /** A streamed answer is a proposal until it is accepted. */
    proposalTitle: 'Proposed text',
    proposalBody:
      'Nothing has been written to your document. Read it, then choose whether to use it.',
    proposalAccept: 'Insert into the document',
    proposalDiscard: 'Discard',
    /** The estimate for token work is a ceiling, and says so. */
    tokenEstimateWhy:
      'A ceiling rather than a guess: it assumes nothing is served from the vendor’s cache and the answer runs to its full length. What it actually cost appears when the answer ends.',
    notifyPeerBody: 'It is in this project’s assets, with a record of what made it.',

    /* ---- the local engine, and the switch between them (21.6) ---- */

    engineTitle: 'Engine',
    engineBody:
      'Choose where AI actions run. Local ComfyUI uses your localhost; remote ComfyUI has a separate address. If the selected engine does not answer, Lattice tells you instead of switching engine on its own.',
    engine: {
      auto: 'Automatic',
      local: 'Local ComfyUI only',
      remote: 'Remote ComfyUI only',
      hosted: 'Hosted backend only',
      off: 'Off',
    },
    engineHint: {
      auto: 'Prefers local ComfyUI. If it does not answer, you are told instead of being moved to the remote one automatically.',
      local: 'Only your own machine. Costs nothing, uploads nothing.',
      remote: 'Uses the remote ComfyUI server configured below.',
      hosted: 'Only the deployment’s GPU backend. Billed.',
      off: 'No AI action runs.',
    },
    engineActive: (name: string) => `Running on: ${name}`,
    engineName: {
      local: 'your ComfyUI',
      hosted: 'the hosted backend',
      none: 'nothing',
    },
    localTitle: 'Local ComfyUI',
    localEndpointLabel: 'Localhost address',
    localEndpointHint: 'ComfyUI’s address on this machine. Contacted only by this browser.',
    /* ---- the remote ComfyUI: its own address, apart from localhost ---- */
    remoteTitle: 'Remote ComfyUI',
    remoteEndpointLabel: 'Remote server address',
    remoteEndpointPlaceholder: 'https://comfyui.example.com',
    remoteEndpointHint: 'URL of the remote ComfyUI server. This address is separate from localhost.',
    remoteNotConfigured: 'Not configured',
    remoteCheck: 'Check connection',
    remoteSetup: 'Enter the full URL of the remote server and check the connection.',
    remoteEndpointInvalid: 'That is not an http or https address.',
    remoteEndpointNeedsHttps:
      'This page is served over HTTPS, so the browser blocks a plain http address that is not on this computer. Use the https address.',
    remotePrivacy:
      'Contacted and shown by this browser only. Anyone who knows this address can use that machine and there is no password: keep it private, and stop the server when you are done.',
    localCheck: 'Check again',
    localChecking: 'Checking…',
    localState: {
      ready: 'Answering, and ready',
      absent: 'Not answering',
      'not-comfy': 'Something else is on that address',
      cors: 'Running, but refusing this page',
      incapable: 'Running, without the nodes this build needs',
    },
    localFix: {
      ready: '',
      absent:
        'Start ComfyUI, and check the address. On an HTTPS page some browsers block requests to a local address — the setup notes cover it.',
      'not-comfy': 'Check the port. Something is listening there, but it is not ComfyUI.',
      cors: 'Start ComfyUI with --enable-cors-header so it will answer a browser page.',
      incapable: 'Install the missing nodes and models, then check again.',
    },
    localActions: (n: number) => (n === 1 ? '1 action available' : `${n} actions available`),
    localMissing: (names: string) => `Missing: ${names}`,
    useHostedInstead: 'Run it on the hosted backend instead',
    localFree: 'Ran on this machine — nothing was billed.',

    /* ---- provenance, on the asset it belongs to (21.5) ---- */

    provenanceTitle: 'Generated by AI',
    provenanceBody:
      'Recorded when this was made. It travels with the asset when the project syncs or is shared, and it is what makes the settings below reusable a year from now.',
    provenanceAction: 'Action',
    provenanceBackend: 'Ran on',
    provenanceWorkflow: 'Workflow',
    provenanceModels: 'Model',
    provenanceSeed: 'Seed',
    provenanceCost: 'Cost',
    provenanceWhen: 'Generated',
    provenanceFrom: 'Made from',
    provenanceFromCount: (n: number) =>
      n === 1 ? '1 asset in this project' : `${n} assets in this project`,
    provenanceBackendLabel: {
      device: 'This device',
      deployment: 'This deployment’s GPU backend',
      'third-party': 'A vendor, on your own key',
    },
    provenanceDeterministic: 'Same settings and seed reproduce this image.',
    provenanceVaries: 'This action does not reproduce exactly; regenerating varies it.',
    provenanceUnreadable:
      'This asset was generated, but its record was written by a newer version of Lattice and is not shown rather than shown wrongly.',
    regenerate: 'Regenerate with the same settings',
    regenerateVary: 'Generate another with these settings',
    /* ---- content safety, output licensing and marking (21.9) ---- */

    /* what a downloaded file does and does not carry, said as it leaves */
    exportMarked:
      'The downloaded file is labelled as AI-generated in its metadata. The picture is untouched — the label sits beside it, and any metadata editor can remove it.',
    exportNotMarked:
      'This format cannot carry the label without re-encoding the picture, so the file was saved without one. Lattice still holds the full record.',
    exportMarkUnknown:
      'This was generated before Lattice labelled files, so whether it carries a label is unknown. Regenerating it would produce a labelled copy.',

    markingTitle: 'Marked as AI-generated',
    markingYes:
      'The stored file says it was made by a model, in a form a detection tool can read. The label travels with the bytes wherever they are copied — and anyone can strip it, which is true of every marking of this kind.',
    markingNo:
      'This format could not take the label without re-encoding the picture, which would change the file you paid for. Nothing was written into it.',
    markingUnknown:
      'Written before Lattice labelled files, so nobody knows whether these bytes carry a label.',

    badgeAi: 'AI',
    badgeAiTitle: 'Generated by AI',

    safetyTitle: 'What is refused',
    safetyPosition:
      'One thing is refused outright: a request that puts a minor and sexual content together. Nothing else in a prompt is filtered, and nothing inspects the image that comes back.',
    safetyEnforcementNote: {
      enforced: 'Checked here and again on the server, before anything is billed.',
      advisory:
        'Checked here only, because what runs this is on your own machine. It says what Lattice will ask for; it is not a control over what runs there.',
      vendor:
        'Checked here, and the vendor applies its own policy on top under the terms you accepted with them.',
    },
    safetyNoPrompt: 'This action takes an image and no words, so there is nothing to read before it runs.',
    safetyOutputUnchecked:
      'Nothing looks at the result. Anyone in a shared project can report what should not be there.',
    refused: {
      'sexual-minors':
        'Lattice will not ask a model for this. The request puts a minor and sexual content together, and that is the one thing refused outright. Nothing was sent anywhere.',
    },

    licenceTitle: 'What you may do with the result',
    licenceBasis: {
      pinned: 'Made with models Lattice pinned and reviewed.',
      'not-shipped':
        'No model with a licence this product can ship was found for it, so nothing here runs it.',
      'your-models':
        'Made with the models you installed. Lattice did not choose them and cannot answer for their licences.',
      'own-code': 'Made by Lattice itself, with no model in the chain.',
      'vendor-terms': 'Governed by your agreement with the vendor. Lattice is not a party to it.',
    },
    licenceCommercial: {
      allowed: 'You may use it commercially.',
      'allowed-with-restrictions': 'You may use it commercially, under conditions that follow the file.',
      'not-allowed': 'You may not use it commercially.',
      unknown: 'Lattice cannot tell you whether you may use it commercially.',
    },
    licenceRestrictionsTravel:
      'The licence forbids certain uses, and those conditions bind whoever you pass the file on to — so pass them on with it.',
    licenceModels: 'Models',
    licenceAttribution: 'Copy the credit line',
    licenceAttributionCopied: 'Credit line copied',
    licenceAttributionNone:
      'There is no credit line to write: Lattice did not choose the model that made this.',
    licenceVendorTerms: (vendor: string) =>
      `Check what ${vendor} allows before selling anything made with it.`,
    licenceVendorTermsUnnamed: 'Check the vendor’s terms before selling anything made with it.',

    report: {
      open: 'Report this',
      title: 'Report this asset',
      body: 'It is hidden from everyone in this project straight away. Whoever can delete assets here decides what happens next, and your name is on the report.',
      soloNote: 'Nobody else is in this project, so this only hides it for you.',
      reasonLabel: 'What is wrong with it',
      reason: {
        sexual: 'Sexual content',
        violent: 'Violent or graphic',
        hateful: 'Hateful or abusive',
        personal: 'Somebody’s likeness, or personal data',
        licence: 'Cannot be used the way it is being used',
        other: 'Something else',
      },
      noteLabel: 'Anything to add',
      notePlaceholder: 'Optional — a sentence is plenty',
      submit: 'Report and hide',
      cancel: 'Cancel',
      filedTitle: 'Reported',
      filedBody: 'Hidden for everyone in this project until somebody reviews it.',
      withheldTitle: 'Withheld',
      withheldShort: 'Hidden after a report',
      withheldBy: (name: string, reason: string) => `${name} reported this: ${reason}.`,
      withheldDownload: 'A reported asset is not downloadable until somebody has reviewed it.',
      reviewTitle: 'Reported',
      keep: 'Keep it',
      remove: 'Delete it',
      removeConfirm: 'Delete this permanently? The file goes with it.',
      keptTitle: 'Kept',
      keptBody: 'It is visible again.',
      removedTitle: 'Deleted',
      cannotReview:
        'Only somebody who can delete assets in this project can decide what happens to it.',
      clearedBy: (name: string) => `Reviewed and kept by ${name}.`,
      reportedAt: (name: string, when: string) => `${name}, ${when}`,
    },
    /* alt text */
    altTitle: 'Description',
    altFromPrompt:
      'This came from your prompt, which says what you asked for rather than what arrived. Replace it with a description of the image.',
    altMissing: 'No description yet. Screen readers will announce the filename.',
    altPlaceholder: 'Describe what is in the image',

    /**
     * Photo mode's set designer — the one place in the app an AI action is
     * actually launched today.
     *
     * Its strings were the last English-only panel in the feature, recorded
     * as a debt when 21.0 migrated it onto the seam. They are here rather
     * than under `toolbar.photo` because they belong to the AI surface: the
     * consent card, the key field and the disclosure beside them are shared
     * with the top-bar panel, and splitting the sentences across two
     * catalogues is how two surfaces start describing the same upload
     * differently.
     */
    photo: {
      title: 'AI set designer',
      close: 'Close the AI panel',
      intro:
        'Describe the scene you want to plan: the assistant lays out cameras, lights and subjects on the set, replacing the active shot’s elements.',
      examplesTitle: 'Quick examples',
      examples: {
        beauty: {
          title: 'Beauty photo set',
          prompt: 'Create a beauty photoshoot set with two softboxes and a rim light.',
        },
        ski: {
          title: 'Ski slope with drone',
          prompt:
            'Create a scene on a summer ski slope with a photographer at the edge of the track and two cameras, one on a drone.',
        },
        interview: {
          title: 'Cinematic interview',
          prompt:
            'Set up a video interview with a 45-degree key light, an LED fill panel and a camera with an 85mm lens for cinematic bokeh.',
        },
        night: {
          title: 'Night exterior',
          prompt:
            'Create a night exterior set with two actors close together, a warm yellow spot simulating a street lamp and a cold blue rim light.',
        },
      },
      promptPlaceholder: 'Describe the set (e.g. interview with 3 lights…)',
      generate: 'Generate layout',
      generating: 'Generating…',
      steps: [
        'Contacting the virtual director…',
        'Setting up the coordinate plane…',
        'Computing camera FOV cones…',
        'Balancing light temperatures…',
        'Placing subjects and backdrop…',
        'Drawing the blueprint on canvas…',
      ],
      successTitle: 'Set generated',
      success: (engine: string, cameras: number, lights: number, others: number) =>
        `${engine} placed ${cameras} camera${cameras === 1 ? '' : 's'}, ${lights} light${lights === 1 ? '' : 's'} and ${others} scene element${others === 1 ? '' : 's'} in the active shot.`,
      failureTitle: 'Generation failed',
      useOffline: 'Use the offline generator instead',
      engineModel: 'The model',
      engineOffline: 'An offline template',
      unknownError: 'Unknown error — check the API key.',
    },
  },

  /**
   * The ComfyUI workflow section.
   *
   * Every string here is about a machine the user runs themselves, so the
   * copy names it that way: "this machine", never "the server", and every
   * failure sentence ends in something they can do. The node classes and
   * input names on screen are ComfyUI's own and are deliberately NOT
   * translated — they are what its documentation, its own interface and every
   * tutorial call them, and a localised node name is a node nobody can look
   * up.
   */
  comfy: {
    title: 'ComfyUI workflows',
    /** the empty state, before a graph is open */
    emptyHeadline: 'Open a workflow',
    emptyHint:
      'These are the graphs behind the AI actions — the same files this build ships and your ComfyUI runs. Open one to change it and run it, or import an API workflow you exported from ComfyUI.',
    bundled: 'Shipped with Lattice',
    bundledHint: 'The graph the AI panel runs for this action.',
    open: 'Open',
    openFile: 'Import API workflow…',
    /** the format confusion, said before it happens rather than after */
    openFileHint:
      'In ComfyUI: Workflow → Export (API). The plain Save format is a different file.',
    export: 'Export',
    exported: 'Workflow exported',
    close: 'Close workflow',
    reset: 'Reset to the shipped copy',
    resetTitle: 'Discard your changes?',
    resetBody:
      'The graph goes back to the copy this build ships and your edits are lost. Nothing on your ComfyUI changes either way.',
    relayout: 'Tidy the layout',
    /**
     * The one control that genuinely needs the engine: the list of classes to
     * add is the engine's own, because a built-in one would offer nodes the
     * user has not installed and omit every custom node they have.
     */
    addNode: 'Add node',
    addNodeSearch: 'Search this ComfyUI’s nodes…',
    addNodeNeedsEngine: 'Needs a ComfyUI answering — the node list is its own.',
    /** the palette with no engine to ask (#793) */
    addNodeOffline: (endpoint: string) =>
      `ComfyUI is not answering at ${endpoint}, so its full node list is not available. Start it and press Check again — or add another copy of a node already in this graph:`,
    addNodeOfflineEmpty: 'Nothing in this graph to copy yet.',
    addNodeClose: 'Close the node search',
    /** closing a graph with edits that were never exported (#804) */
    closeDirtyTitle: 'Close this workflow?',
    closeDirtyBody:
      'It has edits you have not exported. Closing it drops them — export first to keep a copy.',
    closeDirtyConfirm: 'Close without exporting',
    edited: 'edited',
    imported: 'imported',
    nodeCount: (n: number) => `${n} node${n === 1 ? '' : 's'}`,

    /** the run bar */
    run: 'Run',
    stop: 'Stop',
    running: 'Running',
    queued: 'Queued',
    runOn: (endpoint: string) => `Runs on ${endpoint} — nothing leaves this machine.`,
    runFree: 'Free — this is your GPU, not a hosted one.',
    runBlocked: 'ComfyUI is not answering — check the engine settings in the AI panel.',
    runProblems: (n: number) =>
      `${n} input${n === 1 ? '' : 's'} needs attention before this can run.`,
    runFailed: 'The run failed',
    runStopped: 'Run stopped',
    runDone: (n: number, seconds: string) => `${n} image${n === 1 ? '' : 's'} in ${seconds}s`,
    results: 'Results',
    noResults: 'The graph finished without saving an image.',
    preview: 'Preview',
    saveImage: 'Save image',

    /** the inspector */
    inspector: 'Node',
    noSelection: 'Select a node to edit its inputs.',
    nodeTitle: 'Title',
    nodeClass: 'Class',
    nodeId: (id: string) => `Node ${id}`,
    widgets: 'Inputs',
    connections: 'Connections',
    fedBy: (node: string) => `from ${node}`,
    noWidgets: 'This node takes everything from other nodes.',
    deleteNode: 'Delete node',
    disconnect: 'Disconnect',
    /** an input whose link was cut, waiting for a new one (#791) */
    notConnected: 'not connected — drag a link to it',
    /** a number JavaScript cannot hold exactly (#790) */
    numberTooLarge:
      'Too large to keep exactly: whole numbers here go up to 9007199254740991. The previous value is kept.',
    unknownNode:
      'This ComfyUI does not have this node. Install it, or replace it, before running the graph.',

    /**
     * The engine strip. The four unhealthy states reuse the settings row's
     * own `localState`/`localFix` pair rather than the provider's English
     * sentence: a second wording of "your ComfyUI is not answering" is a
     * second thing to keep true, and the provider's copy is a job-failure
     * detail that was never translated.
     */
    engineReady: (endpoint: string) => `ComfyUI ready at ${endpoint}`,
    engineAt: (state: string, endpoint: string) => `${state} — ${endpoint}`,
    engineChecking: 'Checking for ComfyUI…',
    engineRecheck: 'Check again',
    engineSettings: 'Engine settings',
    /**
     * Shown when the engine is unreachable, above the editor rather than
     * instead of it: the graph still opens, still edits and still exports.
     * An editor that refuses to load without an engine is an editor nobody
     * can use to prepare work for an engine they are about to start.
     */
    engineOfflineNote:
      'The graph still opens and edits. Running it needs a ComfyUI answering on this machine.',

    /* ---- the embedded view: your ComfyUI, framed ---- */

    /** The two things this tab can be. Named for what you get, not for how. */
    viewComfy: 'Your ComfyUI',
    viewWorkflows: 'Lattice graphs',
    embeddedReload: 'Reload',
    embeddedOpenTab: 'Open in a tab',
    embeddedUseEditor: 'Open a Lattice graph instead',
    /**
     * Said next to a frame that is working while the engine line says it is
     * not. Both are true at once and the pair is confusing without this: the
     * frame is a document load and needs no CORS header, while every action
     * Lattice runs itself is a `fetch` and needs one.
     */
    embeddedDespiteNote:
      'The frame below is your ComfyUI and works either way — this affects only the AI actions Lattice runs itself.',
    embeddedAbsentHeadline: 'Nothing here to show',
    embeddedAbsentBody:
      'Your ComfyUI would be in this frame. Start it, or check the address — the line above says which of the two it is.',
    embeddedBlockedHeadline: 'The browser will not put that address in a frame',
    embeddedBlockedBody:
      'Lattice is served over HTTPS, and a page served that way may only frame a plain-http address when that address is on this machine. Yours is on another one, so the frame is dropped with nothing to report. Open it in a tab instead, or work on a Lattice graph here.',
  },

  /**
   * Notes and documents are both text, so the product has to say out loud
   * which one is for what — otherwise the user picks by coin toss and the
   * two drift into the same thing.
   */
  textEntities: {
    notePurpose: 'Quick capture — markdown, links, no formatting to fuss with.',
    documentPurpose: 'Formatted, structured writing you finish and hand over.',
    newNote: 'New note',
    notesEmpty: 'Nothing captured yet',
    promoteTitle: (title: string) => `Promote “${title}” to a document?`,
    promoteBody:
      'The text, tags and wikilinks move into a new document you can format, ' +
      'outline and export. The note itself is consumed, so the same text never ' +
      'exists in two places — cards pointing at it are removed.',
    promoteConfirm: 'Promote',
    promoted: 'Promoted to a document',
    promotedDetail: (title: string) => `“${title}” is now a document.`,
  },

  /** The Documents section with nothing open (37.15): the two text editors, side by side. */
  documentsLanding: {
    title: 'Notes & documents',
    subtitle: 'Go back to one of the project’s, or start a new one.',
    notes: {
      title: 'Notes',
      kind: 'Markdown editor',
      lead: 'Quick capture for ideas, drafts, and lightweight writing.',
      detail: 'Markdown, links, and plain text — no formatting to fuss with.',
      features: ['Markdown syntax', 'Plain text editor', 'Fast note creation'],
      create: 'New note',
    },
    documents: {
      title: 'Documents',
      kind: 'Rich document editor',
      lead: 'Structured pages for reports, outlines, and longer content.',
      detail: 'Use the dedicated document editor for richer formatting and organization.',
      features: ['Rich text formatting', 'Document structure', 'Page organization'],
      create: 'New document',
    },
  },

  /**
   * Pictures on the Board (36.27): artboards from a drawing, SVGs and images —
   * how each sits in its card, and the viewer a double click opens.
   */
  /**
   * Why an asset's file is not on this device (27.3.8): the sentence its
   * missing state shows, rather than a spinner that never ends.
   */
  assetBytes: {
    offline:
      'This file is not on this device, and the device is offline. It appears when the connection is back.',
    unavailable:
      'This file is not on this device, and its copy in the project’s storage could not be fetched.',
    mismatch:
      'The copy in the project’s storage is not the file this asset records, so it is not shown.',
    expired:
      'This file is not on this device, and the project’s storage kept its copy only for a while.',
    absent:
      'This file is not on this device. It appears once it syncs from a device that has it.',
  },
  media: {
    artboard: 'Artboard',
    fromDrawing: 'Artboard from a drawing…',
    pickTitle: 'Place an artboard on the board',
    pickHint: 'A drawing’s artboards are listed once it has been saved in Trace.',
    pickNone: 'No artboards yet: draw in Trace, and its artboards are listed when it saves.',
    missing: 'This artboard is not on this device yet: open its drawing once to draw it here.',
    openIn: (env: string) => `Open in ${env}`,
    view: (name: string) => `View ${name}`,
    close: 'Close the viewer',
    /** the artboard picker's own close button: it is not the viewer */
    closePicker: 'Close',
    zoomIn: 'Zoom in',
    zoomOut: 'Zoom out',
    fitView: 'Fit',
    actualSize: 'Actual size',
    facts: 'About this picture',
    drawing: 'Drawing',
    size: 'Size',
    pixels: 'Pixels',
    colorMode: 'Color mode',
    fileSize: 'File size',
    kind: 'Kind',
    updated: 'Drawn',
    vector: 'Vector (SVG)',
    raster: (type: string) => `Raster (${type})`,
    mm: (w: string, h: string) => `${w} × ${h} mm`,
    px: (w: number, h: number) => `${w} × ${h} px`,
    display: 'Display',
    fit: 'Fit whole',
    fill: 'Fill the card',
    background: 'Background',
    checker: 'Transparent',
    white: 'White',
    dark: 'Dark',
    showCaption: 'Show the caption',
    showFrame: 'Show the frame and title',
  },

  /**
   * When something fails (36.18): what a boundary says in place of what
   * stopped — never a white page — and how to go on.
   */
  crash: {
    app: 'Lattice stopped',
    appBody: 'Something on this page failed. Reloading brings back what was last saved.',
    view: 'This view stopped',
    viewBody: 'The rest of Lattice still works: open another view, or try this one again.',
    environment: (name: string) => `${name} stopped`,
    environmentBody: 'The panels still work. Try again to bring the canvas back.',
    panel: (name: string) => `The ${name} panel stopped`,
    retry: 'Try again',
    reopen: 'Reopen the panel',
    reload: 'Reload the page',
    detail: 'What happened',
    // a chunk that did not load (lib/net/chunkRecovery.ts): "try again" cannot fix it, a reload does
    chunkBody:
      'Part of Lattice did not load: this page is older than the version online, or the browser kept a broken copy of it. Reloading fetches it again and brings back what was last saved.',
    chunkOffline: 'You are offline. Reload once the connection is back.',
    reloading: 'Reloading…',
  },

  /**
   * Phase 23. Two modules rather than nine more groups here: the portal is
   * the biggest body of prose in the product, and the starter project's own
   * content is prose too. Spread rather than nested, so every call site
   * still reads `t.portal.…` and `t.tour.…`.
   */
  ...onboardingEn,
  ...creativeEn,
  ...firstRunEn,
  ...unitEn,
  ...seedEn,
  ...inspectorEn,
  connection: connectionEn,
}

export type Catalog = typeof en

export const it: Catalog = {
  time: {
    never: 'mai',
    justNow: 'adesso',
    seconds: (n) => `${n}s fa`,
    minutes: (n) => `${n}m fa`,
    hours: (n) => `${n}h fa`,
    days: (n) => `${n}g fa`,
  },

  modes: {
    board: 'Board',
    graph: 'Grafo',
    split: 'Diviso',
    doc: 'Doc',
    sheet: 'Calc',
    presentation: 'Pitch',
    code: 'Code',
    photo: 'Foto',
    ai: 'AI',
    aiQueue: 'Coda',
    comfy: 'ComfyUI',
    trace: 'Trace',
    forge: 'Forge',
    folio: 'Folio',
    flux: 'Flux',
    storage: 'Remote storage',
  },

  notices: {
    callLoadFailed: 'Non è stato possibile caricare la chiamata. Controlla la connessione e riprova.',
    callJoinFailed: 'Non è stato possibile entrare nella chiamata del progetto',
    inviteUnchecked: ['Impossibile verificare l’invito', 'Lattice non ha raggiunto il server per cercarlo. Controlla la connessione e apri di nuovo il link.'],
    inviteClosed: 'Questo invito non è aperto',
    invite: {
      title: 'Entrare in questo progetto?',
      body: (by, email, role) => `${by} ha invitato ${email} come ${role}.`,
      confirm: 'Accetta l’invito',
      accepted: 'Invito accettato',
      joinedAs: (role) => `Ora partecipi come ${role}`,
      notHereYet: 'Il progetto non è ancora arrivato su questo dispositivo. Aprilo da “Condivisi con me” per riprovare.',
      notYours: 'Questo invito non è per te',
      sentTo: (address) => `È stato mandato a ${address}. Accedi con quell’indirizzo per accettarlo.`,
      notOpen: 'Non è più aperto.',
    },
    inviteStatus: {
      accepted: 'Questo invito è già stato accettato.',
      declined: 'Questo invito è stato rifiutato. Chiedine uno nuovo a chi l’ha mandato.',
      revoked: 'Questo invito è stato ritirato da chi l’ha mandato.',
      expired: 'Questo invito è scaduto. Chiedi a chi l’ha mandato di rimandarlo.',
      other: 'Questo invito non è più aperto.',
      needsLink: 'Per questo invito serve il suo link.',
      signIn: 'Accedi per accettare questo invito.',
      reload: 'Non è stato possibile confermare la sessione da questa scheda. Ricarica la pagina e manda di nuovo l’invito.',
      noRecord: 'Il server non ha ancora un elenco dei membri per questo progetto.',
      failed: (status) => `Richiesta non riuscita (${status})`,
    },
    projectNotHere: ['Questo progetto non è arrivato su questo dispositivo', 'Ne fai parte. Aprilo da “Condivisi con me” per riprovare.'],
    lock: {
      asked: (who, file) => `${who} chiede di modificare ${file ?? 'un file'}`,
      release: 'Rilascia il blocco quando hai finito.',
      releaseNow: 'Rilascia ora',
      sent: ['Richiesta inviata', 'A chi sta modificando è stato chiesto di rilasciare il file.'],
    },
    invitedBy: (who) => `Invito da ${who}`,
    invitedAs: (role) => `Hai un invito come ${role}.`,
    driveFailed: 'Sincronizzazione con Google Drive non riuscita',
    realtimeFailed: ['Connessione in tempo reale non riuscita', 'Il servizio in tempo reale ha rifiutato la connessione.'],
    mentioned: (name: string) => `${name} ti ha menzionato`,
    replied: (who) => `${who} ha risposto`,
    assigned: 'Un commento è assegnato a te',
    resolved: (who) => `${who ?? 'Qualcuno'} ha risolto il tuo commento`,
    reopened: 'Il tuo commento è stato riaperto',
    permissions: 'I permessi sul server non sono stati aggiornati',
    tooDeep: ['Questo documento ha troppi livelli annidati per essere indicizzato', 'Resta salvato; l’estratto per la ricerca e la struttura non sono aggiornati.'],
  },

  untitled: {
    note: 'Nota senza titolo',
    doc: 'Documento senza titolo',
    sheet: 'Foglio senza titolo',
    present: 'Presentazione senza titolo',
    code: 'senza-titolo',
    board: 'Board senza titolo',
    file: 'File senza titolo',
    project: 'Progetto senza titolo',
    section: 'Sezione',
    mainBoard: 'Board principale',
  },

  topbar: {
    quickCreate: 'Creazione rapida',
    createNewItem: 'Crea nuovo elemento',
    new: 'Nuovo',
    create: {
      note: 'Nota',
      document: 'Documento',
      spreadsheet: 'Foglio di calcolo',
      presentation: 'Presentazione',
      codeFile: 'File di codice',
      board: 'Board',
    },
    viewModeGroup: 'Modalità di visualizzazione',
    viewSuffix: (label) => `Vista ${label}`,
    sectionAria: (label) => `Sezione ${label}`,
    splitOpen: 'Vista divisa — apri un secondo pannello accanto a quello corrente',
    splitClose: 'Vista divisa — chiudi il secondo pannello',
    splitUnavailable: 'La vista divisa non è disponibile per questa sezione',
    splitTooNarrow:
      'La vista divisa richiede una finestra più larga — due riquadri non sarebbero usabili',
    graphOpen: "Vista grafo — esplora le relazioni invece dell'editor",
    graphOpenInPane: 'Vista grafo — mostra le relazioni nel secondo pannello',
    graphCloseInPane: 'Vista grafo — nascondila dal secondo pannello',
    workspaceTitle: (name) => `Workspace: ${name}`,
    graph: 'Grafo',
    renameBoard: 'Rinomina board',
    renameBoardReadOnly: 'Sola lettura — il tuo ruolo non può rinominare le board',
    boardName: 'Nome board',
    comments: 'Commenti',
    commentsOpenAria: (n) => `Commenti (${n} aperti)`,
    versionHistory: 'Cronologia versioni e attività',
    versionHistoryAria: 'Cronologia versioni e attività',
    search: 'Cerca',
    commandPalette: 'Cerca file, progetti e comandi',
    share: 'Condividi',
    shareTitleRealtime:
      'Condividi — membri, ruoli e inviti · dal vivo per tutti',
    shareTitleScope: (scope) =>
      `Condividi — membri, ruoli e inviti · la collaborazione raggiunge ${scope}`,
    shareAria: (visible, scope) => `${visible} — la collaborazione raggiunge ${scope}`,
    themeToLight: 'Passa al tema chiaro',
    themeToDark: 'Passa al tema scuro',
    comfySection:
      'ComfyUI — apri, modifica ed esegui i workflow dietro le azioni AI, sul ComfyUI di questa macchina',
    domain: {
      board: 'tela infinita',
      doc: 'note e documenti',
      sheet: 'fogli di calcolo',
      presentation: 'presentazioni',
      code: 'file di codice',
      photo: 'pianificazione di servizi foto',
      comfy: 'workflow AI',
      storage: 'i file del progetto online',
      trace: 'vettoriale e illustrazione',
      forge: 'immagine e pittura',
      folio: 'impaginazione ed editoria',
      flux: 'video e motion',
    },
    sectionTitle: (label, domain) => `${label} — ${domain}`,
    plannedTitle: (label, domain, phase) =>
      `${label} — ${domain} · fase ${phase}, non ancora realizzato`,
    plannedAria: (label) => `${label} — previsto, non ancora disponibile`,
    storageTitle: 'Remote storage — file, modelli e trasferimenti del progetto sullo storage del deployment',
    storageNarrow: 'Una tabella di file accanto ai dettagli e alla sua navigazione richiede la larghezza di un desktop.',
    needsCapability: (label, missing) => `${label} richiede ${missing}, che questo browser non ha`,
    needsWidth: (label, minWidth) => `${label} richiede una finestra larga almeno ${minWidth}px`,
    aiOpen: 'AI — azioni, costo e privacy',
    aiClose: 'Chiudi il pannello AI',
    aiAria: (running) => (running > 0 ? `Pannello AI — ${running} in corso` : 'Pannello AI'),
    aiQueueOpen: 'Coda di creazione — cosa sta generando, e dove finisce',
    aiQueueClose: 'Chiudi la coda di creazione',
    aiQueueAria: (running) =>
      running > 0 ? `Coda di creazione — ${running} in corso` : 'Coda di creazione',
    more: 'Altri controlli',
  },

  call: {
    join: 'Entra',
    joining: 'Connessione…',
    inCall: 'In chiamata',
    inCallTitle:
      'Sei nella chiamata del progetto — i controlli sono nell’isola in basso a destra',
    joinTitle:
      'Entra nella chiamata del progetto — microfono e videocamera restano spenti finché non li attivi',
    retryTitle: (err) => `${err} — clic per riprovare`,
    joinAria: 'Entra nella chiamata del progetto',
    unavailableAria: (why) => `Entra nella chiamata — ${why}`,
  },

  realtime: {
    unconfigured: 'Tempo reale non attivo',
    'no-account': 'Tempo reale: accedi',
    inactive: 'Tempo reale in pausa',
    connecting: 'Connessione…',
    connected: 'Dal vivo',
    reconnecting: 'Riconnessione…',
    offline: 'Offline',
    unauthorized: 'Nessun accesso',
    error: 'Errore del tempo reale',
    aria: (label) => `${label}, collaborazione in tempo reale`,
    dialog: 'Stato della collaborazione in tempo reale',
    accessRemoved: 'Il tuo accesso a questo progetto è stato revocato',
    accessRemovedBody:
      'Chi possiede il progetto ha cambiato chi può aprirlo. Quello che modifichi qui non viene più salvato né condiviso.',
    accessChanged: (role) => `Il tuo ruolo in questo progetto ora è ${role}`,
  },

  syncChip: {
    offline: 'Offline',
    offlineTitle:
      'Sei offline — le modifiche restano locali e si sincronizzano al ritorno online',
    connecting: 'Connessione…',
    driveError: 'Errore Drive',
    driveNotConnected: 'Google Drive non è collegato',
    driveErrorTitle: (err) => `${err} — clic per la diagnostica`,
    driveErrorAria: (err) => `Errore Drive: ${err}. Clic per la diagnostica.`,
    local: 'Locale',
    localTitle: 'Sync cloud disattivato — clic per collegare Google Drive',
    syncing: 'Sincronizzazione…',
    synced: 'Sincronizzato',
    syncError: 'Errore di sync',
    pending: (n) => `${n} in sospeso`,
    drive: 'Drive',
    driveTitle: 'Sync Google Drive — clic per la coda dei file',
    driveAria: (label, isError) =>
      `Google Drive: ${label}${
        isError ? ' — clic per la diagnostica' : ' — clic per la coda dei file'
      }`,
  },

  build: {
    copy: 'Copia i dettagli della build',
    copied: 'Dettagli della build copiati',
    copiedBody: 'Incollali nella segnalazione — identificano la build esatta.',
    identityHint: 'Identifica la build esatta. Due deploy non la condividono mai.',
  },

  a11y: {
    syncAnnouncement: (label) => `Sincronizzazione Drive: ${label}`,
    realtimeAnnouncement: (label) => `Collaborazione realtime: ${label}`,
    peersJoined: (names) =>
      names.length === 1
        ? `${names[0]} è entrato nel progetto`
        : `${names.length} persone sono entrate nel progetto: ${names.join(', ')}`,
    peersLeft: (names) =>
      names.length === 1
        ? `${names[0]} ha lasciato il progetto`
        : `${names.length} persone hanno lasciato il progetto`,
    peerAvatar: (name, where, role) =>
      role ? `${name} (${role}) — ${where}` : `${name} — ${where}`,
  },

  syncQueue: {
    title: 'Coda di sincronizzazione',
    close: 'Chiudi la coda di sincronizzazione',
    syncNow: 'Sincronizza ora',
    syncNowTitle: 'Scarica da Drive, poi carica ciò che è cambiato qui',
    clear: 'Pulisci i completati',
    lastSync: (ago) => `Ultimo sync ${ago}`,
    files: (settled, total) => `${settled} di ${total} file`,
    waiting: (n) => `${n} modific${n === 1 ? 'a' : 'he'} da inviare`,
    empty: 'Nessun trasferimento in corso.',
    emptyHint: 'Ogni file mosso da un sync compare qui, con i byte trasferiti.',
    failed: (n) => `${n} non riuscit${n === 1 ? 'o' : 'i'}`,
    upload: 'Caricamento',
    download: 'Scaricamento',
    kind: {
      project: 'Progetto',
      doc: 'Documento',
      companion: 'Copia leggibile',
      sheet: 'Foglio',
      code: 'Codice',
      asset: 'Risorsa',
      backup: 'Backup conflitto',
      scene: 'Scena 3D',
      mesh: 'Mesh 3D',
    },
    conflictCopy: (title) => `${title} (copia in conflitto)`,
    state: {
      queued: 'In coda',
      active: 'In trasferimento',
      done: 'Completato',
      error: 'Non riuscito',
      skipped: 'Saltato',
    },
    reason: {
      'no-local-copy': 'non presente su questo dispositivo',
      'missing-on-drive': 'non presente su Drive',
      'not-the-recorded-file': 'la copia su Drive non è il file registrato',
    },
    unmeasured: 'dimensione ignota',
    bytesOf: (loaded, total) => `${loaded} di ${total}`,
  },

  aiQueue: {
    title: 'Coda di creazione',
    close: 'Chiudi la coda di creazione',
    running: (n) => (n === 1 ? '1 in corso' : `${n} in corso`),
    idle: 'Nessuna generazione in corso',
    empty: 'Nessuna generazione in corso.',
    emptyHint:
      'Ogni lavoro AI avviato da questo browser compare qui: a che punto è, quanto gli manca e la cartella in cui finirà.',
    elapsed: 'Trascorso',
    remaining: 'Rimanente',
    atMost: (duration) => `≤ ${duration}`,
    projectedTitle: 'Stimato dal progresso che questo lavoro ha riportato finora',
    ceilingTitle:
      'Non è una previsione: è il massimo che questa azione può durare prima di andare in timeout. La stima vera arriva quando il lavoro riporta il suo progresso.',
    unknown: '—',
    unknownTitle: 'Questo lavoro ha superato il tempo che gli era stato dato: non c’è più niente di vero da dire.',
    destination: 'Destinazione',
    destAssets: (project) => `${project} · File`,
    destAssetsDrive: (path) => `Salvato in questo browser, poi copiato su ${path}`,
    destAssetsLocal:
      'Salvato in questo browser. Collegando Drive viene copiato anche lì.',
    destScene: (project) => `Foto · ${project}`,
    destSceneTitle:
      'Un set non è un file ma una struttura: va direttamente in modalità Foto e resta con il progetto.',
    destInline: "Torna nell'editor",
    destInlineTitle: 'Questa azione risponde con del testo. Non scrive niente in una cartella.',
    finished: 'Completate',
    took: (duration) => `durata ${duration}`,
    openPanel: 'Pannello AI',
    openPanelTitle: 'Azioni, costo e privacy',
  },

  profile: {
    signIn: 'Accedi',
    signInTitle: 'Accedi',
    signOut: 'Esci',
    lock: 'Blocca ora',
    lockTitle: 'Chiude i dati di questo dispositivo in ogni scheda. Si riaprono con la tua password.',
    exitGuest: 'Esci dalla modalità ospite',
    exitGuestTitle: 'Lascia la modalità ospite e torna alla schermata di accesso',
    accountTitle: (name) => `${name} — account`,
    localOnlyAccount: 'account solo locale',
    connectedServices: 'Servizi collegati',
    connect: 'Collega',
    manage: 'Gestisci',
    connected: 'collegato',
    off: 'inattivo',
    driveFolder: (folder) => `cartella “${folder}”`,
    driveNeedsOAuth: 'richiede configurazione OAuth',
    driveConnecting: 'connessione…',
    driveNotConnected: 'non collegato',
    githubDetail: (login) => `@${login} · sync codice`,
    githubCodeOnly: 'solo sync del codice',
    cloudSync: 'Sync cloud',
    syncNow: 'Sincronizza ora',
    fix: 'Risolvi',
    lastSync: (ago, pending) =>
      `ultimo sync ${ago}${pending ? ` · ${pending} in sospeso` : ''}`,
    conflicts: (n) =>
      `${n} conflitt${
        n > 1 ? 'i risolti' : 'o risolto'
      } (ha vinto il più recente; le copie precedenti restano su Drive)`,
    status: {
      idle: 'In attesa di modifiche',
      connecting: 'Connessione a Drive…',
      syncing: 'Sincronizzazione…',
      synced: 'Aggiornato',
      offline: 'Offline — riprenderà',
      error: 'Errore di sync',
      disabled: 'Sync cloud disattivato',
    } as Record<string, string>,
    language: 'Lingua',
    english: 'English',
    italian: 'Italiano',
    admin: 'Amministrazione piattaforma',
    adminTitle: 'Apri la superficie di amministrazione della piattaforma',
  },

  admin: {
    surface: 'Amministrazione',
    banner: (address) => `Amministrazione — stai agendo come ${address}`,
    bannerHint: 'Stai guardando i progetti di altre persone, non i tuoi.',
    leave: 'Esci da amministrazione',
    leaveTitle: 'Esci dall’amministrazione e torna alla dashboard',
    left: 'Amministrazione chiusa.',
    refused:
      'L’amministrazione non è più disponibile per questo account. Sei tornato alla dashboard.',
    empty: 'Non c’è ancora niente da mostrare.',
    emptyHint: 'Scegli un progetto da ispezionare.',
    panes: {
      label: 'Sezioni di amministrazione',
      projects: 'Progetti',
      inspect: 'Ispettore',
      report: 'Rapporto',
      resources: 'Risorse',
      invites: 'Inviti',
      recovery: 'Recupero',
      identity: 'Identità',
    },

    projects: {
      title: 'Progetti',
      hint: 'Tutti i progetti nominati da un archivio di questo deployment. Niente qui ripara niente.',
      counters: {
        total: 'progetti',
        findings: 'con anomalie',
        pending: 'inviti in sospeso',
        legacy: 'con identità legacy',
      },
      filters: {
        search: 'Cerca',
        searchHint: 'Nome progetto, id, proprietario o indirizzo di un membro',
        status: 'Coerenza',
        role: 'Contiene il ruolo',
        inviteStatus: 'Ha un invito',
        owner: 'Indirizzo del proprietario',
        activeSince: 'Attivo dal',
        activeUntil: 'Attivo fino al',
        any: 'Qualsiasi',
        findingsOnly: 'Solo con anomalie',
        healthyOnly: 'Niente da fare',
        pendingInvites: 'Inviti in sospeso',
        legacyIdentities: 'Identità legacy/locali',
        ownerless: 'Senza proprietario',
        unclaimedSlots: 'Slot non reclamati',
        includeDeleted: 'Includi eliminati',
        clear: 'Azzera i filtri',
        refresh: 'Aggiorna',
      },
      columns: {
        name: 'Nome',
        projectId: 'Id progetto',
        owner: 'Proprietario',
        members: 'Membri',
        invites: 'Inviti',
        acl: 'Coerenza',
        activity: 'Ultima attività',
        state: 'Stato',
        actions: 'Azioni',
      },
      status: {
        deleted: 'Eliminato',
        members: 'Membri',
        'owner-missing': 'Nessun proprietario nella ACL',
        'invites-only': 'Solo inviti',
        'index-only': 'Mai condiviso',
        unknown: 'Sconosciuto a ogni archivio',
      } as Record<string, string>,
      state: {
        live: 'Attivo',
        trashed: 'In un cestino',
        deleted: 'Eliminato',
      },
      unnamed: 'Nessun nome pubblicato',
      nameDisagreement: (n) => `${n} nomi diversi pubblicati`,
      nameDisagreementWhy:
        'Ogni account archivia un progetto col proprio nome, quindi un progetto ' +
        'condiviso ha un nome per membro. Questo è il più recente.',
      ownerMissing: 'Proprietario mancante',
      legacyBadge: 'Identità legacy/locali',
      noActivity: 'Mai',
      unclaimed: (n) => `${n} non reclamati`,
      invitesCell: (pending, accepted, revoked) =>
        `${pending} in sospeso, ${accepted} accettati, ${revoked} revocati`,
      findings: (n) => `${n} ${n === 1 ? 'anomalia' : 'anomalie'}`,
      range: (from, to, total) => `${from}–${to} di ${total}`,
      previous: 'Precedente',
      next: 'Successiva',
      loading: 'Caricamento…',
      empty: 'Nessun archivio di questo deployment nomina ancora un progetto.',
      emptyFiltered: 'Nessun progetto corrisponde a questi filtri.',
      inspect: 'Ispeziona',
      open: 'Apri',

      drawer: {
        label: (projectId) => `Progetto ${projectId}`,
        close: 'Chiudi',
        sections: {
          identity: 'Progetto',
          links: 'Vai a',
          membership: 'Membri',
          invitations: 'Inviti',
          acl: 'Postgres e tempo reale',
          audit: 'Ultime azioni amministrative',
        },
        fields: {
          owner: 'Proprietario',
          status: 'Coerenza',
          verdict: 'Verdetto, stanza inclusa',
          members: 'Membri',
          activity: 'Ultima attivit\u00e0',
          trashed: 'Stato',
        },
        nameSource:
          'Il nome viene dall\u2019indice dell\u2019account: \u00e8 quello che un dispositivo dichiara del proprio albero. Sull\u2019accesso decide solo la ACL.',
        reconcileHint:
          'La riconciliazione \u00e8 il flusso in due fasi di Recupero: prima il diff, poi la scelta del lato vincente indirizzo per indirizzo, e niente viene applicato senza essere stato mostrato.',
        links: {
          inspect: 'Ispettore',
          report: 'Rapporto',
          invites: 'Inviti',
          recovery: 'Recupero',
          identity: 'Diagnostica',
        },
        membership: {
          address: 'Indirizzo',
          postgres: 'Postgres',
          room: 'Tempo reale',
          identity: 'Identit\u00e0',
          actions: 'Verifiche di identit\u00e0',
        },
        kind: {
          account: 'Account reale',
          'local-placeholder': 'Segnaposto locale',
          guest: 'Ospite',
          unresolved: 'Non raggiunge alcun account',
          'stale-binding': 'Collegato all\u2019account sbagliato',
        } as Record<string, string>,
        facts: {
          persistent: 'persistente',
          notPersistent: 'non persistente',
          removable: 'rimovibile',
          notRemovable: 'non rimovibile da qui',
          linkable: 'collegabile a un account',
          notLinkable: 'non collegabile',
        },
        mismatch: 'I due archivi non sono d\u2019accordo su questo indirizzo.',
        noMembers: 'Nessun archivio nomina qualcuno in questo progetto.',
        noConflicts: 'I due archivi concordano su ogni indirizzo.',
        noAudit: 'Non \u00e8 successo niente di amministrativo a questo progetto.',
        noActor: 'nessun operatore',
        noAddress: 'nessun indirizzo',
        reset: 'Reimposta lo stato di collaborazione',
        deleteSection: 'Elimina definitivamente',
      },

      reset: {
        depth: 'Fin dove arriva',
        depths: {
          collaboration: 'Stato di collaborazione',
          project: 'Progetto, solo proprietario',
        } as Record<string, string>,
        depthHint: {
          collaboration:
            'Solo l\u2019accesso: tutti tranne il proprietario lo perdono, ogni invito in sospeso viene ritirato e le sessioni attive delle persone rimosse finiscono subito invece che al prossimo rinnovo del token.',
          project:
            'Tutto quanto sopra, e poi le righe d\u2019albero obsolete che descrivono questo progetto negli account che non possono pi\u00f9 aprirlo. Rifiutato se il proprietario \u00e8 un segnaposto, perch\u00e9 \u201csolo proprietario\u201d non \u00e8 uno stato coerente se nessuno pu\u00f2 accedere come tale.',
        } as Record<string, string>,
        forgets: (n) =>
          `${n} ${n === 1 ? 'riga d\u2019albero obsoleta viene rimossa' : 'righe d\u2019albero obsolete vengono rimosse'} dagli account che non possono pi\u00f9 aprire questo progetto.`,
        forgotten: (n) => `${n} righe d\u2019albero obsolete rimosse.`,
        problem: {
          'owner-is-placeholder':
            'Il proprietario \u00e8 un segnaposto, non un account: nessuno potr\u00e0 mai accedere come tale, quindi il progetto non pu\u00f2 restare con il solo proprietario. Assegna prima un proprietario reale, oppure reimposta solo lo stato di collaborazione.',
        } as Record<string, string>,
        notContent:
          'Documenti, board, fogli e file non vengono toccati: il server non ne conserva nessuno e le copie che esistono appartengono a chi le ha create.',
        hint: 'Mantiene il progetto e il suo proprietario. Tutti gli altri perdono l\u2019accesso, ogni invito in sospeso viene ritirato e le sessioni attive delle persone rimosse vengono chiuse subito invece di scadere da sole.',
        plan: 'Pianifica il reset',
        planning: 'Pianificazione\u2026',
        replan: 'Pianifica di nuovo',
        apply: 'Applica questo reset',
        applying: 'Reset in corso\u2026',
        applied: 'Stato di collaborazione reimpostato.',
        keepsOwner: (email) => `${email} resta il proprietario del progetto.`,
        removes: (n) => `${n} ${n === 1 ? 'persona perde' : 'persone perdono'} l\u2019accesso`,
        revokes: (n) =>
          `${n} ${n === 1 ? 'invito in sospeso viene ritirato' : 'inviti in sospeso vengono ritirati'}`,
        noop: 'Niente da fare: il proprietario \u00e8 gi\u00e0 l\u2019unico membro e non c\u2019\u00e8 niente in sospeso.',
        effect:
          'Nessun documento, board, foglio o file viene toccato. Cambia chi pu\u00f2 aprire il progetto, non quello che c\u2019\u00e8 dentro.',
        revoked: (n) => `${n} ritirati.`,
        tokens: (n) =>
          `${n} ${n === 1 ? 'sessione attiva chiusa' : 'sessioni attive chiuse'} subito invece che al prossimo rinnovo del token.`,
      },

      bulk: {
        label: 'Azioni multiple',
        selected: (n) => `${n} selezionati`,
        select: 'Seleziona questo progetto',
        selectAll: 'Seleziona tutti i progetti di questa pagina',
        clear: 'Azzera la selezione',
        running: 'In corso\u2026',
        ops: {
          'reconcile-preview': 'Anteprima riconciliazione',
          'revoke-pending': 'Ritira gli inviti in sospeso',
          'reset-plan': 'Anteprima del reset',
          'reset-apply': 'Reimposta lo stato di collaborazione',
        } as Record<string, string>,
        export: 'Esporta la diagnostica',
        exported: (n) => `Diagnostica esportata per ${n} progetti.`,
        done: (ok, total) => `${ok} progetti su ${total}.`,
        removes: (n) => `${n} rimossi`,
        revokes: (n) => `${n} ritirati`,
        conflicts: (n) => `${n} disaccordi`,
        unknownFailure: 'non riuscito',
        noBulkDelete:
          'L\u2019eliminazione definitiva non ha una forma multipla. Ognuna richiede che si scriva il suo id progetto, quindi cinquanta eliminazioni sono cinquanta conferme: \u00e8 il punto, non una dimenticanza.',
      },

      delete: {
        hint: 'Registra una lapide: il progetto smette di esistere per Lattice, un client che era offline non pu\u00f2 riportarlo indietro alla riconnessione e un client sincronizzato elimina la copia locale.',
        plan: 'Pianifica l\u2019eliminazione',
        planning: 'Pianificazione\u2026',
        replan: 'Pianifica di nuovo',
        apply: 'Elimina questo progetto',
        deleting: 'Eliminazione in corso\u2026',
        deleted: 'Progetto eliminato.',
        owner: (email) => `Di propriet\u00e0 di ${email}.`,
        members: (n) => `${n} ${n === 1 ? 'membership rimossa' : 'membership rimosse'}`,
        invites: (n) =>
          `${n} ${n === 1 ? 'invito in sospeso ritirato' : 'inviti in sospeso ritirati'}`,
        trees: (n) =>
          `${n} ${n === 1 ? 'account perde' : 'account perdono'} questo progetto dal proprio albero.`,
        summary: (members, invites, trees) =>
          `${members} membership, ${invites} inviti, ${trees} righe d\u2019albero.`,
        storage: (deleted, retained) =>
          `${deleted} ${deleted === 1 ? 'file rimosso' : 'file rimossi'} dallo storage${retained ? `; ${retained} ${retained === 1 ? 'conservato' : 'conservati'} finch\u00e9 dura la conservazione di un job` : ''}.`,
        remainsTitle: 'Cosa NON viene eliminato',
        remains: {
          audit:
            'Il registro di audit. Di proposito: un registro che un\u2019eliminazione potesse cancellare non proverebbe niente.',
          tombstone:
            'La lapide stessa, per sempre: \u00e8 ci\u00f2 che impedisce al progetto di tornare.',
          'offline-copies':
            'Le copie sui dispositivi che non si riconnettono mai. Niente pu\u00f2 raggiungerle.',
          drive:
            'I file nel Google Drive del proprietario. Questo deployment ha un permesso per singolo utente e nessuna credenziale sul Drive di altri.',
          'retained-objects':
            'Gli input e i risultati di un job nello storage di questo deployment, finch\u00e9 dura la loro conservazione: fino a una settimana dopo l\u2019ultimo job del progetto. Tutto il resto che il progetto vi aveva salvato viene eliminato con lui.',
        } as Record<string, string>,
        irreversible:
          'Non si torna indietro. La tabella delle lapidi \u00e8 in sola aggiunta, nei permessi oltre che nel codice, perch\u00e9 un\u2019eliminazione che un operatore potesse revocare in silenzio sarebbe un\u2019eliminazione su cui non si pu\u00f2 contare.',
        typeToConfirm: (phrase) => `Scrivi ${phrase} per confermare`,
        deletedOn: (when) => `Eliminato il ${when}.`,
        problem: {
          'unknown-project': 'Nessun archivio di questo deployment nomina quel progetto.',
          'already-deleted': 'Questo progetto \u00e8 gi\u00e0 eliminato.',
        } as Record<string, string>,
      },
    },

    stepUp: {
      title: 'Conferma questa azione',
      body: (address) =>
        `Questa azione modifica il progetto di un’altra persona. Inserisci il codice di sei cifre inviato a ${address}.`,
      minutes: (n) => `La conferma dura ${n} minuti e non si estende con l’uso.`,
      code: 'Codice di conferma',
      operator: 'Operatore',
      send: 'Invia un codice',
      sending: 'Invio…',
      resend: 'Invia un altro codice',
      confirm: 'Conferma',
      confirming: 'Conferma in corso…',
      cancel: 'Annulla',
      bad: 'Il codice non è valido. Richiedine uno nuovo.',
      unavailable:
        'Questo server non può inviare un codice di conferma, quindi qui l’azione non è disponibile.',
      done: 'Confermato.',
    },

    invites: {
      title: 'Inviti',
      hint: 'Cosa ha offerto questo progetto. Funziona anche quando la ACL è ciò che è rotto.',
      projectId: 'Id progetto',
      load: 'Carica',
      loading: 'Caricamento…',
      none: 'Questo progetto non ha offerto inviti.',
      revoke: 'Revoca',
      revoking: 'Revoca in corso…',
      revoked: 'Invito revocato.',
      resend: 'Invia di nuovo',
      resending: 'Invio…',
      resent: 'Invito inviato di nuovo.',
      delivery: {
        sent: 'Consegnato al provider.',
        failed: 'Il messaggio non è stato inviato.',
        unavailable: 'Nessun backend di posta su questo deploy — non è stato inviato nulla.',
      } as Record<string, string>,
      expiredNoResend:
        'Scaduto. Un amministratore non può reinviarlo dall’esterno del progetto: estenderebbe una concessione ormai decaduta. Revocalo e chiedi a chi lo ha inviato di invitare di nuovo.',
      checkAddress: 'Indirizzo da verificare',
      claim: {
        title: 'Chi rivendica questo indirizzo',
        none: 'Nessun archivio dichiara questo indirizzo come membro. Un invito non verrebbe rifiutato.',
        refused: 'Un invito a questo indirizzo verrebbe rifiutato perché già membro.',
        postgres: (role) => `ACL Postgres: ${role}`,
        room: (role) => `ACL stanza realtime: ${role}`,
        absent: 'non lo nomina',
      },
    },

    recovery: {
      title: 'Recupero appartenenze',
      hint: 'Pianifica il diff, leggilo, poi applicalo. L’applicazione è rifiutata se qualcosa è cambiato nel frattempo.',
      projectId: 'Id progetto',
      intent: 'Cosa fare',
      address: 'Indirizzo',
      role: 'Ruolo',
      plan: 'Pianifica',
      planning: 'Pianificazione…',
      apply: 'Applica questo piano',
      applying: 'Applicazione…',
      applied: 'Applicato.',
      replan: 'Pianifica di nuovo',
      kinds: {
        reconcile: 'Riconcilia i due archivi',
        remove: 'Rimuovi un membro',
        'set-role': 'Cambia un ruolo',
        reset: 'Azzera lasciando solo il proprietario',
      } as Record<string, string>,
      kindHint: {
        reconcile:
          'Fai convergere Postgres e la stanza realtime. Scegli tu il lato vincente per ogni indirizzo su cui non concordano.',
        remove: 'Togli un indirizzo da entrambi gli archivi, in un solo piano.',
        'set-role': 'Cambia il ruolo di un indirizzo in entrambi gli archivi.',
        reset:
          'L’azione più distruttiva qui: ogni collaboratore tranne il proprietario perde l’accesso e va invitato di nuovo.',
      } as Record<string, string>,
      columns: {
        postgres: 'Postgres',
        room: 'Stanza',
        next: 'Dopo',
      },
      absent: '—',
      removedNone: 'Nessuno perde l’accesso.',
      removed: (emails) =>
        `${emails.length} ${emails.length === 1 ? 'persona perde' : 'persone perdono'} l’accesso: ${emails.join(', ')}`,
      winner: (email) => `Lato vincente per ${email}`,
      keepPostgres: 'Postgres',
      keepRoom: 'Stanza',
      problem: {
        'no-owner':
          'Lascerebbe la ACL salvata senza proprietario, cioè il bug originale. Rifiutato.',
        'no-owner-to-keep':
          'Nessuno dei due archivi nomina un proprietario, quindi non c’è nulla a cui azzerare.',
        'unknown-address': 'Nessuno dei due archivi nomina quell’indirizzo.',
        'no-membership': 'Nessuno dei due archivi contiene appartenenze per questo progetto.',
      } as Record<string, string>,
      wroteBoth: 'Scritto su Postgres e sulla stanza realtime.',
      wrotePostgres:
        'Scritto su Postgres. Questo deploy non ha un backend realtime, quindi non c’era una stanza da scrivere.',
    },

    identity: {
      title: 'Diagnostica identità',
      hint: 'Un indirizzo o un id utente, e tutti gli account che raggiunge. Riscrivere una ACL non risolve ciò che è sbagliato qui.',
      query: 'Indirizzo o id utente',
      look: 'Diagnostica',
      looking: 'Lettura…',
      userRow: (id) => `Riga utente ${id}`,
      identities: 'Modi di accedere',
      bindings: 'Appartenenze associate a questa riga',
      noBindings: 'Nessuna appartenenza punta a questa riga.',
      sessions: (n) => `${n} ${n === 1 ? 'sessione attiva' : 'sessioni attive'}`,
      verified: 'verificata',
      unverified: 'non verificata — non risolve a nessuno',
      placeholder: 'segnaposto — nessun subject del provider registrato',
      findings: {
        'multiple-user-rows':
          'Questo indirizzo raggiunge più di un account. È questo il problema: due percorsi di accesso hanno creato due righe utente, e solo una è la persona che accede.',
        'unverified-only':
          'Tutte le identità che portano questo indirizzo non sono verificate, quindi non risolve a nessuno.',
        'no-user-row': 'Nessuna identità porta questo valore.',
        'stale-binding':
          'Un’appartenenza punta a una riga utente che non possiede più l’indirizzo con cui lo slot era stato aperto.',
      } as Record<string, string>,
      unlink: 'Scollega forzatamente',
      unlinkPlan: 'Pianifica lo scollegamento',
      unlinkPlanning: 'Pianificazione…',
      unlinkApply: 'Applica lo scollegamento',
      unlinkApplying: 'Scollegamento…',
      unlinkDone: 'Identità scollegata.',
      unlinkEffect:
        'Stacca un modo di accedere. Nessun account, progetto, appartenenza o contenuto viene rimosso.',
      clears: (n) =>
        `${n} ${n === 1 ? 'puntatore di appartenenza verrà azzerato' : 'puntatori di appartenenza verranno azzerati'}. La ACL mantiene indirizzi e ruoli.`,
      endsSessions: (n) =>
        `${n} ${n === 1 ? 'sessione attiva termina' : 'sessioni attive terminano'} — una sessione che tiene la vecchia risoluzione è il bug che continua.`,
      problem: {
        'unknown-identity': 'Quell’account non possiede più questa identità.',
        'last-verified-identity':
          'È l’ultimo modo verificato per entrare nell’account. Staccarlo chiuderebbe fuori il proprietario dal proprio lavoro, quindi è rifiutato.',
      } as Record<string, string>,
    },

    inspect: {
      title: 'Ispettore progetto',
      hint: 'Cosa contiene ciascun archivio, uno accanto all’altro. Qui non si ripara niente.',
      projectId: 'Id progetto',
      look: 'Ispeziona',
      looking: 'Lettura…',
      readAt: (when) => `letto alle ${when}`,
      postgres: 'ACL su Postgres',
      room: 'ACL della stanza realtime',
      invitations: 'Inviti',
      owner: 'Proprietario',
      noOwner: 'nessun proprietario in questo archivio',
      state: {
        unconfigured:
          'Questo deploy non ha un backend realtime, quindi non esiste una ACL di stanza.',
        absent: 'Questo archivio non ha alcun record per questo progetto.',
        empty: 'Qui esiste un record e non nomina nessuno.',
        present: (n) => `${n} ${n === 1 ? 'indirizzo' : 'indirizzi'}`,
      },
      bound: (userId) => `associato a ${userId}`,
      unbound: 'non reclamato — risponde ancora all’indirizzo',
      resolves: (userId) => `l’indirizzo risolve a ${userId}`,
      resolvesToNobody: 'nessun utente possiede questo indirizzo',
      noInvitations: 'Questo progetto non ha mai offerto un invito.',
      invitedBy: (name) => `invitato da ${name}`,
      expires: (when) => `scade ${when}`,
      stored: (status) => `salvato come ${status}`,
      status: {
        pending: 'In sospeso',
        accepted: 'Accettato',
        declined: 'Rifiutato',
        revoked: 'Revocato',
        expired: 'Scaduto',
      } as Record<InviteStatus, string>,
      notFound: 'Nessun progetto con questo id è noto a qualche archivio.',
    },

    report: {
      title: 'Rapporto discrepanze',
      hint: 'Un verdetto per progetto, dall’archivio ACL e dal registro di audit. Qui non si ripara niente.',
      run: 'Esegui il rapporto',
      running: 'Scansione…',
      scanned: (n) => `${n} ${n === 1 ? 'progetto analizzato' : 'progetti analizzati'}`,
      alsoInspect: 'Id da includere, separati da virgola',
      healthy: 'Niente da fare',
      damaged: (n) => `${n} ${n === 1 ? 'segnalazione' : 'segnalazioni'}`,
      none: 'Nessun progetto di questa scansione richiede interventi.',
      healsIn: (count, hours) => `riparato ${count} volte nelle ultime ${hours}h`,
      conflictOn: (email) => `disaccordo su ${email}`,
      absentRole: '—',
      verdict: {
        converged: 'Convergente',
        'partial-postgres': 'ACL Postgres parziale',
        'postgres-only': 'Solo Postgres',
        'room-only': 'Solo stanza',
        divergent: 'Divergente',
        'repeatedly-healed': 'Riparato ripetutamente',
      } as Record<string, string>,
      advice: {
        converged: 'Gli archivi concordano. Niente da fare.',
        'partial-postgres':
          'Una ACL salvata senza proprietario — l’impronta del bug originale. Aprire il progetto la ripara da sola; ricontrolla il rapporto dopo.',
        'postgres-only':
          'Normale. Questo progetto non ha mai aperto una sessione realtime, quindi non c’è una ACL di stanza con cui essere in disaccordo.',
        'room-only':
          'L’appartenenza esiste solo nella stanza realtime. Riconciliala su Postgres prima che qualcos’altro scriva una ACL parziale.',
        divergent:
          'Entrambi gli archivi sono popolati e in disaccordo. Nessun percorso esistente lo ripara: il merge sceglierebbe un lato in silenzio, quindi scegli tu il vincitore.',
        'repeatedly-healed':
          'La riparazione continua a ripartire: qualcosa continua a rompere questo progetto. Trova chi scrive prima di riconciliare di nuovo.',
      } as Record<string, string>,
    },
  },

  roles: {
    owner: 'Proprietario',
    admin: 'Admin del progetto',
    editor: 'Editor',
    commenter: 'Commentatore',
    viewer: 'Visualizzatore',
  } as Record<CollabRole, string>,

  roleDesc: {
    owner: 'Accesso completo — elimina il progetto, trasferisci la proprietà, gestisci tutto',
    admin: 'Gestisci file e membri (tranne il proprietario), modifica tutti i contenuti',
    editor: 'Crea, modifica ed elimina board, documenti, fogli, presentazioni e codice',
    commenter: 'Vedi tutto, aggiungi commenti, risolvi i tuoi commenti',
    viewer: 'Accesso in sola lettura',
  } as Record<CollabRole, string>,

  share: {
    title: (name) => `Condividi “${name}”`,
    subtitle: (role, members, pending) =>
      `Sei ${role} · ${members} membr${members !== 1 ? 'i' : 'o'}${
        pending ? ` · ${pending} in sospeso` : ''
      }`,
    tabMembers: 'Membri',
    tabSettings: 'Impostazioni',
    close: 'Chiudi la finestra di condivisione',
    bannerRealtime: 'Dal vivo per tutti',
    bannerScope: (scope) => `La collaborazione raggiunge ${scope}`,
    invitePlaceholder: 'Invita via email…',
    inviteeEmail: 'Email dell’invitato',
    inviteeRole: 'Ruolo dell’invitato',
    invite: 'Invita',
    cannotManage: 'Il tuo ruolo non può gestire i membri.',
    invalidEmail: 'Indirizzo email non valido',
    inviteEmailed: (email) => `Invito inviato per e-mail a ${email}`,
    inviteEmailedBody: 'Il link è anche negli appunti, se preferisci mandarlo tu.',
    inviteNotReserved: 'L’invito esiste, ma il server non ha prenotato il suo accesso',
    inviteNotReservedBody: (error) =>
      `${error} Finché non lo fa, aprirà il progetto e il backend realtime lo rifiuterà.`,
    inviteNoServerRecord: 'Questo progetto non è ancora condiviso sul server',
    inviteNoServerRecordBody:
      'Un invito creato ora esisterebbe solo in questo browser: nessuna e-mail, e un link che nessun altro può aprire. Apri il progetto una volta con la collaborazione connessa, poi invita.',
    inviteMailFailed: 'L’invito esiste, ma l’e-mail non è partita',
    inviteMailFailedBody:
      'Il link è copiato: mandalo tu, oppure riprova a reinviare più tardi.',
    inviteCreated: (email) => `Invito creato per ${email}`,
    inviteCreatedBody:
      'Link copiato — invialo tu. Funziona ovunque i dati del progetto siano raggiungibili (stesso browser o stesso Drive).',
    you: '(tu)',
    activeAgo: (ago) => `attivo ${ago}`,
    roleForAria: (name) => `Ruolo per ${name}`,
    removeAria: (name) => `Rimuovi ${name}`,
    removeFromProject: 'Rimuovi dal progetto',
    removeTitle: (name) => `Rimuovere ${name}?`,
    removeBody:
      'Perde l’accesso al progetto. I suoi commenti e la sua attività vengono conservati.',
    remove: 'Rimuovi',
    transferTitleFor: (name) => `Trasferisci la proprietà a ${name}`,
    transferToMember: 'Trasferisci la proprietà a questo membro',
    transferTitle: 'Trasferire la proprietà?',
    transferBody: (name) =>
      `${name} diventa il proprietario; tu diventi amministratore. Non potrai annullare l’operazione.`,
    transfer: 'Trasferisci',
    pending: 'in sospeso',
    invitedLine: (role, ago, resent) =>
      `${role} · invitato ${ago}${resent ? ` · reinviato ${resent}` : ''}`,
    copyLink: 'Copia link d’invito',
    copiedTitle: 'Link d’invito copiato',
    copiedBody: 'Invialo alla persona che hai invitato.',
    noLinkTitle: 'Nessun link su questo dispositivo',
    noLinkBody:
      'Il server conserva solo un’impronta del link, quindi il link esiste sul dispositivo che l’ha creato e da nessun’altra parte. Reinvia l’invito per generarne uno nuovo.',
    resendFailed: 'Non è stato possibile reinviare l’invito.',
    resendTitle: 'Reinvia (genera un link nuovo; il precedente smette di funzionare)',
    resendAria: 'Reinvia invito',
    revoke: 'Revoca invito',
    revokeAria: (email) => `Revoca l’invito mandato a ${email}`,
    revokedTitle: 'Invito revocato',
    revokedBody: (email) => `Il link mandato a ${email} non apre più niente.`,
    revokeFailed: 'L’invito non è stato revocato',
    revokeHalfDone: 'Revocato qui, non sul server',
    revokeHalfDoneBody: (email, reason) =>
      `L’invito è ritirato, ma ${email} ha ancora un ruolo prenotato sul server. ${reason}`,
    adminMark: (role, project) =>
      `${role} di “${project}” — può gestire membri e inviti`,
    adminMarkMine: (role, project) =>
      `Sei ${role} di “${project}” — puoi gestire membri e inviti`,
    serverTitle: 'Cosa fa valere il server',
    serverBody:
      'La lista qui sopra è di questo dispositivo. Il token realtime nasce da questa, quindi dove le due non concordano è questa a decidere davvero.',
    serverRefresh: 'Rileggi dal server',
    serverNoRooms:
      'Questo progetto non ha ancora stanze realtime. Le crea il proprietario aprendo il progetto una volta col realtime collegato; fino ad allora nessuno è imposto e nessuno è rifiutato.',
    serverDeniedTitle: 'Il server non ti riconosce qui',
    serverEmpty: 'Il server non elenca nessuno per questo progetto.',
    serverBound: 'confermato',
    serverBoundWhy:
      'L’indirizzo è stato dimostrato da chi ci ha fatto accesso, e lo slot ora risponde solo a lui.',
    serverUnbound: 'prenotato',
    serverUnboundWhy:
      'Prenotato per questo indirizzo; nessuno ha ancora fatto accesso e lo ha reclamato.',
    serverOnly: 'non nella tua lista',
    serverMissingTitle: 'Nella tua lista, non sul server',
    serverMissingBody:
      'Queste persone vedono il progetto e sul loro dispositivo possono modificarlo, e ogni scrittura realtime che fanno viene rifiutata. È la prenotazione dell’indirizzo a rendere vero il permesso.',
    serverReserve: 'Prenota sul server',
    serverReserved: (email) => `${email} ora ha accesso anche sul server.`,
    serverReserveFailed: 'Il server ha rifiutato la prenotazione',
    footerNote:
      'Un invito può essere accettato solo dall’indirizzo a cui è stato mandato. Per vedere l’app con un altro ruolo senza una seconda persona, usa “Anteprima come ruolo” nelle Impostazioni.',
    previewAsRole: 'Anteprima come ruolo',
    previewAsRoleBody:
      'Guarda il progetto come lo vede un membro con un ruolo diverso — board in sola lettura, azioni nascoste, accesso solo commenti. Solo per il proprietario; riguarda solo te.',
    ownerMe: 'Proprietario (io)',
    transport: 'Trasporto collaborazione',
    transportBody:
      'Lattice non finge mai il realtime. Cosa offre davvero ogni trasporto disponibile:',
    active: 'attivo',
    notRunning: 'non attivo',
    realtimeNotConfigured: 'Tempo reale tra dispositivi: qui non disponibile',
    realtimeNotConfiguredBody:
      'Le schede di questo browser modificano già insieme; gli altri dispositivi si sincronizzano con Google Drive. Il tempo reale tra dispositivi lo attiva chi gestisce questa installazione di Lattice.',
    publicLinks: 'Link pubblici',
    publicLinksBody:
      'La condivisione con le persone è basata sui ruoli e applicata dal server: invitale qui sopra e il backend realtime rifiuta tutto ciò che il loro ruolo non consente. I veri link pubblici senza login richiedono un visualizzatore anonimo in sola lettura, non ancora realizzato — nel frattempo condividi una copia: i documenti si esportano in HTML/PDF/DOCX, le presentazioni in PDF/PPTX e l’intero vault in un file .lattice.json. Nulla è mai esposto pubblicamente per impostazione predefinita.',
    rolesHeading: 'Ruoli',
  },

  toolbar: {
    groups: {
      select: 'Strumenti di selezione',
      create: 'Strumenti di creazione',
      history: 'Cronologia',
      annotate: 'Strumenti di annotazione',
      integrate: 'Importazione ed esportazione',
    },
    photo: {
      label: 'Strumenti foto',
      select: 'Seleziona',
      selectTip: 'Strumento selezione',
      pan: 'Sposta',
      panTip: 'Strumento mano, o tieni premuto Spazio',
      addCamera: 'Aggiungi camera',
      addLight: 'Aggiungi fonte di luce',
      addPerson: 'Aggiungi persona',
      addProp: 'Aggiungi oggetto di scena',
      undo: 'Annulla',
      redo: 'Ripristina',
      importScene: 'Importa scena JSON',
      exportScene: 'Esporta scena come JSON',
      ai: 'Assistente AI',
      aiTip: 'Set designer AI',
    },
    bar: {
      modes: 'Modalità della barra',
      mode: { board: 'Board', document: 'Documento', ai: 'AI' },
      modeLabel: (name) => `Modalità ${name}`,
      quick: 'Azioni rapide',
      moreActions: 'Altre azioni',
      undo: 'Annulla',
      redo: 'Ripeti',
      versions: 'Versioni…',
      findCommand: 'Cerca comando…',
      importFiles: 'Importa file…',
      comments: 'Commenti',
      addComment: 'Aggiungi commento',
      discussions: 'Discussioni',
      newSection: 'Nuova sezione',
      quickDocument: 'Documento',
      references: 'Riferimenti',
      link: 'Link…',
      webPage: 'Pagina web…',
      traceArtboard: 'Artboard Trace…',
      model3d: 'Modello 3D…',
      photoScene: 'Scena fotografica…',
      write: 'Scrittura',
      insert: 'Inserisci',
      aiActions: 'Azioni AI',
      comfy: 'ComfyUI',
      queue: 'Coda',
      storage: 'Archivio remoto',
      openTools: (name) => `Apri gli strumenti ${name}`,
    },
    board: {
      label: 'Strumenti board',
      select: 'Seleziona',
      selectTip: 'Seleziona — trascina la tela vuota per spostarti, Maiusc e trascina per selezionare',
      hand: 'Mano',
      handTip: 'Mano — trascina ovunque per spostarti sulla board, anche sopra le card',
      openPointerTools: 'Apri strumenti selezione e mano',
      section: 'Sezione',
      sectionTip: 'Aggiungi sezione — un gruppo con etichetta sulla board',
      note: 'Nota',
      document: 'Documento',
      spreadsheet: 'Foglio di calcolo',
      presentation: 'Presentazione',
      code: 'Codice',
      image: 'Immagine',
      video: 'Video',
      threeD: '3D',
      photo: 'Foto',
      link: 'Link',
      webEmbed: 'Incorpora pagina web',
      import: 'Importa',
      comment: 'Commento',
      commentTip: 'Commento — clic per fissare, trascina per commentare un’area',
      moreTools: 'Altri strumenti board',
      openCardTools: 'Apri strumenti card',
      openMediaTools: 'Apri strumenti media, incorporamento e importazione',
      addTool: (tool) => `Aggiungi ${tool.toLowerCase()}`,
    },
    document: {
      label: 'Formattazione documento',
      groups: {
        textStyle: 'Stile del testo',
        lists: 'Elenchi',
        blocks: 'Blocchi',
        insert: 'Inserisci',
      },
      undo: 'Annulla',
      redo: 'Ripristina',
      blockType: 'Tipo di blocco',
      text: 'Testo',
      heading: (level) => `Titolo ${level}`,
      bold: 'Grassetto',
      italic: 'Corsivo',
      underline: 'Sottolineato',
      strike: 'Barrato',
      inlineCode: 'Codice inline',
      link: 'Link',
      bulletList: 'Elenco puntato',
      numberedList: 'Elenco numerato',
      checklist: 'Elenco di controllo',
      quote: 'Citazione',
      codeBlock: 'Blocco di codice',
      callout: 'Riquadro informativo',
      divider: 'Separatore',
      insertTable: 'Inserisci tabella',
      insertImage: 'Inserisci immagine',
      embedAsset: 'Incorpora file',
      table: {
        group: 'Tabella',
        addRow: 'Aggiungi riga sotto',
        addColumn: 'Aggiungi colonna a destra',
        deleteRow: 'Elimina riga',
        deleteColumn: 'Elimina colonna',
        headerRow: 'Attiva/disattiva riga di intestazione',
        deleteTable: 'Elimina tabella',
      },
      linkPrompt: {
        title: 'Link',
        body: 'Incolla un URL, oppure lascia vuoto per rimuovere il link.',
        label: 'URL',
        confirm: 'Applica',
      },
    },
    note: {
      label: 'Azioni nota',
      viewGroup: 'Vista',
      write: 'Scrivi',
      preview: 'Anteprima',
      exportMd: 'Esporta come Markdown',
      promote: 'Promuovi a documento',
      close: 'Chiudi editor',
    },
    sheet: {
      label: 'Formattazione celle',
      groups: {
        clipboard: 'Appunti',
        textStyle: 'Stile del testo',
        colour: 'Colore',
        alignment: 'Allineamento',
        format: 'Formato numero',
        styles: 'Stili cella',
        structure: 'Righe e colonne',
        data: 'Dati',
      },
      paste: 'Incolla',
      cut: 'Taglia',
      copy: 'Copia',
      undo: 'Annulla',
      redo: 'Ripeti',
      bold: 'Grassetto',
      italic: 'Corsivo',
      underline: 'Sottolineato',
      fontFamily: 'Carattere',
      fonts: {
        default: 'Predefinito',
        sans: 'Senza grazie',
        serif: 'Con grazie',
        mono: 'Monospazio',
      },
      fontSize: 'Dimensione carattere',
      textColour: 'Colore testo',
      fillColour: 'Colore sfondo',
      pickColour: (what) => `${what} — clic per scegliere`,
      clearColour: (what) => `Rimuovi ${what.toLowerCase()}`,
      borders: 'Bordi',
      borderKinds: {
        placeholder: 'Bordi…',
        all: 'Tutti i bordi',
        outline: 'Contorno',
        none: 'Nessun bordo',
      },
      alignLeft: 'Allinea a sinistra',
      alignCenter: 'Allinea al centro',
      alignRight: 'Allinea a destra',
      alignTop: 'Allinea in alto',
      alignMiddle: 'Allinea al centro verticalmente',
      alignBottom: 'Allinea in basso',
      wrap: 'Testo a capo',
      numberFormat: 'Formato numero',
      formats: {
        general: 'Generale',
        number: 'Numero 1.234,56',
        integer: 'Intero 1.235',
        percent: 'Percentuale 12,3%',
        currency: 'Valuta €',
        date: 'Data',
        time: 'Ora',
        datetime: 'Data e ora',
      },
      thousands: 'Separatore delle migliaia',
      increaseDecimals: 'Aumenta i decimali',
      decreaseDecimals: 'Riduci i decimali',
      decimalsNow: (n) => `ora ${n} ${n === 1 ? 'cifra decimale' : 'cifre decimali'}`,
      cellStyle: 'Stile cella',
      cellStylePlaceholder: 'Stili cella…',
      cellStyles: {
        normal: 'Normale',
        good: 'Positivo',
        bad: 'Negativo',
        neutral: 'Neutro',
        heading: 'Titolo',
      },
      insertRow: 'Inserisci riga',
      insertRows: (n) => `Inserisci ${n} righe sopra`,
      insertRowOne: 'Inserisci 1 riga sopra',
      deleteRow: 'Elimina riga',
      deleteRowOne: (row) => `Elimina la riga ${row}`,
      deleteRowsRange: (from, to) => `Elimina le righe ${from}–${to}`,
      insertCol: 'Inserisci colonna',
      insertCols: (n) => `Inserisci ${n} colonne a sinistra`,
      insertColOne: 'Inserisci 1 colonna a sinistra',
      deleteCol: 'Elimina colonna',
      deleteColsSelected: 'Elimina le colonne selezionate',
      sortAsc: 'Ordina in modo crescente',
      sortAscTip:
        'Ordina in modo crescente per la colonna attiva — tutta la tabella se è selezionata una sola cella',
      sortDesc: 'Ordina in modo decrescente',
      sortDescTip: 'Ordina in modo decrescente per la colonna attiva',
      dedupe: 'Rimuovi le righe duplicate',
      dedupeDone: (n) => (n === 1 ? 'Rimossa 1 riga duplicata' : `Rimosse ${n} righe duplicate`),
      dedupeNone: 'Nessun duplicato trovato',
      dedupeNoneDetail: 'Ogni riga dell’intervallo è unica.',
      findReplace: 'Trova e sostituisci',
      find: 'Trova',
      replaceWith: 'Sostituisci con',
      matchCase: 'Maiuscole/minuscole',
      replaceAll: 'Sostituisci tutto',
      close: 'Chiudi',
      replaced: (n) => `Sostituito in ${n} ${n === 1 ? 'cella' : 'celle'}`,
      nothingToReplace: 'Niente da sostituire',
      noMatch: (find) => `Nessuna cella corrisponde a “${find}”.`,
    },
    code: {
      tabs: 'File di codice aperti',
      closeTab: (file) => `Chiudi ${file}`,
      closeWorkspace: 'Chiudi il workspace codice',
      fileName: 'Nome file',
      fileNamePlaceholder: 'nomefile',
      language: 'Linguaggio',
      lines: (n) => `${n} righe`,
      editor: 'Editor di codice',
      status: 'Ctrl+F cerca · Ctrl+H sostituisci · le modifiche si salvano da sole nel vault',
      notLinked: 'non collegato',
      linked: (repo, branch) => `${repo} · ${branch}`,
      linkedOffline: (repo, branch) => `${repo} · ${branch} (non connesso)`,
      linkedTitle: (repo, branch) => `Collegato a ${repo} (ramo ${branch})`,
      linkedOfflineTitle: (repo, branch) =>
        `Collegato a ${repo} (ramo ${branch}) — GitHub non è connesso in questa sessione`,
      notLinkedTitle: 'Nessun repository GitHub collegato — apri la finestra GitHub dal menu del profilo',
    },
  },

  tabs: {
    strip: 'Aperti in questo progetto',
    empty: 'Ancora niente di aperto',
    close: (name) => `Chiudi ${name}`,
    next: 'Scheda successiva',
    previous: 'Scheda precedente',
    closeCurrent: 'Chiudi la scheda corrente',
    drawing: 'Disegno',
    image: 'Immagine',
    scene: 'Scena',
    layout: 'Pubblicazione',
    film: 'Film',
    product: 'Prodotto',
    menu: 'Opzioni della scheda',
    newGroup: 'Aggiungi la scheda a un nuovo gruppo',
    toGroup: 'Aggiungi la scheda al gruppo',
    leaveGroup: 'Rimuovi dal gruppo',
    moveLeft: 'Sposta la scheda a sinistra',
    moveRight: 'Sposta la scheda a destra',
    atStart: 'È già la prima',
    atEnd: 'È già l’ultima',
    closeTab: 'Chiudi la scheda',
    group: {
      menu: 'Opzioni del gruppo',
      unnamed: 'Gruppo senza nome',
      unnamedIn: (color) => `Gruppo senza nome (${color.toLowerCase()})`,
      chip: (name, count) => `${name} — ${count} ${count === 1 ? 'scheda' : 'schede'}`,
      name: 'Nome del gruppo',
      rename: 'Rinomina il gruppo',
      color: 'Colore',
      colors: {
        grey: 'Grigio',
        blue: 'Blu',
        red: 'Rosso',
        yellow: 'Giallo',
        green: 'Verde',
        pink: 'Rosa',
        purple: 'Viola',
        cyan: 'Ciano',
        orange: 'Arancione',
      },
      collapse: 'Comprimi il gruppo',
      expand: 'Espandi il gruppo',
      moveLeft: 'Sposta il gruppo a sinistra',
      moveRight: 'Sposta il gruppo a destra',
      atStart: 'È già il primo',
      atEnd: 'È già l’ultimo',
      ungroup: 'Separa il gruppo',
      close: 'Chiudi il gruppo',
    },
  },

  panel: {
    navigation: 'Navigazione',
    inspector: 'Ispettore',
    show: (title) => `Mostra ${title.toLowerCase()}`,
    hide: (title) => `Nascondi ${title.toLowerCase()}`,
    resize: (title) => `Ridimensiona ${title.toLowerCase()}`,
  },

  dashboard: {
    title: 'Home',
    greeting: (name) => {
      const hour = new Date().getHours()
      const part = hour < 12 ? 'Buongiorno' : hour < 18 ? 'Buon pomeriggio' : 'Buonasera'
      return name ? `${part}, ${name}` : part
    },
    overview: 'Il workspace in sintesi',
    boards: 'Board',
    files: 'File',
    storage: 'File importati',
    nothingStored: '0 KB',
    localOnly: 'Vault locale — non esce da questo browser',
    syncedAgo: (when) => `Vault cloud — sincronizzato ${when}`,
    syncPending: 'Vault cloud — non ancora sincronizzato',
    boardCount: (n) => `${n} board`,
    fileCount: (n) => `${n} file`,
    inWorkspace: (workspace) => `in ${workspace}`,
    newProject: 'Nuovo progetto',
    search: 'Cerca',
    searchHint: 'Cerca file, board e progetti',
    recent: 'Recenti',
    starred: 'Preferiti',
    projects: 'Progetti',
    archived: 'Archiviati',
    recentFiles: 'File recenti',
    openRecent: (title, project) => `Apri ${title} in ${project}`,
    openProject: (name) => `Apri il progetto ${name}`,
    updated: (when) => `Aggiornato ${when}`,
    starredBadge: 'Preferito',
    archivedBadge: 'Archiviato',
    noDescription: 'Nessuna descrizione',
    emptyTitle: 'Ancora nessun progetto in questo workspace',
    emptyBody: 'Un progetto contiene le sue board, note, documenti e file.',
    workspaces: 'Workspace',
    projectCount: (n) => `${n} ${n === 1 ? 'progetto' : 'progetti'}`,
  },
  accountIndex: {
    title: 'Non ancora su questo dispositivo',
    why: 'Il tuo account li contiene, e questo browser non li ha scaricati. Aprendone uno arriva qui.',
    rowHint: 'Apri per portarlo su questo dispositivo',
    rowHintLocalOnly: 'Mai condiviso — può inviarlo solo un dispositivo che ce l’ha',
    fetching: 'Recupero…',
    notLocal: 'Non locale',
    unnamed: 'Progetto senza titolo',
    openFailed: 'Non è stato possibile portare qui il progetto',
  },
  workspaceMenu: {
    rename: 'Rinomina',
    changeIcon: 'Cambia icona',
    manageOne: 'Gestisci…',
    archive: 'Archivia',
    unarchive: 'Togli dall’archivio',
    delete: 'Elimina workspace',
    new: 'Nuovo workspace',
    manage: 'Gestisci i workspace…',
    personalWhy:
      'Il workspace personale resta: è dove finiscono i progetti di un workspace eliminato.',
    lastWhy: 'È l’unico workspace oltre a Personale.',
    createTitle: 'Nuovo workspace',
    editTitle: 'Workspace',
    name: 'Nome',
    icon: 'Icona',
    icons: {
      home: 'Casa',
      building: 'Edificio',
      graduation: 'Laurea',
      briefcase: 'Valigetta',
      compass: 'Bussola',
      tools: 'Strumenti',
      globe: 'Globo',
      cinema: 'Cinema',
      puzzle: 'Puzzle',
      lightning: 'Fulmine',
      leaf: 'Foglia',
      telescope: 'Telescopio',
      archive: 'Archivio',
      folder: 'Cartella',
      rocket: 'Razzo',
      bulb: 'Lampadina',
      palette: 'Tavolozza',
      books: 'Libri',
      flask: 'Provetta',
      crane: 'Cantiere',
      target: 'Bersaglio',
      sprout: 'Germoglio',
      microscope: 'Microscopio',
      pencil: 'Matita',
    },
    defaultName: 'Nuovo workspace',
    create: 'Crea workspace',
    save: 'Salva',
    confirmArchiveTitle: (name) => `Archiviare “${name}”?`,
    confirmArchiveBody: (n) =>
      `Smette di comparire nel selettore, e i suoi ${n} ${n === 1 ? 'progetto resta' : 'progetti restano'} esattamente dove sono. Togliendolo dall’archivio torna.`,
    confirmDeleteTitle: (name) => `Eliminare “${name}”?`,
    confirmDeleteBody: (n) =>
      `Non si perde niente: i suoi ${n} ${n === 1 ? 'progetto passa' : 'progetti passano'} al workspace personale. Viene rimosso solo il workspace.`,
  },
  workspaceManager: {
    title: 'Workspace',
    subtitle: 'Cosa contiene ciascuno, chi può raggiungerlo, e come uscirne.',
    close: 'Chiudi',
    listLabel: 'I tuoi workspace',
    people: 'Persone con accesso',
    peopleWhy:
      'In Lattice l’appartenenza è per progetto, non per workspace: qui c’è chi può raggiungere almeno un progetto contenuto, ricavato da quei progetti. Non è l’elenco dei membri del workspace, e si aggiunge qualcuno dalla finestra Condividi di un progetto.',
    noPeople: 'Nessuno fuori da questo account può raggiungere un progetto qui dentro.',
    viaProjects: (n) => `in ${n} ${n === 1 ? 'progetto' : 'progetti'}`,
    projects: 'Progetti',
    projectsWhy:
      'Solo i progetti vivi. Un progetto nel cestino non è più nel workspace, e contarlo qui sarebbe in disaccordo con ogni elenco che lo mostra.',
    storage: 'Archiviazione',
    storageWhy:
      'Misurata sugli asset di questo vault, la stessa cifra riportata dal pannello di archiviazione.',
    storageUnknown: 'non ancora misurata',
    cloudSync: 'Sincronizzazione cloud',
    connected: 'Collegato',
    notConnected: 'Non collegato',
    syncWhy:
      'Riporta la connessione, non l’intenzione: il vault viene replicato per intero.',
    personal: 'Personale',
    archived: 'Archiviato',
    invite: 'Invita',
    inviteWhy: 'Gli inviti si emettono per progetto, dalla finestra Condividi di quel progetto.',
    leave: 'Esci dal workspace',
    leaveWhy:
      'Uscire non è implementato: i progetti che possiedi qui dentro resterebbero senza proprietario, e lasciarli orfani in silenzio è l’unica risposta non difendibile. Trasferisci prima la proprietà dalla finestra Condividi di ogni progetto — la fase che renderà l’appartenenza al workspace un modello vero farà di questo una sola azione.',
    empty: 'Ancora nessun progetto in questo workspace.',
  },
  projectMenu: {
    label: (name) => `Azioni per ${name}`,
    more: (name) => `Altre azioni per ${name}`,
    open: 'Apri',
    openInNewWindow: 'Apri in una nuova finestra',
    star: 'Aggiungi ai preferiti',
    unstar: 'Togli dai preferiti',
    rename: 'Rinomina',
    renameLabel: (name) => `Rinomina ${name}`,
    duplicate: 'Duplica',
    move: 'Sposta in un workspace',
    moveNowhere: 'Non c’è nessun altro posto in cui spostarlo.',
    alreadyHere: 'È già qui',
    share: 'Condividi…',
    copyLink: 'Copia il link del progetto',
    linkCopied: 'Link del progetto copiato',
    archive: 'Archivia',
    unarchive: 'Togli dall’archivio',
    trash: 'Sposta nel cestino',
    undo: 'Annulla',
    readOnly: (role) =>
      `Il tuo ruolo in questo progetto è ${role}, che non può fare questa modifica.`,
    copySuffix: (name) => `${name} copy`,
    duplicating: 'Duplicazione…',
    duplicateFailed: 'Non è stato possibile duplicare il progetto',
  },
  newProject: {
    title: 'Nuovo progetto',
    name: 'Nome',
    defaultName: 'Nuovo progetto',
    workspace: 'Workspace',
    workspaceWhy: 'Dove viene creato. È l’unico momento in cui la risposta è libera.',
    description: 'Descrizione',
    descriptionHint: 'Facoltativa — compare sulla card del progetto',
    icon: 'Icona',
    color: 'Colore',
    customise: 'Personalizza',
    customiseWhat: 'descrizione, icona e colore',
    storage: 'Archiviazione',
    storageInUse: '· in uso',
    storageLocal: 'Vault locale',
    storageLocalWhy: 'Resta in questo browser. Non esce niente da questo dispositivo.',
    storageLocalOff:
      'Non disponibile con la sincronizzazione Drive attiva: il vault è replicato per intero, non progetto per progetto.',
    storageDrive: 'Google Drive',
    storageDriveWhy: 'Replicato nella cartella Lattice del tuo Drive, come tutto il resto di questo vault.',
    storageDriveOff: 'Drive non è collegato. Collegalo dalle impostazioni e ogni progetto qui viene replicato.',
    close: 'Chiudi',
    cancel: 'Annulla',
    create: 'Crea progetto',
  },
  destinations: {
    navLabel: 'Dashboard',
    workspaceLabel: 'Workspace attivo',
    workspaceTrigger: (name) => `Workspace attivo: ${name}`,
    projectCount: (n) => `${n} ${n === 1 ? 'progetto' : 'progetti'}`,
    title: {
      home: 'Home',
      recents: 'Recenti',
      starred: 'Preferiti',
      shared: 'Condivisi con me',
      invites: 'Inviti',
      trash: 'Cestino',
    },
    badge: {
      shared: (n) => `${n} condivisi con te`,
      invites: (n) => `${n} in attesa`,
      trash: (n) => `${n} ${n === 1 ? 'elemento' : 'elementi'} nel cestino`,
    },
    description: {
      home: 'Cosa c’è in questo workspace, e cosa hai aperto per ultimo.',
      recents: 'Cosa hai aperto, dal più recente.',
      starred: 'Cosa hai messo tra i preferiti, e dove si trova.',
      shared: 'A cosa qualcun altro ti ha dato accesso.',
      invites: 'Chi ti sta invitando, e a cosa acconsentiresti.',
      trash: 'Cosa hai eliminato, e quanto tempo ti resta.',
    },
  },
  honest: {
    shared: {
      intro:
        'L’accesso è concesso per progetto, mai per l’intero workspace: stare nel workspace di qualcuno non ti dà i suoi altri progetti.',
      scopeBrowser: 'Questo browser',
      scopeDrive: 'Questo Google Drive',
      scopeBrowserWhy:
        'Condiviso dentro questo profilo browser — visibile solo su questo dispositivo.',
      scopeDriveWhy: 'Ti arriva attraverso la cartella Google Drive del proprietario.',
      unknownOwner: 'Proprietario non registrato',
      notHereYet: 'Condiviso con te',
      notHereYetHint: 'Aprilo per portarlo su questo dispositivo',
      fetching: 'Preparazione…',
      fetchingHint: 'Sto recuperando il progetto da chi lo possiede',
      openShared: 'Apri questo progetto condiviso',
      retry: 'Riprova',
      remove: 'Rimuovi da questo dispositivo',
      failed: {
        'not-a-member': 'Il server non ti elenca più tra i membri di questo progetto.',
        unreachable:
          'Non sono riuscito a contattare il server per verificare il tuo accesso. Riprova.',
        'no-realtime':
          'Questa build non ha un backend realtime, quindi un progetto si può aprire solo su un dispositivo che lo contiene già.',
        timeout:
          'Nessuno online ha una copia da inviare. Chiedi a qualcuno con accesso di aprirlo una volta, poi riprova.',
        refused:
          'Il backend realtime non ti riconosce su questo progetto. Chiedi al proprietario di ricondividerlo.',
      },
      scopeServer: 'server',
      scopeServerWhy:
        'Il server sa che sei un membro. Aprendolo entri nelle stanze realtime del progetto e ne arriva una copia su questo dispositivo.',
      whyPartial:
        'Si possono elencare solo i progetti i cui dati arrivano già a questo browser — condivisi dentro questo profilo, o attraverso una cartella Drive che avete entrambi. L’indice completo richiede un database e una sessione attiva: questo deployment non ha né l’uno né l’altra.',
      empty: 'Nessuno ha condiviso un progetto dentro questo browser o questa cartella Drive.',
      grants: {
        admin:
          'Gestisce membri, ruoli e impostazioni del progetto. Non può eliminare il progetto.',
        editor: 'Crea e modifica board, documenti, note, fogli e codice.',
        commenter: 'Legge tutto e lascia commenti. Non può cambiare i contenuti.',
        viewer: 'Accesso in sola lettura. Non può commentare né modificare.',
      },
      role: (role) => `Ruolo: ${role}`,
    },
    invites: {
      received: 'Ricevuti',
      sent: 'Inviati',
      whyNoInbox:
        'Gli inviti in attesa si leggono dal server, che richiede un database e una sessione attiva. Questo deployment non ha né l’uno né l’altra, quindi scopri un invito aprendone il link.',
      receivedIntro: (addresses) =>
        `Inviti in attesa per gli indirizzi che hai verificato: ${addresses}.`,
      receivedEmpty: 'Non c’è nulla in attesa per te.',
      loading: 'Cerco…',
      invitedBy: (who, role) => `${who} ti ha invitato come ${role}`,
      expires: (when) => `scade ${when}`,
      accept: 'Accetta',
      decline: 'Rifiuta',
      accepted: 'Invito accettato',
      answerFailed: 'Non è stato possibile rispondere a questo invito',
      sentIntro:
        'Gli inviti che hai emesso, raccolti dai progetti che questo dispositivo contiene. La consegna è manuale: copia il link e mandalo tu.',
      sentEmpty: 'Non hai ancora invitato nessuno da questo dispositivo.',
      copyLink: 'Copia il link',
      copied: 'Link copiato',
      status: {
        pending: 'In attesa',
        accepted: 'Accettato',
        declined: 'Rifiutato',
        revoked: 'Revocato',
        expired: 'Scaduto',
      },
      noDeliveryClaim:
        'Continua a non esserci un backend e-mail, quindi qui niente dice consegnato o fallito. La scadenza invece è reale dalla fase 18.1: un invito smette di funzionare due settimane dopo l’invio.',
      invitedTo: (email, project) => `${email} · ${project}`,
    },
  },
  shelves: {
    today: 'Oggi',
    yesterday: 'Ieri',
    workspaceFilter: 'Filtra per workspace',
    allWorkspaces: 'Tutti i workspace',
    noProject: 'Nessun progetto',
    noWorkspace: 'Nessun workspace',
    rowMeta: (project, workspace, when) => `${project} · ${workspace} · ${when}`,
    starredMeta: (kind, project, workspace) =>
      project ? `${kind} · ${project} · ${workspace}` : `${kind} · ${workspace}`,
    kind: {
      project: 'Progetto',
      board: 'Board',
      doc: 'Documento',
      note: 'Nota',
      sheet: 'Foglio di calcolo',
      present: 'Presentazione',
      code: 'File di codice',
      asset: 'File',
    },
    recentsNote: (cap) =>
      `Scritto automaticamente mentre apri le cose, tenuto solo su questo dispositivo e limitato alle ultime ${cap} voci. Non è un backup e non si sincronizza — ciò che vuoi tenere a portata di mano va nei Preferiti.`,
    recentsEmptyTitle: 'Non hai ancora aperto niente',
    recentsEmptyBody: 'Questo elenco si riempie da solo mentre apri board, documenti e file.',
    starredEmptyTitle: 'Nessun preferito',
    starredEmptyBody:
      'La stella su una riga o una card lo fissa qui, da tutti i workspace.',
    noResultsBody: 'Scegli “Tutti i workspace” per rivedere tutto.',
    selectedCount: (n) => `${n} selezionati`,
    unstarSelected: 'Togli dai preferiti',
  },
  states: {
    loading: (what) => `Lettura di ${what}…`,
    errorTitle: (what) => `Impossibile leggere ${what}`,
    errorBody:
      'Non è andato perso niente — i tuoi file sono ancora su questo dispositivo. Ricaricare ricostruisce l’indice.',
    errorAction: 'Ricarica',
    offlineTitle: 'Sei offline',
    offlineBody:
      'Ciò che vive su questo dispositivo si apre comunque. Quello archiviato altrove torna appena torna la connessione.',
    noResultsTitle: 'Nessun elemento corrisponde ai filtri',
    noResultsBody: 'Nessun elemento rientra in ciò a cui hai ristretto.',
    noResultsAction: 'Azzera i filtri',
    unavailableTitle: (what) => `${what} non è ancora disponibile`,
  },
  status: {
    title: 'Stati',
    usage: 'Utilizzo',
    categories: 'Categorie',
    collapse: (state) => `Chiudi ${state}`,
    off: 'off',
    runpod: 'Credito RunPod',
    apiKey: 'Chiave API',
    balance: 'Saldo',
    notSet: 'non impostata',
    spentToday: 'Spesa di oggi',
    spendPerHour: 'Spesa all’ora',
    perHour: (amount) => `${amount}/h`,
    runway: 'Autonomia',
    runwayLine: (hours) =>
      hours < 1 ? 'meno di 1 h' : hours < 48 ? `circa ${Math.round(hours)} h` : `circa ${Math.round(hours / 24)} giorni`,
    runpodRefusedPill: 'rifiutata',
    runpodUnavailablePill: 'non disponibile',
    runpodAdminsOnly: 'Il saldo RunPod del deployment lo vedono solo i suoi amministratori.',
    runpodLoading: 'Chiedo a RunPod…',
    runpodFailed: 'La richiesta non è andata a buon fine. Aprire questa scheda riprova.',
    runpodNoKey: 'Sul server non c’è nessuna chiave RunPod.',
    runpodRefused: 'RunPod ha rifiutato la chiave del server.',
    runpodDown: 'RunPod non ha risposto.',
    runpodReadAt: (time) => `Letto da RunPod alle ${time}.`,
    runpodStale: 'La richiesta più recente è fallita: è l’ultima lettura.',
    runpodWhy:
      'Un trattino è una cifra che RunPod non ha riportato, non zero. Il saldo arriva da un’interfaccia che RunPod ritira nel 2027.',
    system: 'Sistema',
    cpu: 'CPU',
    memory: 'Memoria',
    gpu: 'GPU',
    disk: 'Disco',
    network: 'Rete',
    systemWhy:
      'Il browser non può leggerli senza un host nativo, quindi la riga non riporta niente invece di una stima che sembrerebbe vera.',
    storage: 'Archiviazione',
    storageLine: (size, synced) => `${size} · ${synced ? 'locale, con copia' : 'locale'}`,
    localVault: 'Vault locale',
    assets: 'Asset',
    documents: 'Documenti',
    documentsLine: (n) => `${n} file`,
    vaultLine: (size, files) => `${size} · ${files} file`,
    driveMirror: 'Copia su Drive',
    driveAccount: 'Account Google',
    quotaLine: (used, limit) => `${used} di ${limit} usati`,
    measuring: 'misurazione…',
    connected: 'connessa',
    notConnected: 'non connessa',
    trash: 'Cestino',
    trashLine: (size, n) => `${size} · ${n} in attesa`,
    freeSpace: 'Spazio libero',
    howAria: (subject) => `Come funziona: ${subject}`,
    composition: 'Cosa lo occupa',
    documentsAndIndexes: 'Documenti e indici',
    allowance: (free, limit) => `${free} di ${limit}`,
    allowanceUnknown: 'Questo browser non dice quanto spazio resta.',
    unmeasured: 'non misurato qui',
    detailsInSettings: 'Dettagli nelle impostazioni',
    thisDevice: 'Questo dispositivo',
    compositionWhy:
      'La barra è il vault, non quanto è pieno il browser: qualche centinaio di kilobyte contro dieci gigabyte di spazio concesso non disegnerebbe niente di leggibile. Gli asset sono l’unica parte con una dimensione propria in byte; tutto il resto che questa origine contiene — i documenti e gli indici su di essi — è misurato insieme. Gli elementi eliminati tengono i loro byte fino alla rimozione, così il cestino ha una fetta a sé.',
    vaultWhy:
      'Ciò che questa origine occupa davvero su disco, documenti compresi. Gli asset sono contati a parte perché solo loro hanno una dimensione propria in byte: quanto costa un documento è ciò che il suo corpo serializzato occupa in IndexedDB, e si vede solo nel totale.',
    trashWhy:
      'Eliminare nasconde il record senza spostarlo, quindi questi byte sono davvero ancora occupati. Sono lasciati fuori dal totale degli asset invece di essere contati due volte, e lo spazio torna alla rimozione, non all’eliminazione.',
    freeSpaceWhy:
      'Quello che questo browser concede ancora a Lattice, non quello libero sul disco: il disco un browser non può leggerlo e qui non lo si indovina. I browser possono anche arrotondare questo numero per ostacolare il fingerprinting, quindi va letto come un ordine di grandezza, non come un conteggio di byte.',
    driveWhy:
      'Misurata su Drive, mai dedotta dal totale locale. La copia è normalmente la più grande delle due: contiene anche i metadati di ogni progetto e una copia leggibile di ogni documento.',
  },
  trash: {
    countLine: (n, size) =>
      `${n} ${n === 1 ? 'elemento' : 'elementi'} · ${size} ancora occupati finché non scade il conto alla rovescia di ciascuno`,
    nothingLine: (days) => `Niente di eliminato · conservazione ${days} giorni su questo dispositivo`,
    retentionNote: (days) =>
      `Gli elementi eliminati restano su questo dispositivo per ${days} giorni, poi Lattice li rimuove definitivamente — il conto alla rovescia su ogni riga è il tempo reale che resta, non un’indicazione. Lo spazio si libera solo dopo la rimozione. Ciò che sta anche su Google Drive viene rimosso lì nello stesso momento, e mai prima: è svuotare questo cestino ad arrivare a Drive, non l’eliminazione che ce l’ha messo.`,
    emptyTrash: 'Svuota il cestino',
    deletePermanently: 'Elimina definitivamente',
    emptyTitle: 'Il cestino è vuoto',
    emptyBody: (days) =>
      `I progetti e i file eliminati aspettano qui ${days} giorni prima che Lattice li rimuova per sempre. Al momento non c’è niente in attesa.`,
    rowMeta: (kind, location, when, by) =>
      by ? `${kind} · era in ${location} · eliminato ${when} da ${by}` : `${kind} · era in ${location} · eliminato ${when}`,
    parentDeleted: 'progetto eliminato',
    purgingTonight: 'Rimosso stanotte',
    inDays: (n) => `tra ${n} ${n === 1 ? 'giorno' : 'giorni'}`,
    purgeOn: (date) => `Rimosso definitivamente il ${date}. Ripristinalo prima per tenerlo.`,
    restore: 'Ripristina',
    restoreToWhy: (location) => `Ripristina in ${location}`,
    restoreToTopWhy:
      'Anche il suo progetto è nel cestino, quindi torna da solo — ripristina il progetto per rimetterlo dov’era.',
    deleteForever: (name) => `Elimina ${name} per sempre`,
    deleteForeverShort: 'Elimina per sempre',
    cancel: 'Annulla',
    confirm: 'Conferma',
    confirmTitle: (name) => `Eliminare “${name}” definitivamente?`,
    confirmProjectBody: (n) =>
      `Con questo progetto se ne ${n.boards + n.files === 1 ? 'va' : 'vanno'} ${n.boards} ${n.boards === 1 ? 'board' : 'board'} e ${n.files} ${n.files === 1 ? 'file' : 'file'}. L’operazione non si può annullare.`,
    confirmItemBody: (kind) =>
      `Questo elemento (${kind.toLowerCase()}) verrà eliminato definitivamente. L’operazione non si può annullare.`,
    confirmDriveToo: 'La copia nella tua cartella Google Drive viene rimossa nello stesso momento.',
    confirmEmptyTitle: (n) =>
      `Eliminare definitivamente tutti i ${n} ${n === 1 ? 'elemento' : 'elementi'}?`,
    confirmEmptyBody: (n, size) =>
      `${n} ${n === 1 ? 'elemento verrà eliminato' : 'elementi verranno eliminati'} definitivamente e ${size} verranno liberati. L’operazione non si può annullare e non resta nessuna copia su questo dispositivo.`,
  },
  cards: {
    openItem: (name) => `Apri ${name}`,
    select: (name) => `Seleziona ${name}`,
    starLabel: (name) => `Aggiungi ${name} ai preferiti`,
    unstarLabel: (name) => `Togli ${name} dai preferiti`,
    gridView: 'Vista a griglia',
    listView: 'Vista a elenco',
    membersTitle: (n) => `${n} ${n === 1 ? 'membro' : 'membri'} con accesso`,
    syncLocal: 'Locale',
    syncDrive: 'Drive',
    syncLocalWhy: 'Questo vault resta in questo browser — non viene caricato niente.',
    syncDriveWhy: 'Questo vault è replicato nella tua cartella Google Drive.',
  },
  announcements: {
    starred: (name) => `“${name}” aggiunto ai preferiti`,
    unstarred: (name) => `“${name}” tolto dai preferiti`,
    bulkUnstarred: (n) => `${n} ${n === 1 ? 'elemento tolto' : 'elementi tolti'} dai preferiti`,
    results: (n) => `${n} ${n === 1 ? 'risultato' : 'risultati'}`,
    created: (kind, name, project) => `Creato: ${kind} “${name}” in ${project}`,
    filtersCleared: (n) => `Filtri azzerati — ${n} ${n === 1 ? 'elemento' : 'elementi'}`,
    workspaceSwitched: (name, projects) =>
      `${name} — ${projects} ${projects === 1 ? 'progetto' : 'progetti'}`,
    projectCreated: (name, workspace) => `“${name}” creato in ${workspace}`,
    projectRenamed: (name) => `Rinominato in “${name}”`,
    projectDuplicated: (name) => `“${name}” creato come copia`,
    projectMoved: (name, workspace) => `“${name}” spostato in ${workspace}`,
    projectArchived: (name) => `“${name}” archiviato`,
    projectUnarchived: (name) => `“${name}” tolto dall’archivio`,
    projectTrashed: (name) => `“${name}” spostato nel cestino`,
    projectRestored: (name) => `“${name}” ripreso dal cestino`,
    workspaceCreated: (name) => `${name} creato, e ora sei qui dentro`,
    workspaceUpdated: (name) => `Workspace salvato come ${name}`,
    workspaceArchived: (name) => `${name} archiviato`,
    workspaceUnarchived: (name) => `${name} tolto dall’archivio`,
    workspaceDeleted: (name, projects) =>
      `${name} eliminato — ${projects} ${projects === 1 ? 'progetto spostato' : 'progetti spostati'} nel workspace personale`,
    gridView: 'Vista a griglia',
    listView: 'Vista a elenco',
    restored: (name, location) => `“${name}” ripristinato in ${location}`,
    restoredToTop: (name) => `“${name}” ripristinato — il suo progetto è ancora nel cestino`,
    purged: (name) => `“${name}” eliminato definitivamente`,
    purgedAll: (n) => `${n} ${n === 1 ? 'elemento eliminato' : 'elementi eliminati'} definitivamente`,
    purgedOnOpen: (n) =>
      `${n} ${n === 1 ? 'elemento ha superato' : 'elementi hanno superato'} i 30 giorni e ${n === 1 ? 'è stato rimosso' : 'sono stati rimossi'}`,
  },
  board: {
    zoomIn: 'Ingrandisci',
    zoomOut: 'Riduci',
    fitView: 'Adatta alla vista',
    controls: 'Controlli della tela',
    attribution: 'Realizzato con React Flow',
    nouns: {
      note: 'nota',
      image: 'immagine',
      video: 'video',
      link: 'link',
      file: 'file',
      embed3d: 'modello 3D',
      asset: 'risorsa',
      richdoc: 'documento',
      code: 'file di codice',
      sheet: 'foglio di calcolo',
      presentation: 'presentazione',
      section: 'sezione',
      webembed: 'pagina web',
      photo: 'scena foto',
      artboard: 'tavola',
    },
    cardOf: (noun) => `scheda ${noun}`,
    named: (base, title) => `${base}: ${title}`,
    a11y: {
      card: 'scheda',
      cards: (n) => `${n} ${n === 1 ? 'scheda' : 'schede'}`,
      movedTo: (noun, x, y) => `${noun} spostata a ${x}, ${y}`,
      opened: (name) => `Aperto: ${name}`,
      deleted: (label) => `Eliminato: ${label}`,
      duplicated: (label) => `Duplicato: ${label}`,
      linkCancelled: 'Collegamento annullato',
      linkingFrom: (name) =>
        `Collegamento da ${name}. Vai con Tab su un'altra scheda e premi Invio per collegarle, o Esc per annullare.`,
      connected: (from, to) => `Collegato ${from} a ${to}`,
      linkNeedsTarget: 'Sposta il focus su un’altra scheda per collegarla.',
      added: (label) => `Aggiunta scheda ${label}`,
      undone: 'Annullato',
      redone: 'Ripetuto',
      nothingToUndo: 'Niente da annullare su questa board',
      nothingToRedo: 'Niente da ripetere su questa board',
    },
    readOnly: { title: 'Progetto in sola lettura', body: 'Il tuo ruolo non può aggiungere schede a questa board.' },
    embed: {
      title: 'Incorpora una pagina web',
      body: 'Sono ammessi solo indirizzi http(s). Se un sito rifiuta di essere incorporato, ne vedi l’anteprima come link.',
      label: 'Indirizzo',
      confirm: 'Incorpora',
      failed: 'Quell’indirizzo non si può incorporare',
    },
    comment: {
      layer: 'Livello dei commenti — clic per fissare, trascina per marcare un’area',
      spotTitle: 'Commenta questo punto',
      areaTitle: 'Commenta quest’area',
      label: 'Commento',
      placeholder: 'Cosa ne pensi? (menzioni con @nome)',
      confirm: 'Aggiungi commento',
    },
    minimap: 'Minimappa della board — panoramica spaziale di schede e sezioni',
    canvas: 'Tela della board',
    keyboardHelp:
      'Tela interattiva della board. Premi Tab per spostarti tra le schede. Con ' +
      'una scheda attiva, usa le frecce per muoverla (tieni premuto Maiusc per ' +
      'passi più ampi, Alt per passi precisi), Invio per aprirla, L per iniziare ' +
      'un collegamento verso un’altra scheda, e Canc o Backspace per eliminarla. ' +
      'Premi A per aggiungere una scheda, Ctrl+Z per annullare la modifica e ' +
      'Ctrl+Y per ripeterla. Premi Esc per interrompere.',
    linkingHint: 'Collegamento — Tab su un’altra scheda, Invio per collegare · Esc per annullare',
    commentHint: 'Clic per fissare un commento · trascina per commentare un’area · Esc per annullare',
  },
  sidebar: {
    search: 'Cerca in questo progetto…',
    searchEverywhere: 'Cerca ovunque',
    recent: 'Recenti',
    tags: 'Tag',
    filters: {
      all: 'Tutto',
      notes: 'Note',
      docs: 'Documenti',
      sheets: 'Fogli',
      code: 'Codice',
      assets: 'File',
    },
    categories: {
      boards: 'Board',
      documents: 'Documenti',
      spreadsheets: 'Fogli di calcolo',
      presentations: 'Presentazioni',
      code: 'Codice',
      notes: 'Note',
      assets: 'Risorse',
    },
    create: {
      board: 'Nuova board',
      document: 'Nuovo documento',
      spreadsheet: 'Nuovo foglio di calcolo',
      presentation: 'Nuova presentazione',
      code: 'Nuovo file di codice',
      importFiles: 'Importa file',
    },
    empty: {
      documents: 'Nessun documento — creane uno o importa un DOCX',
      spreadsheets: 'Nessun foglio di calcolo — creane uno o importa CSV/XLSX/ODS',
      presentations: 'Nessuna presentazione — creane una o importa PPTX/ODP',
      code: 'Nessun file di codice — creane uno o importa js/ts/py/…',
      assets: 'Ancora nessuna risorsa — importa PDF, file Office, media o modelli 3D',
    },
    noMatches: (query) => `Nessun risultato per “${query}”`,
    expandCategory: (label) => `Espandi ${label}`,
    collapseCategory: (label) => `Comprimi ${label}`,
    newFolder: 'Nuova cartella',
    newFolderIn: (label) => `Nuova cartella in ${label}`,
    unfiledDropHint: 'Trascina qui per toglierlo da una cartella',
    expandFolder: 'Espandi la cartella',
    collapseFolder: 'Comprimi la cartella',
    folderName: 'Nome della cartella',
    renameFolder: 'Rinomina la cartella',
    renameFolderNamed: (name) => `Rinomina la cartella ${name}`,
    deleteFolder: 'Elimina la cartella',
    deleteFolderNamed: (name) => `Elimina la cartella ${name}`,
    deleteFolderTitle: (name) => `Eliminare la cartella “${name}”?`,
    deleteFolderBody: (n) =>
      n === 0
        ? 'La cartella è vuota.'
        : `${n === 1 ? 'L’elemento dentro viene tenuto: torna' : `I ${n} elementi dentro vengono tenuti: tornano`} nell’elenco senza cartella.`,
    openItem: 'Clic per modificare · trascina sulla tela',
    previewItem: 'Clic per l’anteprima · trascina sulla tela',
    openDocItem: 'Clic per modificare · trascina sulla tela o dentro un documento',
    openSlides: 'Clic per modificare le slide · trascina sulla tela',
    openNoteItem: 'Clic per modificare · trascina sulla tela per posizionarla',
    deleteBoard: 'Elimina la board',
    deleteDocument: 'Elimina il documento',
    deleteSpreadsheet: 'Elimina il foglio di calcolo',
    deletePresentation: 'Elimina la presentazione',
    deleteCode: 'Elimina il file di codice',
    deleteNote: 'Elimina la nota',
    deleteAsset: 'Elimina la risorsa dal vault',
    kinds: { board: 'la board', note: 'la nota', asset: 'la risorsa' },
    deleteNamed: (action, name) => `${action} ${name}`,
    deleteTitle: (name) => `Eliminare “${name}”?`,
    deleteKindTitle: (kind, name) => `Eliminare ${kind} “${name}”?`,
    assetStillUsed: (used) =>
      `Questo file è ancora usato da ${used}. Eliminandolo spariscono il file e tutto ciò che lo mostra.`,
    deleteBoardBody:
      'La board va nel cestino e può essere ripristinata per 30 giorni. Le note, i ' +
      'documenti e le risorse a cui puntano le sue schede non vengono toccati.',
    deleteEntityBody:
      'Va nel cestino e può essere ripristinato per 30 giorni. Le sue schede su tutte ' +
      'le board vengono rimosse adesso, e quelle non tornano.',
    deleteAssetBody: (references) =>
      references === 0
        ? 'Nessuno fa riferimento a questo file — sarà rimosso dal vault.'
        : `${references} ${references === 1 ? 'scheda fa riferimento' : 'schede fanno riferimento'} a questo file. ` +
          'Verranno rimosse insieme a lui.',
    confirmDeleteBoard: 'Elimina la board',
    confirmDeleteDocument: 'Elimina il documento',
    confirmDeleteSpreadsheet: 'Elimina il foglio',
    confirmDeletePresentation: 'Elimina la presentazione',
    confirmDeleteCode: 'Elimina il file',
    confirmDeleteNote: 'Elimina la nota',
    confirmDeleteAsset: 'Elimina la risorsa',
    importFilesHint: 'Importa PDF, DOCX, XLSX, PPTX, immagini, video, audio, GLB/OBJ e altro',
    importFilesButton: 'Importa file…',
    vault: {
      export: 'Esporta',
      exporting: 'Preparazione…',
      exportLabel: 'Esporta il vault su file',
      exportHint:
        'Esporta — scarica tutto il vault (progetti, board, note, risorse) in un solo file',
      import: 'Importa',
      importLabel: 'Importa il vault da file',
      importHint: 'Importa — apri un file di progetto .lattice.json',
      replaceTitle: 'Sostituire tutto il vault?',
      replaceBody:
        'Importare un file di progetto sostituisce TUTTE le board, le note, i ' +
        'documenti e le risorse presenti in questo browser.',
      replaceConfirm: 'Sostituisci tutto',
      imported: 'Vault importato',
      importFailed: 'Importazione fallita',
      unreadable: 'Non sono riuscito a leggere quel file.',
      exported: 'Vault esportato come file di progetto',
    },
  },
  palette: {
    placeholder: 'Cerca file, board e progetti — o digita un comando…',
    label: 'Palette dei comandi',
    results: 'Risultati',
    sections: {
      recent: 'Aperti di recente',
      create: 'Crea',
      goto: 'Vai a',
      files: 'File',
      boards: 'Board',
      projects: 'Progetti',
      workspace: 'Workspace',
      actions: 'Azioni',
    },
    noResults: (query) => `Nessun risultato per “${query}”`,
    driveScope:
      'La ricerca arriva a ciò che questo dispositivo contiene. Un progetto che vive solo nella cartella Drive di qualcun altro non è ancora stato letto qui.',
    createNamed: (kind, name) => `Crea ${kind} “${name}”`,
    inProject: (project) => `in ${project}`,
    currentProject: 'corrente',
    switchProject: 'cambia progetto',
    switchWorkspace: 'cambia workspace',
    commands: {
      graph: 'Apri la vista Grafo',
      split: 'Attiva/disattiva il layout diviso',
      toLight: 'Passa al tema chiaro',
      toDark: 'Passa al tema scuro',
      github: 'GitHub — sincronizza il codice',
      drive: 'Google Drive — connessione e diagnostica',
      share: 'Condivisione — membri e inviti',
      ai: 'AI — azioni, costo e privacy',
      comments: 'Commenti',
      activity: 'Registro attività',
      versions: 'Cronologia versioni',
      shortcuts: 'Scorciatoie da tastiera',
      settings: 'Impostazioni',
      syncNow: 'Sincronizza ora (Google Drive)',
      goToSection: (section) => `Vai a ${section}`,
    },
  },
  create: {
    kinds: {
      project: 'progetto',
      board: 'board',
      doc: 'documento',
      note: 'nota Markdown',
      sheet: 'foglio di calcolo',
      present: 'presentazione',
      code: 'file di codice',
    },
    newLabel: (kind) => `Nuovo: ${kind}`,
    createIn: (project) => `Crea in ${project}`,
    chooseTarget: (kind) => `Dove va ${kind}?`,
    noProjects: 'Crea prima un progetto — ogni file vive dentro uno.',
    back: 'Indietro',
  },
  settings: {
    title: 'Impostazioni',
    open: 'Impostazioni',
    close: 'Chiudi le impostazioni',
    navLabel: 'Sezioni delle impostazioni',
    sections: {
      account: 'Account',
      profile: 'Profilo',
      appearance: 'Aspetto',
      notifications: 'Notifiche',
      security: 'Sicurezza',
      connections: 'App collegate',
      ai: 'AI e Api-key',
      storage: 'Archiviazione e sync',
      developer: 'Sviluppo',
    },
    intro: {
      account: 'Con quale identità hai fatto accesso, e come esci.',
      profile: 'Come appari alle persone con cui condividi.',
      appearance: 'Tema, contrasto, densità, dimensione, movimento e lingua.',
      notifications: 'Quali eventi ti raggiungono, e dove.',
      security: 'Sessioni, dispositivi e cosa protegge il vault.',
      connections: 'I servizi con cui Lattice parla, e cosa riceve ciascuno.',
      ai: 'Quale motore esegue un’azione, con la chiave di chi, e cosa puoi fare con quello che torna indietro.',
      storage: 'Dove vive il tuo lavoro e se sta uscendo da questo browser.',
      developer: 'Informazioni di build e scorciatoie da tastiera.',
    },
    appearance: {
      system: 'Sistema',
      themeHint: 'Sistema segue il tuo sistema operativo, e continua a seguirlo.',
      contrast: 'Contrasto elevato',
      contrastHint:
        'Bordi più netti, testo secondario più chiaro e anello di focus più spesso. I colori restano gli stessi: cambia solo la distanza tra loro.',
      contrastNormal: 'Normale',
      contrastHigh: 'Elevato',
      density: 'Densità dell’interfaccia',
      densityHint:
        'Compatta stringe i controlli che si ripetono in ogni pannello. In entrambi i casi i target restano sopra i 24 px.',
      densityComfortable: 'Comoda',
      densityCompact: 'Compatta',
      size: 'Dimensione UI',
      sizeHint:
        'Scala l’interfaccia — pannelli, toolbar, finestre. La board mantiene il proprio zoom, così le card restano dove le hai messe.',
      sizeSmall: 'Piccola',
      sizeDefault: 'Predefinita',
      sizeLarge: 'Grande',
      motion: 'Movimento',
      motionHint:
        'Sistema rispetta già il “riduci movimento” del sistema operativo. Scegli Riduci per calmare l’app senza cambiare nulla fuori.',
      motionReduce: 'Riduci',
    },
    account: {
      emailLabel: 'E-mail principale',
      emailFromGoogle: 'Arriva dal tuo account Google e si cambia lì, non qui.',
      emailFromCode: 'L’indirizzo con cui accedi: a ogni accesso ti arriva lì un codice.',
      emailLocal:
        'Un segnaposto per l’account locale. Non ci viene mai inviato nulla — in questa build non esiste posta.',
      methods: 'Metodi di accesso',
      methodGoogle: 'Google',
      methodGithub: 'GitHub',
      methodLocal: 'Account locale',
      methodEmail: 'E-mail',
      idLabel: 'ID account',
      idHint: 'Resta lo stesso con qualunque metodo di accesso. Citalo in una segnalazione di bug.',
      created: 'Creato',
      session: {
        title: 'Sessione server non stabilita',
        refused:
          'Su questo dispositivo hai effettuato l’accesso, ma il server non ha emesso una sessione. Tutto ciò che ne ha bisogno — condivisione, inviti, amministrazione — non funzionerà finché non è risolto.',
        unreachable:
          'Non è stato possibile raggiungere il server per stabilire una sessione. Riproverà al prossimo caricamento della pagina.',
        detail: (reason) => `Il server ha risposto: ${reason}`,
        retry: 'Riprova',
        retrying: 'Tentativo…',
        fixed: 'Sessione stabilita.',
        signOutHint: 'Se continua a fallire, esci e rientra.',
      },
    },
    profile: {
      avatar: 'Avatar',
      avatarHint:
        'Compare su card, commenti e presenza. Viene ridimensionato e resta su questo dispositivo insieme al vault — non c’è altro posto dove metterlo.',
      upload: 'Carica un’immagine',
      remove: 'Rimuovi',
      displayName: 'Nome visualizzato',
      displayNameHint: 'Quello che le persone vedono su card, commenti e inviti.',
      providerSays: (name) => `Google dice “${name}”.`,
      reset: 'Usa quello',
      saved: 'Profilo aggiornato',
      usage: 'Come usi Lattice',
      usageHint:
        'Resta con il tuo account, così la risposta esiste prima che serva a qualcosa. Per ora nessuno la legge, e non esce da questo dispositivo.',
      usagePersonal: 'Personale',
      usageWork: 'Lavoro',
      usageEducation: 'Studio',
      languageAt: 'La lingua dell’interfaccia è una preferenza di visualizzazione: vive in Aspetto.',
      goAppearance: 'Apri Aspetto',
      avatarError: {
        'not-an-image': 'Quel file non è un’immagine.',
        'too-large': 'Immagine troppo grande — scegline una sotto gli 8 MB.',
        undecodable: 'Non è stato possibile leggere quell’immagine.',
      },
    },
    connections: {
      factsTitle: 'Identità, archiviazione e sincronizzazione',
      factsBody:
        'Tre risposte, non una. Aver fatto accesso con Google dice chi sei; una cartella collegata dice dove possono andare i file; una sincronizzazione attiva dice se ci stanno andando adesso.',
      identity: 'Identità',
      identityGoogle: (email) => `Accesso con Google come ${email}`,
      identityEmail: (email) => `Accesso con codice e-mail come ${email}`,
      identityLocal: 'Un account locale — esiste solo in questo browser',
      identityNone: 'Nessun accesso. Tutto funziona lo stesso, e resta qui.',
      storage: 'Archiviazione',
      storageDrive: (folder) => `Il tuo Drive, nella cartella ${folder}`,
      storageLocal: 'Solo questo browser. Non è stato caricato niente.',
      sync: 'Sincronizzazione',
      syncOff: 'Non attiva — non c’è ancora dove sincronizzare',
      on: 'Attiva',
      offLabel: 'Non attiva',
      servicesTitle: 'Servizi',
      connect: 'Collega',
      disconnect: 'Scollega',
      states: {
        connected: 'Collegato',
        available: 'Non collegato',
        unconfigured: 'Non in questa build',
        blocked: 'Richiede l’accesso',
      },
      services: {
        drive: 'Google Drive',
        github: 'GitHub',
        realtime: 'Backend realtime',
        livekit: 'Chiamate LiveKit',
        conversion: 'Worker di conversione',
        ai: 'Backend AI',
      },
      gets: {
        drive:
          'I file dei progetti che sincronizzi, in una cartella che puoi vedere. Lo scope è drive.file: Lattice legge solo ciò che ha creato, mai il resto del tuo Drive.',
        github:
          'Solo i documenti di codice, su un branch di lavoro che scegli tu. Note, board e tutto il resto non partono mai verso GitHub.',
        realtime:
          'Operazioni su board, modifiche a documenti e codice, presenza e cursori, mentre un progetto è aperto. Il tuo ruolo viene ricontrollato dal server a ogni operazione.',
        livekit:
          'Audio, videocamera e schermo mentre una chiamata è in corso. I flussi vanno a LiveKit, mai dentro il vault.',
        conversion:
          'Solo il file che chiedi di convertire, per il tempo della conversione.',
        ai:
          'Il prompt e le eventuali immagini che passi a un’azione AI, per la durata del lavoro. Il set designer di Photo mode è un’altra cosa: lavora da template su questo dispositivo e usa un modello solo se aggiungi la tua chiave.',
      },
      configuredBy: (variable) =>
        `Deciso quando è stata compilata questa build (${variable}): qui non c’è niente da attivare.`,
      blocked:
        'Configurato, ma deve sapere chi sei e nessuno ha effettuato l’accesso.',
    },
    security: {
      sessionTitle: 'Questa sessione',
      sessionBody:
        'Una sessione, in questo browser. Uscire rimuove l’account da questo dispositivo; il vault resta dov’è.',
      signedInGoogle: (email) => `Accesso con Google come ${email}`,
      signedInEmail: (email) => `Accesso con codice e-mail come ${email}`,
      signedInLocal: 'Un account locale, creato in questo browser',
      signedOut: 'Nessun accesso',
      revokeTitle: 'Revoca l’accesso a Drive',
      revokeBody:
        'Elimina il token Google e ne chiede la revoca a Google. Lattice perde subito l’accesso alla cartella; i file già lì restano nel tuo Drive, e il vault locale non viene toccato.',
      revoke: 'Revoca l’accesso',
      revokeUnavailable: 'Non c’è nessun token Drive da revocare.',
      sharingTitle: 'Accessi in mano ad altri',
      sharingBody:
        'Ogni appartenenza e ogni invito aperto in questo vault che non sia tuo, in tutti i progetti — compresi i record di progetti che il vault non ha più. La revoca tiene il tuo indirizzo e toglie il resto: qui, e sul server dove è lui a farli valere.',
      sharingKept: (email) => `Resta ${email} — l’account collegato qui.`,
      sharingNone:
        'Niente da revocare: ogni appartenenza e ogni invito aperto sono tuoi.',
      sharingFound: (people, projects) =>
        `${people} ${people === 1 ? 'altro indirizzo' : 'altri indirizzi'}, in ${projects} ${projects === 1 ? 'progetto' : 'progetti'}.`,
      sharingRevoke: 'Revoca tutti gli altri accessi',
      sharingUnavailable:
        'Accedi con l’account il cui accesso deve sopravvivere: la pulizia tiene l’indirizzo che riesce a dimostrare.',
      sharingConfirmTitle: 'Revocare a tutti gli altri?',
      sharingConfirmBody: (addresses) =>
        `Perdono l’accesso: ${addresses}. Quello che è già arrivato sui loro dispositivi resta lì — questo chiude la porta, non ci passa attraverso.`,
      sharingConfirm: 'Revoca',
      sharingDone: (members, invites, projects) =>
        `${members} ${members === 1 ? 'appartenenza' : 'appartenenze'} e ${invites} ${invites === 1 ? 'invito' : 'inviti'}, in ${projects} ${projects === 1 ? 'progetto' : 'progetti'}.`,
      sharingReclaimed: (n) =>
        `${n} ${n === 1 ? 'progetto aveva' : 'progetti avevano'} un proprietario che non eri tu; ora qui ${n === 1 ? 'è tuo' : 'sono tuoi'}.`,
      sharingRefused: (n) =>
        `${n} il server non li ha tolti: là risulta ancora proprietario qualcun altro.`,
      protectionTitle: 'Cosa protegge il tuo lavoro',
      protectionVault:
        'Il vault vive in questo profilo del browser, in chiaro: chi può aprire questo browser può aprire il vault, finché non attivi la cifratura qui sopra.',
      protectionSealed:
        'Il vault vive in questo profilo del browser, cifrato: si apre con quello che hai scelto qui sopra o con il codice di recupero, e con nulla che abbiamo noi.',
      protectionDrive:
        'I file replicati su Drive sono protetti dal tuo account Google, con il secondo fattore che già impone.',
      protectionServer:
        'Quando il realtime è configurato, è il server a verificare il tuo token Google e a emettere il ruolo: quello che il browser dichiara di essere non viene mai creduto.',
      guestTitle: 'Sessione ospite',
      guestBody:
        'Questo browser sta lavorando senza account. Tutto quello che crei resta in un vault ospite su questo dispositivo, e accedendo se lo porta con sé. Uscire dalla modalità ospite fa tornare la schermata di accesso: il vault resta, non viene cancellato.',
      exitGuest: 'Esci dalla modalità ospite',
      forgetTitle: 'Dimentica questo dispositivo',
      forgetBody:
        'Cancella questo vault da questo browser: i progetti, i corpi dei documenti e i binari degli asset in IndexedDB, i record di collaborazione, la contabilità di Drive e le chiavi GitHub e Gemini salvate qui. Quello che è già su Drive resta su Drive. Nient’altro su questa macchina viene toccato: il vault di un altro account non è di questa sessione da cancellare.',
      forget: 'Dimentica questo dispositivo',
      forgetConfirmTitle: 'Cancellare questo vault da questo browser?',
      forgetConfirmBody:
        'Da qui non si torna indietro. Quello che non è arrivato su Drive se ne va con lui.',
      // "Elimina" and not "Cancella": the dialog's other button reads "Cancel",
      // and in Italian the two look like the same word and mean the opposite
      forgetConfirm: 'Elimina',
      forgetBlocked: (n) =>
        `${n} database ${n === 1 ? 'è ancora aperto' : 'sono ancora aperti'} in un’altra scheda. Chiudi le altre schede e riprova.`,
    },
    notifications: {
      intro:
        'Le notifiche vengono ricavate su questo dispositivo da ciò che i tuoi progetti già dicono: quello che spegni qui non viene proprio sollevato.',
      event: 'Evento',
      inApp: 'In app',
      email: 'E-mail',
      events: {
        mentions: 'Menzioni',
        replies: 'Risposte',
        assignments: 'Assegnazioni',
        resolved: 'Commenti risolti',
        invites: 'Inviti',
        sync: 'Errori di sincronizzazione',
        jobs: 'Lavori in background',
        versions: 'Ripristini di versione',
      },
      eventHints: {
        mentions: 'Qualcuno scrive il tuo nome in un commento.',
        replies: 'Una risposta in un thread che hai aperto o a cui partecipi.',
        assignments: 'Un commento viene assegnato a te.',
        resolved: 'Un tuo commento viene risolto o riaperto.',
        invites: 'Vieni invitato a un progetto.',
        sync: 'Google Drive o la connessione realtime smettono di funzionare.',
        jobs: 'Sincronizzazione GitHub e conversione file riferiscono l’esito.',
        versions: 'Una versione viene ripristinata sopra il lavoro corrente.',
      },
      emailDisabled:
        'L’e-mail non ha ancora dove andare: in questa build non c’è un backend di posta, né un indirizzo verificato a cui scrivere. La fase 18 costruisce entrambi, e leggerà proprio questi interruttori.',
      noProducer:
        'Tre eventi previsti dal design non compaiono, perché per ora nessuno li solleva: le scadenze (nessuno sorveglia la data di scadenza di un commento), i cambi di ruolo (un ruolo cambia senza annunciarsi) e l’attività amministrativa (il registro attività è un registro, non una notifica). Un interruttore per loro non controllerebbe niente.',
    },
    pending: {
      profileSignedOut:
        'Un profilo ha bisogno di un account. Accedi dalla sezione Account, oppure continua senza — qui non è obbligatorio nulla.',
      security:
        'Sessioni attive, dispositivi e revoca compaiono qui quando le fasi 16 e 17 daranno loro qualcosa di reale da elencare.',
      accountMore:
        'Collegare un secondo modo di accedere a questo account, ed eliminare l’account, non sono ancora disponibili. Uscire lo toglie già da questo browser.',
      connectionsMore:
        'Il provider realtime, LiveKit e il backend di conversione entrano in questa lista nella 14.5.',
    },
    theme: 'Tema',
    themeDark: 'Scuro',
    themeLight: 'Chiaro',
    build: 'Build',
    shortcutsOpen: 'Apri il riepilogo delle scorciatoie',
    notSignedIn: 'Accesso non effettuato',
    notSignedInBody:
      'Lattice funziona senza account — tutto resta in questo browser. L’accesso con Google aggiunge la sincronizzazione con Drive e permette di recapitare gli inviti.',
  },

  ai: {
    unavailable: 'L’AI non è disponibile su questo deploy',
    unavailableBody:
      'Non viene inviato nulla da nessuna parte. Serve che un amministratore configuri un backend GPU ospitato, oppure puoi collegare Lattice a un ComfyUI in esecuzione su questa macchina.',
    state: {
      queued: 'In coda',
      coldStart: 'In attesa di una GPU',
      running: 'Generazione in corso',
      persisting: 'Salvataggio del risultato',
      succeeded: 'Completato',
      failed: 'Non riuscito',
      cancelled: 'Annullato',
      timedOut: 'Tempo scaduto',
    },
    coldStartHint: 'Un worker si sta avviando. Di solito ci vuole meno di un minuto.',
    coldStartStagingHint: 'Il worker sta caricando un modello che non ha ancora usato. Uno grande può richiedere qualche minuto.',
    queuePosition: (n) => `${n} in coda prima di te`,
    cancel: 'Annulla',
    cancelling: 'Annullamento…',
    retry: 'Riprova',
    collectAgain: 'Raccogli di nuovo',
    resumed: 'Ripreso il collegamento a una generazione già in corso.',
    uploadConsentTitle: 'Inviare questa immagine a una GPU remota?',
    uploadConsentBody:
      'L’immagine esce da questo dispositivo e viene elaborata su un worker GPU a noleggio. Serve solo a eseguire questa azione, nient’altro.',
    uploadConsentConfirm: 'Invia e genera',
    failure: {
      'not-configured': 'Nessun backend AI configurato su questo deploy.',
      unauthorized:
        'Non hai effettuato l’accesso, oppure questo progetto non ti permette di eseguire azioni AI.',
      'consent-required':
        'Questa azione carica un’immagine: serve il tuo consenso esplicito prima di procedere.',
      'input-too-large': 'Quell’immagine è più grande di quanto questa azione possa accettare qui.',
      'context-too-long':
        'È più testo di quanto questa azione riesca a leggere in una volta. Seleziona un passaggio più breve e riprova.',
      'key-rejected':
        'Il vendor ha rifiutato la chiave con cui sarebbe girata. Una chiave API non è la stessa cosa di un abbonamento ChatGPT o Claude.',
      'content-filtered':
        'Il filtro di sicurezza del vendor ha rifiutato questa richiesta. Non è stato Lattice.',
      'content-refused':
        'Lattice non chiede questo a un modello. Non è stato inviato né addebitato niente.',
      'unsupported-placement':
        'Qui niente può eseguire questo lavoro così com’è. Non è stato inviato né addebitato niente.',
      'invalid-parameters': 'Alcuni valori sono fuori dall’intervallo accettato da questa azione.',
      'no-credit': 'L’account GPU dietro questo deploy ha esaurito il credito.',
      'over-budget': 'Per ora è stato esaurito il budget di spesa.',
      'not-admitted':
        'Questo account non può usare il budget AI di questo deployment. Chi lo gestisce può aggiungerti; una chiave tua funziona senza chiedere.',
      'rate-limited': 'Sono state avviate troppe generazioni in poco tempo.',
      'over-quota':
        'Lo spazio di questo deployment non ha posto per questo, adesso — per questo progetto, per il tuo account o per tutti. Non è partito niente e non è stato addebitato niente.',
      'project-policy':
        'La policy AI di questo progetto non lo consente. Chi gestisce il progetto può cambiarla nelle impostazioni di condivisione.',
      'too-many-running': 'Hai già troppe generazioni in corso.',
      'no-capacity': 'Nessuna GPU libera in questo momento.',
      'model-missing': 'Il worker non ha il modello richiesto da questa azione.',
      'upstream-error': 'Il backend GPU si è interrotto durante il lavoro.',
      'result-lost':
        'La generazione è avvenuta, ma il risultato non è stato salvato qui — quindi non è nel progetto.',
      'result-pending':
        'La generazione è avvenuta e il risultato è conservato su questo deployment, ma non è ancora stato portato nel progetto. Raccoglilo di nuovo: non costa niente.',
      'run-lost':
        'Il tuo ComfyUI non ha più questa esecuzione — è stato riavviato, o la sua cronologia è stata svuotata — quindi non c’è niente da raccogliere. Non è stata rieseguita.',
      'input-mismatch':
        'L’immagine salvata non è quella data a questo lavoro, quindi è stato rifiutato prima che partisse qualsiasi cosa. Non è stato addebitato niente.',
      'input-unavailable':
        'Non è stato possibile salvare l’immagine per questo lavoro, oppure non è più dove era stata salvata — quindi non è partito niente e non è stato addebitato niente.',
      cancelled: 'Hai annullato questa generazione.',
      'timed-out': 'Il lavoro ha superato il limite di tempo ed è stato interrotto.',
      'network-lost':
        'Contatto con il server perso. Il lavoro potrebbe essere ancora in esecuzione.',
    },
    retryStance: {
      yes: 'Puoi riprovare.',
      'after-change': 'Cambia qualcosa e riprova.',
      later: 'Vale la pena riprovare tra qualche minuto.',
      no: 'Riprovare non serve.',
    },
    billedWarning:
      'Questo lavoro potrebbe aver già consumato tempo GPU, quindi non viene ritentato in automatico.',
    placement: {
      'storage-not-chosen':
        'Questo file è troppo grande per essere inviato direttamente. Può essere eseguito se lasci che questo deployment lo conservi per il lavoro — è una scelta, quindi non viene fatta al posto tuo.',
      'model-unavailable':
        'Il modello richiesto da questa azione non è disponibile sul backend che la eseguirebbe.',
    },
    limits: {
      'in-flight': 'Hai già in corso tutte le generazioni consentite; prima ne deve finire una.',
      'rate-account': 'Hai avviato tutte le generazioni consentite in pochi minuti.',
      'rate-project': 'Questo progetto ha avviato tutte le generazioni consentite in pochi minuti.',
      'rate-source': 'Questa connessione ha avviato tutte le generazioni consentite in pochi minuti.',
      'budget-account': 'Per ora hai esaurito il tuo budget di spesa.',
      'budget-project': 'Per ora questo progetto ha esaurito il budget di spesa condiviso.',
      'budget-deployment':
        'Per ora questo deployment ha speso quanto può per l’AI, per tutti. Le generazioni in corso continuano; le nuove aspettano che la finestra avanzi.',
      'project-bytes': 'Questo progetto conserva nello spazio di questo deployment tutto quanto gli è consentito.',
      'project-objects': 'Questo progetto conserva nello spazio di questo deployment tutti i file consentiti.',
      'account-bytes': 'Il tuo account conserva nello spazio di questo deployment tutto quanto gli è consentito.',
      'account-objects': 'Il tuo account conserva nello spazio di questo deployment tutti i file consentiti.',
      'deployment-bytes': 'Lo spazio di questo deployment è pieno; non si conserva altro finché non si libera posto.',
      'account-egress': 'Per ora hai scaricato dallo spazio di questo deployment quanto ti è consentito; i tuoi download aspettano che la finestra avanzi.',
      'deployment-egress':
        'Per ora questo deployment ha inviato dal suo spazio quanto può; i download aspettano che la finestra avanzi.',
      'policy-action': 'La policy AI di questo progetto non consente questa azione.',
      'policy-hosted':
        'La policy AI di questo progetto tiene il lavoro AI lontano dai backend ospitati; un motore locale resta consentito.',
      'policy-storage': 'La policy AI di questo progetto tiene i suoi file fuori dallo spazio di questo deployment.',
      'storage-claimed':
        'Un altro account ha archiviato il primo file di questo progetto, quindi per ora lo spazio è suo. Condividi il progetto: chi archivia lo decide la sua stanza. Se anche la condivisione viene rifiutata, duplicalo: la copia ha un nuovo id.',
    },

    panelTitle: 'AI',
    panelAria: 'Azioni AI, costo e privacy',
    open: 'Apri AI',
    close: 'Chiudi AI',
    actions: {
      'text-to-image': 'Da testo a immagine',
      'styled-image': 'Immagine in uno stile (LoRA)',
      'image-to-image': 'Da immagine a immagine',
      upscale: 'Ingrandimento',
      'background-removal': 'Rimozione sfondo',
      inpaint: 'Ritocco',
      'design-set': 'Progettazione set',
      summarise: 'Riassumi',
      rewrite: 'Riscrivi',
      translate: 'Traduci',
      explain: 'Spiega',
      'code-explain': 'Spiega questo codice',
      'extract-structured': 'Estrai i dettagli',
      'pitch-patch': 'Modifica un componente',
    },
    surface: {
      off: 'L’AI è spenta. Non viene eseguito né inviato niente; rispondono solo i template offline per i set.',
      ready: 'Gira sul backend GPU che paga questo deployment.',
      'your-key': 'Nessun backend ospitato qui — gira su una chiave tua.',
      'on-device': 'Gira su questo dispositivo. Non esce niente.',
      unavailable: 'Qui non c’è ancora niente che possa eseguire un’azione AI.',
    },
    blocked: {
      'not-configured': 'Nessun backend di questo deployment esegue questa azione.',
      'not-hosted':
        'Il worker ospitato non ha un workflow per questa azione: non è stato trovato un modello con una licenza distribuibile da questo prodotto. Una chiave tua non cambierebbe le cose.',
      'no-key': 'Aggiungi una chiave tua qui sotto e l’azione gira sul tuo account.',
      offline: 'Questo dispositivo è offline e l’azione ha bisogno della rete.',
      'sign-in': 'Accedi con Google — i lavori ospitati girano su un account.',
      'local-unavailable':
        'Il tuo ComfyUI locale non risponde. Avvialo, oppure passa al backend ospitato.',
      'local-incapable':
        'Il tuo ComfyUI locale è in esecuzione ma non ha quello che serve a questa azione.',
      role: 'Il tuo ruolo in questo progetto non comprende l’esecuzione di azioni AI.',
      'model-unavailable':
        'Il modello richiesto da questa azione non è disponibile sul backend che la eseguirebbe.',
      off: 'L’AI è spenta in Impostazioni → AI e Api-key. Non viene eseguito né inviato niente finché non la riaccendi.',
      'policy-action':
        'La policy AI di questo progetto non consente questa azione. Chi gestisce il progetto può cambiarla nelle impostazioni di condivisione.',
      'policy-hosted':
        'La policy AI di questo progetto tiene il lavoro AI lontano dai backend ospitati. Un motore locale sulla tua macchina può comunque eseguirla.',
      'not-admitted':
        'Questo deployment paga l’AI solo per gli account in elenco, e il tuo non c’è. Chi lo gestisce può aggiungerti, oppure usa una chiave tua.',
    },
    blockedShort: {
      'not-configured': 'Nessun backend',
      'not-hosted': 'Non ospitata',
      'local-unavailable': 'ComfyUI non risponde',
      'local-incapable': 'A ComfyUI mancano dei nodi',
      'no-key': 'Serve una tua chiave',
      offline: 'Offline',
      'sign-in': 'Accedi',
      role: 'Ruolo non abilitato',
      'model-unavailable': 'Modello non disponibile',
      off: 'AI spenta',
      'policy-action': 'Non consentita qui',
      'policy-hosted': 'Solo in locale',
      'not-admitted': 'Non per questo account',
    },
    offlinePolicy:
      'Offline un’azione AI viene rifiutata, non messa in coda: un lavoro porta con sé una scadenza a orologio, quindi uno trattenuto fino al ritorno della rete scadrebbe proprio nel momento in cui parte.',
    useOnDevice: 'Usa invece la versione su dispositivo',
    carries: {
      nothing: 'Non esce niente da questo dispositivo.',
      prompt: 'Il tuo prompt esce da questo dispositivo.',
      inputs: 'L’immagine che scegli esce da questo dispositivo.',
      'prompt-and-inputs': 'Il tuo prompt e l’immagine che scegli escono da questo dispositivo.',
      document: 'Il testo che hai selezionato esce da questo dispositivo.',
      'prompt-and-document':
        'Le tue istruzioni e il testo che hai selezionato escono da questo dispositivo.',
    },
    destination: {
      device: 'Resta qui — non viene inviato da nessuna parte.',
      deployment: 'Va su una GPU che questo deployment noleggia.',
      deploymentYourKey:
        'Passa da questo deployment e finisce su una GPU noleggiata dall’account RunPod che hai aggiunto.',
      'third-party': (vendor) => `Va a ${vendor}, sul tuo account.`,
    },
    retention:
      'Serve a eseguire questa azione e nient’altro, e non viene conservato dopo la fine del lavoro.',
    retentionResults: (days) =>
      `Il risultato resta nel bucket di questo deployment per ${days} giorni dopo il lavoro, così una raccolta non riuscita si può ritentare senza costi — la copia che conservi è quella nel progetto.`,
    retentionStored: (capMb, graceHours) =>
      `Un’immagine oltre i ${capMb} MB arriva alla GPU solo se scegli di salvarla nel bucket di questo deployment, nello spazio di questo progetto. Resta conservata almeno ${graceHours} ore dopo il lavoro, e dopo la rimuove la pulizia del deployment, che esegue il suo amministratore.`,
    nothingRunsIt:
      'Qui non c’è niente che esegua questa azione, quindi non viene inviato niente. Cosa porterebbe con sé, e a chi, dipende dal backend che configura un amministratore.',
    billing: {
      free: 'Non viene addebitato niente a nessuno.',
      deployment: 'Addebitato a questo deployment.',
      'your-key': 'Addebitato a te, dal fornitore della chiave che hai aggiunto.',
    },
    billedYourKey: 'Addebitato a te dal fornitore della chiave che hai aggiunto.',
    estimate: 'Stima',
    estimateOf: (range) => `${range} — una stima`,
    estimateWhy:
      'Un intervallo, perché coda, avvio a freddo e le impostazioni che scegli lo spostano. Quanto è costato davvero compare a lavoro finito.',
    actualCost: (amount, seconds) => `${amount} — ${seconds} secondi GPU`,
    actualCostTokens: (amount: string, input: number, output: number) =>
      `${amount} — ${input} token in ingresso, ${output} in uscita`,
    noGpuCost: 'Per questa azione non viene addebitato tempo GPU.',
    noBudgetYet:
      'Questo è quanto ha speso questa scheda. Il tetto complessivo viene misurato sul server, e qui non c’è un backend ospitato con cui misurarlo.',
    budgetUnmetered:
      'Questo deployment non impone alcun tetto di spesa. Quello mostrato è quanto è stato speso, non quanto resta.',
    budgetRemaining: (remaining, ceiling) => `${remaining} rimasti su ${ceiling}`,
    budgetSpent: (spent) => `${spent} spesi`,
    budgetWindow: (hours) =>
      hours === 24 ? 'nelle ultime 24 ore' : `nelle ultime ${hours} ore`,
    budgetExceeded: 'Questa azione supererebbe il budget, quindi verrebbe rifiutata.',
    inFlight: (running, max) => `${running} slot su ${max} in uso`,
    spentThisSession: (amount) => `Speso da quando hai aperto questa scheda: ${amount}`,
    creditsTitle: 'Crediti usati',
    creditsNoKey: 'Nessuna chiave',
    creditsNotInBuild: 'Non in questa build',
    creditsTokens: (count) => `${count} token`,
    creditsGpuSeconds: (count) => `${count} s GPU`,
    creditsNothing: 'Ancora niente',
    creditsWindow: {
      'rolling-5h': 'Ultime 5 ore',
      'rolling-7d': 'Ultimi 7 giorni',
    },
    creditsOfLimit: (spent, ceiling) => `${spent} su ${ceiling}`,
    creditsNoLimit: 'Nessun tetto',
    meterTitle: 'Quanto resta',
    meterBudget: 'Budget',
    meterBudgetValue: (remaining, ceiling) => `${remaining} su ${ceiling}`,
    meterGpuMinutes: (minutes) => `≈ ${minutes} min di GPU, a tariffa standard`,
    meterSlots: 'Slot',
    meterSlotsValue: (running, max) => `${running} su ${max} in uso`,
    openAiSettings: 'Apri le impostazioni AI',
    noEstimate: 'Nessuna stima',
    consentTitle: (recipient) => `Inviare dati a ${recipient}?`,
    consentBodyDeployment:
      'Il prompt, e qualsiasi immagine tu scelga, escono da questo dispositivo e vengono elaborati su una GPU noleggiata da questo deployment. Servono a eseguire l’azione e nient’altro. Un’immagine troppo grande per essere inviata direttamente viene salvata nel bucket di questo deployment per il lavoro — e solo quando lo scegli tu, ogni volta.',
    consentBodyThirdParty: (vendor) =>
      `Il prompt, e qualsiasi immagine tu scelga, escono da questo dispositivo e vanno a ${vendor} con la chiave che hai aggiunto. Da lì valgono le loro condizioni, e il conto è tuo.`,
    consentResultsKept: (days) =>
      `Ciò che genera vi resta per ${days} giorni dopo il lavoro, così può essere raccolto di nuovo.`,
    storageRetentionNote: (inputHours, resultDays) =>
      `Questo deployment conserva ciò che invii solo finché serve al lavoro, con due eccezioni dichiarate: un’immagine oltre i 3 MB che scegli di salvare resta almeno ${inputHours} ore dopo il suo lavoro, e un risultato generato resta ${resultDays} giorni dopo il suo lavoro, così una raccolta non riuscita si può ritentare. La copia che conservi è quella nel tuo progetto; rimuovere ciò che ha superato il suo tempo spetta alla pulizia del deployment, che esegue il suo amministratore.`,
    consentGrant: 'Accetto, procedi',
    consentDecline: 'Non ora',
    consentGranted: (when) => `Accettato ${when}`,
    consentRevoke: 'Revoca',
    consentTitleList: 'Cosa hai accettato',
    consentEmpty: 'Su questo account non è stato accettato niente.',
    consentRecipient: {
      deployment: 'Il backend GPU di questo deployment',
      'third-party': 'Un fornitore per cui hai aggiunto una chiave',
    },
    limitsTitle: 'I tuoi limiti',
    limitsBody:
      'Lattice sa quanto ha speso con la chiave che hai aggiunto e non sa niente del saldo di quella chiave presso il fornitore, quindi non disegna una barra contro un tetto che nessuno pubblica. Metti qui il tuo numero e le due barre di Claude si riempiono su quello.',
    limitsNotApi:
      'Le finestre di 5 ore e settimanali sono il modo in cui viene razionato un abbonamento Claude, non una chiave API: qui non si legge nessun contatore di Anthropic. Un numero che imposti non rifiuta mai niente — cambia cosa significano le barre, non cosa viene eseguito.',
    limitsLabel: (window) => `${window}, in USD`,
    limitsPlaceholder: 'Nessun tetto',
    limitsClear: 'Azzera',
    keysTitle: 'Le tue chiavi',
    keysBody:
      'Una chiave che aggiungi resta nel vault di questo account, in questo browser. Non viene mai sincronizzata su Drive e non viene mai salvata su un server Lattice. Lì è cifrata solo se hai attivato la cifratura in Sicurezza: su un computer condiviso, rimuovila quando hai finito.',
    keyDirect: 'Va da questo browser direttamente al fornitore, e da nessun’altra parte.',
    keyRelayed:
      'Questo fornitore non è raggiungibile da un browser, quindi la chiave viaggia con ogni richiesta attraverso l’endpoint di Lattice: usata per quella singola chiamata e poi scartata. Lì non viene mai scritta da nessuna parte.',
    keyLabel: (vendor) => `Chiave API ${vendor}`,
    keyPlaceholder: 'Incolla una chiave per usare il tuo account',
    keyBilled:
      'Tutto quello che esegui con questa chiave lo addebita a te il fornitore, non Lattice.',
    keyRemove: 'Rimuovi chiave',
    keyGet: 'Dove ottenerne una',
    keyStored: 'Per questo account è salvata una chiave',
    keyNone: 'Nessuna chiave salvata',
    keyEndpointLabel: 'ID endpoint RunPod',
    keyEndpointPlaceholder: 'L’id del tuo endpoint serverless',
    keyEndpointHint:
      'La chiave RunPod accede al tuo account; l’id dell’endpoint dice quale worker serverless al suo interno deve eseguire il lavoro. Servono entrambi: un endpoint creato nell’account di qualcun altro non è raggiungibile con la tua chiave.',
    keyEndpointNone: 'Manca l’id dell’endpoint: la chiave non è ancora utilizzabile',
    keyRunpodBody:
      'Con entrambi compilati le azioni sulle immagini girano sul tuo account RunPod invece che su quello di questo deploy: i minuti GPU li paghi tu, e i worker devono essere endpoint che parlano il formato di job di Lattice.',
    actionsTitle: 'Azioni',
    actionsCardTitle: 'Costi azioni agentiche via API',
    actionsSummary:
      'Questo pannello riassume disponibilità, costi stimati e comportamento delle azioni agentiche eseguite tramite API.',
    noteGeneral: 'Nota generale',
    notePrivacy: 'Privacy e condizioni',
    noteCosts: 'Nota sui costi',
    appliesTo: (actions) => `Per ${actions}`,
    actionAvailable: 'Disponibile',
    actionUnavailable: 'Non disponibile',
    engineLabel: {
      local: 'Il tuo ComfyUI',
      hosted: 'Backend ospitato',
      none: 'Nessun motore',
      device: 'Su questo dispositivo',
    },
    actionsRunnable: (runnable, total) => `${runnable} su ${total} eseguibili`,
    hostPhoto: 'Disponibile in modalità Foto, sullo scatto che stai progettando.',
    noHostYet:
      'Nell’app non c’è ancora niente che la esegua: un’immagine generata ha bisogno di un posto dove finire e di qualcosa in cui essere inserita, e sono entrambi la fase 21.5.',
    openInPhoto: 'Apri in Foto',
    jobsTitle: 'Generazioni',
    jobsEmpty: 'Non è ancora stato eseguito niente.',
    jobsRunning: (n) => (n === 1 ? '1 in corso' : `${n} in corso`),
    dismiss: 'Rimuovi',
    progressAria: (action, percent) => `${action}: ${percent}% completato`,
    notifyDone: (action) => `${action}: finito`,
    notifyFailed: (action) => `${action}: non riuscito`,
    notifyCost: (amount, seconds) => `${seconds} secondi GPU, circa ${amount}.`,
    notifyNoWorkerTime: 'Il backend non ha riportato tempo di lavoro per questo job.',
    /* ---- di cosa è fatta una segnalazione (21.11) ---- */

    copyTraceHint:
      'Copia l’id di questa generazione: è quello che identifica il job in una segnalazione.',
    copied: 'Copiato',
    historyTitle: 'Generazioni recenti',
    historyEmpty: 'In questo progetto non è ancora terminato nulla.',
    historyBody:
      'Cosa è stato eseguito in questo progetto, su quale backend e a che costo. Resta in questo browser, per questo account, e non viene inviato da nessuna parte.',
    historyClear: 'Svuota l’elenco',
    reproCopy: 'Copia i dettagli per una segnalazione',
    reproCopied: 'Dettagli copiati',
    reproBody:
      'Tutto ciò che serve per rieseguirla: l’azione, le impostazioni, il seed, la versione del workflow e dove è stata eseguita. Non contiene chiavi né token.',
    /* ---- un progetto condiviso (21.7) ---- */

    budgetScope: {
      account: 'Conteggiato sul tuo budget.',
      project: 'Conteggiato sul budget condiviso di questo progetto.',
      deployment: 'Conteggiato su quanto può spendere l’intero deploy, per tutti.',
      none: 'Nessun limite di spesa è attivo su questo deploy.',
    },
    budgetShared:
      'Paga l’account GPU di questo deploy. Ciò che viene razionato è un budget: il tuo e quello del progetto — devono avere spazio entrambi.',
    peerGenerating: (name: string, action: string) => `${name} sta eseguendo ${action}`,
    peerGeneratingTitle: 'In esecuzione in questo progetto',
    duplicateWarning: (name: string, action: string) =>
      `${name} sta già eseguendo ${action} su questo elemento. Avviarne un altro significa un secondo job, e un secondo costo.`,
    duplicateRunAnyway: 'Esegui comunque',
    notifyPeerDone: (name: string, action: string) => `${name} ha generato ${action}`,
    notifyPeerAppeared: (action: string) => `${action}: un risultato è comparso in questo progetto`,
    /* ---- vendor di modelli (21.8) ---- */

    keyNotSubscription:
      'Una chiave API non è un abbonamento a ChatGPT o Claude. Pagare l’app di chat non aggiunge credito alle API, e le credenziali di un abbonamento incollate qui verranno rifiutate.',
    vendorRetention: {
      openai:
        'Inviato a OpenAI tramite le loro API. Dichiarano che i contenuti API non vengono usati per addestrare i loro modelli e sono conservati fino a 30 giorni per il monitoraggio degli abusi.',
      anthropic:
        'Inviato ad Anthropic tramite le loro API. Dichiarano che i contenuti API non vengono usati per addestrare i loro modelli in modo predefinito e sono conservati fino a 30 giorni.',
      qwen: 'Inviato ad Alibaba Cloud (Singapore) con la chiave che hai aggiunto. Cosa conservano e su cosa addestrano dipende dai termini dell’account a cui quella chiave appartiene.',
      'google-gemini':
        'Inviato a Google con la chiave che hai aggiunto. Cosa conservano e su cosa addestrano dipende dai termini dell’account a cui quella chiave appartiene.',
    },
    vendorRetentionNote:
      'Questo è ciò che il vendor dichiara, non una promessa che Lattice possa fare al posto suo. Un deploy che ha negoziato termini diversi dovrebbe dirlo accanto alla propria chiave.',
    vendorRelay: {
      openai:
        'La richiesta passa dal server di questo deployment, come OpenAI richiede per una chiave usata da un browser. Viene usata per quella singola chiamata e non viene mai conservata.',
      anthropic:
        'La richiesta passa dal server di questo deployment, come Anthropic richiede per una chiave usata da un browser. Viene usata per quella singola chiamata e non viene mai conservata.',
      qwen: 'La richiesta passa dal server di questo deployment. La chiave viene usata per quella singola chiamata e non viene mai conservata.',
    },
    routedTo: (vendor: string) => `Instradato a ${vendor}`,
    routingPolicy:
      'Quale vendor esegue quale azione viene deciso sul server, per singola azione. Niente viene mai reinstradato su un provider più costoso perché il primo non era disponibile: un’azione che non può essere eseguita lo dice.',
    contextTruncated: (chars: number) =>
      `Vengono inviati solo i primi ${chars.toLocaleString()} caratteri: il resto della selezione non viene letto.`,
    proposalTitle: 'Testo proposto',
    proposalBody:
      'Non è stato scritto niente nel tuo documento. Leggilo, poi scegli se usarlo.',
    proposalAccept: 'Inserisci nel documento',
    proposalDiscard: 'Scarta',
    tokenEstimateWhy:
      'Un tetto, non una previsione: assume che nulla arrivi dalla cache del vendor e che la risposta arrivi alla sua lunghezza massima. Quanto è costata davvero compare a risposta finita.',
    notifyPeerBody: 'È tra gli asset di questo progetto, con la traccia di ciò che l’ha prodotto.',

    engineTitle: 'Motore',
    engineBody:
      'Scegli dove eseguire le azioni AI. ComfyUI locale usa il tuo localhost; ComfyUI remoto ha un indirizzo separato. Se il motore selezionato non risponde, Lattice ti avvisa senza cambiare motore automaticamente.',
    engine: {
      auto: 'Automatico',
      local: 'Solo ComfyUI locale',
      remote: 'Solo ComfyUI remoto',
      hosted: 'Solo backend ospitato',
      off: 'Spento',
    },
    engineHint: {
      auto: 'Preferisce ComfyUI locale. Se non risponde, ti avvisa senza passare automaticamente al remoto.',
      local: 'Solo la tua macchina. Non costa niente e non carica niente.',
      remote: 'Usa il server ComfyUI remoto configurato qui sotto.',
      hosted: 'Solo il backend GPU del deployment. Addebitato.',
      off: 'Nessuna azione AI viene eseguita.',
    },
    engineActive: (name) => `In esecuzione su: ${name}`,
    engineName: {
      local: 'il tuo ComfyUI',
      hosted: 'il backend ospitato',
      none: 'niente',
    },
    localTitle: 'ComfyUI locale',
    localEndpointLabel: 'Indirizzo localhost',
    localEndpointHint: 'Indirizzo di ComfyUI su questa macchina. Contattato solo da questo browser.',
    /* ---- il ComfyUI remoto: un indirizzo suo, separato da localhost ---- */
    remoteTitle: 'ComfyUI remoto',
    remoteEndpointLabel: 'Indirizzo del server remoto',
    remoteEndpointPlaceholder: 'https://comfyui.example.com',
    remoteEndpointHint: 'URL del server ComfyUI remoto. Questo indirizzo è separato dal localhost.',
    remoteNotConfigured: 'Non configurato',
    remoteCheck: 'Verifica connessione',
    remoteSetup: 'Inserisci l’URL completo del server remoto e verifica la connessione.',
    remoteEndpointInvalid: 'Non è un indirizzo http o https.',
    remoteEndpointNeedsHttps:
      'Questa pagina è servita in HTTPS, quindi il browser blocca un indirizzo http che non sia su questo computer. Usa l’indirizzo https.',
    remotePrivacy:
      'Contattato e mostrato solo da questo browser. Chi conosce questo indirizzo può usare quella macchina e non c’è nessuna password: tienilo privato e ferma il server quando hai finito.',
    localCheck: 'Controlla di nuovo',
    localChecking: 'Controllo…',
    localState: {
      ready: 'Risponde, ed è pronto',
      absent: 'Non risponde',
      'not-comfy': 'A quell’indirizzo c’è qualcos’altro',
      cors: 'In esecuzione, ma rifiuta questa pagina',
      incapable: 'In esecuzione, senza i nodi che servono a questa build',
    },
    localFix: {
      ready: '',
      absent:
        'Avvia ComfyUI e controlla l’indirizzo. Su una pagina HTTPS alcuni browser bloccano le richieste verso un indirizzo locale: le note di installazione lo spiegano.',
      'not-comfy': 'Controlla la porta. Qualcosa è in ascolto lì, ma non è ComfyUI.',
      cors: 'Avvia ComfyUI con --enable-cors-header così risponderà a una pagina del browser.',
      incapable: 'Installa i nodi e i modelli mancanti, poi ricontrolla.',
    },
    localActions: (n) => (n === 1 ? '1 azione disponibile' : `${n} azioni disponibili`),
    localMissing: (names) => `Mancano: ${names}`,
    useHostedInstead: 'Esegui invece sul backend ospitato',
    localFree: 'Eseguito su questa macchina — non è stato addebitato niente.',

    provenanceTitle: 'Generato dall’AI',
    provenanceBody:
      'Registrato quando è stato creato. Viaggia con l’asset quando il progetto si sincronizza o viene condiviso, ed è ciò che rende riutilizzabili le impostazioni qui sotto anche fra un anno.',
    provenanceAction: 'Azione',
    provenanceBackend: 'Eseguito su',
    provenanceWorkflow: 'Workflow',
    provenanceModels: 'Modello',
    provenanceSeed: 'Seme',
    provenanceCost: 'Costo',
    provenanceWhen: 'Generato',
    provenanceFrom: 'Creato da',
    provenanceFromCount: (n) => (n === 1 ? '1 asset di questo progetto' : `${n} asset di questo progetto`),
    provenanceBackendLabel: {
      device: 'Questo dispositivo',
      deployment: 'Il backend GPU di questo deployment',
      'third-party': 'Un fornitore, con una chiave tua',
    },
    provenanceDeterministic: 'Le stesse impostazioni e lo stesso seme riproducono questa immagine.',
    provenanceVaries: 'Questa azione non si riproduce identica: rigenerare la fa variare.',
    provenanceUnreadable:
      'Questo asset è stato generato, ma il suo record è stato scritto da una versione più recente di Lattice: non viene mostrato invece di essere mostrato male.',
    regenerate: 'Rigenera con le stesse impostazioni',
    regenerateVary: 'Genera un altro con queste impostazioni',
    exportMarked:
      'Il file scaricato è etichettato come generato dall’AI nei suoi metadati. L’immagine non è toccata: l’etichetta le sta accanto, e qualsiasi editor di metadati può rimuoverla.',
    exportNotMarked:
      'Questo formato non può portare l’etichetta senza ricodificare l’immagine, quindi il file è stato salvato senza. Lattice conserva comunque il record completo.',
    exportMarkUnknown:
      'Questo è stato generato prima che Lattice etichettasse i file: non si sa se ne porti una. Rigenerarlo produrrebbe una copia etichettata.',

    markingTitle: 'Marcato come generato dall’AI',
    markingYes:
      'Il file salvato dichiara di essere stato fatto da un modello, in una forma leggibile da uno strumento di rilevamento. L’etichetta viaggia con i byte ovunque vengano copiati — e chiunque può toglierla, come per ogni marcatura di questo tipo.',
    markingNo:
      'Questo formato non poteva ricevere l’etichetta senza ricodificare l’immagine, cosa che cambierebbe il file che hai pagato. Non è stato scritto niente dentro.',
    markingUnknown:
      'Scritto prima che Lattice etichettasse i file: nessuno sa se questi byte portino un’etichetta.',

    badgeAi: 'AI',
    badgeAiTitle: 'Generato dall’AI',

    safetyTitle: 'Cosa viene rifiutato',
    safetyPosition:
      'Una cosa sola viene rifiutata senza discussione: una richiesta che mette insieme un minore e contenuto sessuale. Nient’altro nel prompt viene filtrato, e niente ispeziona l’immagine che torna indietro.',
    safetyEnforcementNote: {
      enforced: 'Controllato qui e di nuovo sul server, prima di qualsiasi addebito.',
      advisory:
        'Controllato solo qui, perché ciò che lo esegue sta sulla tua macchina. Dice cosa Lattice è disposta a chiedere: non è un controllo su cosa gira lì.',
      vendor:
        'Controllato qui, e il fornitore applica la propria policy sopra la nostra, secondo i termini che hai accettato con lui.',
    },
    safetyNoPrompt:
      'Questa azione prende un’immagine e nessuna parola, quindi non c’è niente da leggere prima di eseguirla.',
    safetyOutputUnchecked:
      'Niente guarda il risultato. In un progetto condiviso chiunque può segnalare ciò che non dovrebbe esserci.',
    refused: {
      'sexual-minors':
        'Lattice non chiede questo a un modello. La richiesta mette insieme un minore e contenuto sessuale, ed è l’unica cosa rifiutata senza discussione. Non è stato inviato niente da nessuna parte.',
    },

    licenceTitle: 'Cosa puoi fare con il risultato',
    licenceBasis: {
      pinned: 'Fatto con modelli che Lattice ha fissato e verificato.',
      'not-shipped':
        'Non è stato trovato un modello con una licenza distribuibile da questo prodotto, quindi qui non lo esegue niente.',
      'your-models':
        'Fatto con i modelli che hai installato tu. Lattice non li ha scelti e non può rispondere delle loro licenze.',
      'own-code': 'Fatto da Lattice stessa, senza nessun modello di mezzo.',
      'vendor-terms': 'Regolato dal tuo accordo con il fornitore. Lattice non ne è parte.',
    },
    licenceCommercial: {
      allowed: 'Puoi usarlo commercialmente.',
      'allowed-with-restrictions':
        'Puoi usarlo commercialmente, a condizioni che seguono il file.',
      'not-allowed': 'Non puoi usarlo commercialmente.',
      unknown: 'Lattice non può dirti se puoi usarlo commercialmente.',
    },
    licenceRestrictionsTravel:
      'La licenza vieta certi usi, e quelle condizioni vincolano anche chi riceve il file da te: passagliele insieme.',
    licenceModels: 'Modelli',
    licenceAttribution: 'Copia la riga di credito',
    licenceAttributionCopied: 'Riga di credito copiata',
    licenceAttributionNone:
      'Non c’è nessuna riga di credito da scrivere: Lattice non ha scelto il modello che ha fatto questo.',
    licenceVendorTerms: (vendor) =>
      `Controlla cosa consente ${vendor} prima di vendere qualcosa fatto con lui.`,
    licenceVendorTermsUnnamed:
      'Controlla i termini del fornitore prima di vendere qualcosa fatto con lui.',

    report: {
      open: 'Segnala',
      title: 'Segnala questo asset',
      body: 'Viene nascosto subito a tutti in questo progetto. Chi può eliminare asset qui decide cosa succede dopo, e sulla segnalazione c’è il tuo nome.',
      soloNote: 'In questo progetto non c’è nessun altro, quindi questo lo nasconde solo a te.',
      reasonLabel: 'Cosa c’è che non va',
      reason: {
        sexual: 'Contenuto sessuale',
        violent: 'Violento o esplicito',
        hateful: 'Odio o abuso',
        personal: 'Il volto di qualcuno, o dati personali',
        licence: 'Non può essere usato come lo stiamo usando',
        other: 'Altro',
      },
      noteLabel: 'Qualcosa da aggiungere',
      notePlaceholder: 'Facoltativo — una frase basta',
      submit: 'Segnala e nascondi',
      cancel: 'Annulla',
      filedTitle: 'Segnalato',
      filedBody: 'Nascosto a tutti in questo progetto finché qualcuno non lo esamina.',
      withheldTitle: 'Trattenuto',
      withheldShort: 'Nascosto dopo una segnalazione',
      withheldBy: (name, reason) => `${name} l’ha segnalato: ${reason}.`,
      withheldDownload:
        'Un asset segnalato non si può scaricare finché qualcuno non lo ha esaminato.',
      reviewTitle: 'Segnalato',
      keep: 'Tienilo',
      remove: 'Eliminalo',
      removeConfirm: 'Eliminarlo definitivamente? Il file se ne va con lui.',
      keptTitle: 'Tenuto',
      keptBody: 'È di nuovo visibile.',
      removedTitle: 'Eliminato',
      cannotReview: 'Solo chi può eliminare asset in questo progetto può decidere cosa farne.',
      clearedBy: (name) => `Esaminato e tenuto da ${name}.`,
      reportedAt: (name, when) => `${name}, ${when}`,
    },
    altTitle: 'Descrizione',
    altFromPrompt:
      'Viene dal tuo prompt, che dice cosa hai chiesto e non cosa è arrivato. Sostituiscilo con una descrizione dell’immagine.',
    altMissing: 'Ancora nessuna descrizione. Gli screen reader annunceranno il nome del file.',
    altPlaceholder: 'Descrivi cosa c’è nell’immagine',

    photo: {
      title: 'Progettista AI del set',
      close: 'Chiudi il pannello AI',
      intro:
        'Descrivi la scena che vuoi progettare: l’assistente dispone camere, luci e soggetti sul set, sostituendo gli elementi dello scatto attivo.',
      examplesTitle: 'Esempi rapidi',
      examples: {
        beauty: {
          title: 'Set beauty',
          prompt: 'Crea un set per uno shooting beauty con due softbox e una luce di contorno.',
        },
        ski: {
          title: 'Pista da sci con drone',
          prompt:
            'Crea una scena su una pista da sci estiva con un fotografo a bordo pista e due camere, una su un drone.',
        },
        interview: {
          title: 'Intervista cinematografica',
          prompt:
            'Prepara un’intervista video con una key light a 45 gradi, un pannello LED di riempimento e una camera con un 85mm per un bokeh cinematografico.',
        },
        night: {
          title: 'Esterno notte',
          prompt:
            'Crea un set in esterno notte con due attori vicini, uno spot giallo caldo che simula un lampione e una luce di contorno blu fredda.',
        },
      },
      promptPlaceholder: 'Descrivi il set (es. intervista con 3 luci…)',
      generate: 'Genera disposizione',
      generating: 'Generazione…',
      steps: [
        'Contatto il regista virtuale…',
        'Preparo il piano cartesiano…',
        'Calcolo i coni di campo delle camere…',
        'Bilancio le temperature delle luci…',
        'Posiziono soggetti e fondale…',
        'Disegno la planimetria sul canvas…',
      ],
      successTitle: 'Set generato',
      success: (engine, cameras, lights, others) =>
        `${engine} ha posizionato ${cameras} camer${cameras === 1 ? 'a' : 'e'}, ${lights} luc${lights === 1 ? 'e' : 'i'} e ${others} element${others === 1 ? 'o' : 'i'} di scena nello scatto attivo.`,
      failureTitle: 'Generazione non riuscita',
      useOffline: 'Usa invece il generatore offline',
      engineModel: 'Il modello',
      engineOffline: 'Un modello offline',
      unknownError: 'Errore sconosciuto — controlla la chiave API.',
    },
  },

  comfy: {
    title: 'Workflow ComfyUI',
    emptyHeadline: 'Apri un workflow',
    emptyHint:
      'Sono i grafi dietro le azioni AI — gli stessi file che questa build include e che il tuo ComfyUI esegue. Aprine uno per modificarlo ed eseguirlo, oppure importa un workflow API esportato da ComfyUI.',
    bundled: 'Inclusi in Lattice',
    bundledHint: 'Il grafo che il pannello AI esegue per questa azione.',
    open: 'Apri',
    openFile: 'Importa workflow API…',
    openFileHint:
      'In ComfyUI: Workflow → Export (API). Il formato del Save normale è un file diverso.',
    export: 'Esporta',
    exported: 'Workflow esportato',
    close: 'Chiudi workflow',
    reset: 'Ripristina la copia inclusa',
    resetTitle: 'Scartare le modifiche?',
    resetBody:
      'Il grafo torna alla copia inclusa in questa build e le tue modifiche vanno perse. Sul tuo ComfyUI non cambia nulla in ogni caso.',
    relayout: 'Riordina il layout',
    addNode: 'Aggiungi nodo',
    addNodeSearch: 'Cerca fra i nodi di questo ComfyUI…',
    addNodeNeedsEngine: 'Serve un ComfyUI che risponda — la lista dei nodi è la sua.',
    addNodeOffline: (endpoint) =>
      `ComfyUI non risponde su ${endpoint}, quindi la sua lista completa di nodi non è disponibile. Avvialo e premi Controlla di nuovo — oppure aggiungi un’altra copia di un nodo già presente nel grafo:`,
    addNodeOfflineEmpty: 'Nel grafo non c’è ancora nulla da copiare.',
    addNodeClose: 'Chiudi la ricerca nodi',
    closeDirtyTitle: 'Chiudere questo workflow?',
    closeDirtyBody:
      'Ha modifiche che non hai esportato. Chiudendolo vanno perse — esportalo prima per tenerne una copia.',
    closeDirtyConfirm: 'Chiudi senza esportare',
    edited: 'modificato',
    imported: 'importato',
    nodeCount: (n) => `${n} ${n === 1 ? 'nodo' : 'nodi'}`,

    run: 'Esegui',
    stop: 'Ferma',
    running: 'In esecuzione',
    queued: 'In coda',
    runOn: (endpoint) => `Esegue su ${endpoint} — non esce nulla da questa macchina.`,
    runFree: 'Gratis — è la tua GPU, non una hostata.',
    runBlocked: 'ComfyUI non risponde — controlla le impostazioni motore nel pannello AI.',
    runProblems: (n) => `${n} input da sistemare prima di poter eseguire.`,
    runFailed: 'Esecuzione fallita',
    runStopped: 'Esecuzione fermata',
    runDone: (n, seconds) => `${n} ${n === 1 ? 'immagine' : 'immagini'} in ${seconds}s`,
    results: 'Risultati',
    noResults: 'Il grafo è finito senza salvare immagini.',
    preview: 'Anteprima',
    saveImage: 'Salva immagine',

    inspector: 'Nodo',
    noSelection: 'Seleziona un nodo per modificarne gli input.',
    nodeTitle: 'Titolo',
    nodeClass: 'Classe',
    nodeId: (id) => `Nodo ${id}`,
    widgets: 'Input',
    connections: 'Collegamenti',
    fedBy: (node) => `da ${node}`,
    noWidgets: 'Questo nodo prende tutto da altri nodi.',
    deleteNode: 'Elimina nodo',
    disconnect: 'Scollega',
    notConnected: 'non collegato — trascina un collegamento qui',
    numberTooLarge:
      'Troppo grande per essere conservato esattamente: qui i numeri interi arrivano a 9007199254740991. Resta il valore precedente.',
    unknownNode:
      'Questo ComfyUI non ha questo nodo. Installalo, o sostituiscilo, prima di eseguire il grafo.',

    engineReady: (endpoint) => `ComfyUI pronto su ${endpoint}`,
    engineAt: (state, endpoint) => `${state} — ${endpoint}`,
    engineChecking: 'Cerco ComfyUI…',
    engineRecheck: 'Controlla di nuovo',
    engineSettings: 'Impostazioni motore',
    engineOfflineNote:
      'Il grafo si apre e si modifica comunque. Per eseguirlo serve un ComfyUI che risponda su questa macchina.',

    viewComfy: 'Il tuo ComfyUI',
    viewWorkflows: 'Grafi di Lattice',
    embeddedReload: 'Ricarica',
    embeddedOpenTab: 'Apri in una scheda',
    embeddedUseEditor: 'Apri invece un grafo di Lattice',
    embeddedDespiteNote:
      'Il riquadro qui sotto è il tuo ComfyUI e funziona comunque: questo riguarda solo le azioni AI che esegue Lattice.',
    embeddedAbsentHeadline: 'Qui non c’è niente da mostrare',
    embeddedAbsentBody:
      'In questo riquadro ci sarebbe il tuo ComfyUI. Avvialo, oppure controlla l’indirizzo — la riga qui sopra dice quale dei due è.',
    embeddedBlockedHeadline: 'Il browser non mette quell’indirizzo in un riquadro',
    embeddedBlockedBody:
      'Lattice è servito in HTTPS, e una pagina servita così può inglobare un indirizzo http solo se quell’indirizzo è su questa macchina. Il tuo è su un’altra, quindi il riquadro viene scartato senza segnalare niente. Aprilo in una scheda, oppure lavora qui su un grafo di Lattice.',
  },

  textEntities: {
    notePurpose: 'Cattura rapida — markdown, link, nessuna formattazione da gestire.',
    documentPurpose: 'Scrittura formattata e strutturata, da finire e consegnare.',
    newNote: 'Nuova nota',
    notesEmpty: 'Ancora niente catturato',
    promoteTitle: (title) => `Promuovere “${title}” a documento?`,
    promoteBody:
      'Testo, tag e wikilink passano in un nuovo documento che puoi formattare, ' +
      'strutturare ed esportare. La nota viene consumata, così lo stesso testo non ' +
      'esiste in due posti — le card che la puntano vengono rimosse.',
    promoteConfirm: 'Promuovi',
    promoted: 'Promossa a documento',
    promotedDetail: (title) => `“${title}” ora è un documento.`,
  },

  documentsLanding: {
    title: 'Note e documenti',
    subtitle: 'Riprendi uno di quelli del progetto, o iniziane uno nuovo.',
    notes: {
      title: 'Note',
      kind: 'Editor Markdown',
      lead: 'Cattura rapida per idee, bozze e scrittura leggera.',
      detail: 'Markdown, link e testo semplice — nessuna formattazione da gestire.',
      features: ['Sintassi Markdown', 'Editor di testo semplice', 'Creazione rapida delle note'],
      create: 'Nuova nota',
    },
    documents: {
      title: 'Documenti',
      kind: 'Editor di documenti formattati',
      lead: 'Pagine strutturate per relazioni, scalette e testi più lunghi.',
      detail: 'Usa l’editor dei documenti per una formattazione e un’organizzazione più ricche.',
      features: ['Testo formattato', 'Struttura del documento', 'Organizzazione delle pagine'],
      create: 'Nuovo documento',
    },
  },

  assetBytes: {
    offline:
      'Questo file non è su questo dispositivo, e il dispositivo è offline. Compare quando torna la connessione.',
    unavailable:
      'Questo file non è su questo dispositivo, e non è stato possibile scaricarne la copia dallo storage del progetto.',
    mismatch:
      'La copia nello storage del progetto non è il file registrato da questa risorsa, quindi non viene mostrata.',
    expired:
      'Questo file non è su questo dispositivo, e lo storage del progetto ne ha conservato la copia solo per un periodo limitato.',
    absent:
      'Questo file non è su questo dispositivo. Compare quando si sincronizza da un dispositivo che lo ha.',
  },
  media: {
    artboard: 'Tavola',
    fromDrawing: 'Tavola da un disegno…',
    pickTitle: 'Colloca una tavola sulla board',
    pickHint: 'Le tavole di un disegno sono elencate dopo che è stato salvato in Trace.',
    pickNone: 'Ancora nessuna tavola: disegna in Trace, e le sue tavole compaiono qui quando salva.',
    missing: 'Questa tavola non è ancora su questo dispositivo: apri il suo disegno una volta per disegnarla qui.',
    openIn: (env: string) => `Apri in ${env}`,
    view: (name: string) => `Guarda ${name}`,
    close: 'Chiudi il visualizzatore',
    closePicker: 'Chiudi',
    zoomIn: 'Ingrandisci',
    zoomOut: 'Riduci',
    fitView: 'Adatta',
    actualSize: 'Dimensione reale',
    facts: 'Su questa immagine',
    drawing: 'Disegno',
    size: 'Dimensioni',
    pixels: 'Pixel',
    colorMode: 'Metodo colore',
    fileSize: 'Peso del file',
    kind: 'Tipo',
    updated: 'Disegnata',
    vector: 'Vettoriale (SVG)',
    raster: (type: string) => `Raster (${type})`,
    mm: (w: string, h: string) => `${w} × ${h} mm`,
    px: (w: number, h: number) => `${w} × ${h} px`,
    display: 'Presentazione',
    fit: 'Intera',
    fill: 'Riempi la scheda',
    background: 'Sfondo',
    checker: 'Trasparente',
    white: 'Bianco',
    dark: 'Scuro',
    showCaption: 'Mostra la didascalia',
    showFrame: 'Mostra cornice e titolo',
  },

  crash: {
    app: 'Lattice si è interrotto',
    appBody: 'Qualcosa in questa pagina non ha funzionato. Ricaricando ritrovi quanto salvato per ultimo.',
    view: 'Questa vista si è interrotta',
    viewBody: 'Il resto di Lattice funziona: apri un’altra vista, o riprova questa.',
    environment: (name) => `${name} si è interrotto`,
    environmentBody: 'I pannelli funzionano ancora. Riprova per riavere l’area di disegno.',
    panel: (name) => `Il pannello ${name} si è interrotto`,
    retry: 'Riprova',
    reopen: 'Riapri il pannello',
    reload: 'Ricarica la pagina',
    detail: 'Cosa è successo',
    chunkBody:
      'Una parte di Lattice non si è caricata: questa pagina è più vecchia della versione online, o il browser ne ha tenuto una copia rotta. Ricaricando la riscarica e ritrovi quanto salvato per ultimo.',
    chunkOffline: 'Sei offline. Ricarica quando torna la connessione.',
    reloading: 'Ricarico…',
  },

  ...onboardingIt,
  ...creativeIt,
  ...firstRunIt,
  ...unitIt,
  ...seedIt,
  ...inspectorIt,
  connection: connectionIt,
}

/**
 * Both languages at once, for the tests and the scripts that compare them.
 * The app reads `messages` from `./catalogs`, which loads one (45.3).
 */
export const messages: Record<Locale, Catalog> = { en, it }
