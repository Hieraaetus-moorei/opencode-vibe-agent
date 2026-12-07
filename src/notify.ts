// One notice, two readings (ARCHITECTURE §3.11).
//
// A warning or an error says the same thing twice: a line in the host's log — what a
// support report is read out of, and the only reading that survives a TUI that was not
// running — and a toast on whichever surface can show one. `info` is a log line only: a
// notice that nothing is wrong with must not interrupt a session.
//
// A repeat of the same notice at the same level is dropped. Discovery fails once per
// activation and again on every refresh, and a session that kept re-raising the same
// sentence would bury the first line that explained it.
//
// The surface is the shape OpenCode's own toast takes (ARCHITECTURE §3.10,
// `@opencode/plugin/dist/tui/context.d.ts`, `ToastOptions`): a title, the message, a
// variant from that union, and a duration in milliseconds. Nothing here knows where the
// toast goes, so a fake surface is the whole rig a test needs, and a host that grows a
// second surface costs one adapter.

/** The three things a notice can be; the host's toast takes @opencode's four minus `success`. */
export type NoticeLevel = "info" | "warning" | "error"

/** What a surface that shows a notice takes, structurally OpenCode's own `ToastOptions`. */
export interface ToastOptions {
  readonly title?: string
  readonly message: string
  readonly variant?: NoticeLevel
  readonly duration?: number
}

/** Where a toast goes. The TUI's `ui.toast` is one; a test's array is another. */
export interface ToastSurface {
  show(options: ToastOptions): void
}

/** The title every toast this plugin shows carries, so one is recognisable at a glance. */
export const NOTICE_TITLE = "Vibe Agent"

/**
 * How long a toast stays up. An error is the one a user has to act on, so it holds for the
 * 20 s §3.10's startup notice used; a warning takes the 8 s OpenCode's own warnings use.
 */
export const NOTICE_DURATION: Readonly<Record<NoticeLevel, number>> = {
  info: 5_000,
  warning: 8_000,
  error: 20_000,
}

/** The levels worth interrupting a session for. */
const TOASTED: ReadonlySet<NoticeLevel> = new Set<NoticeLevel>(["warning", "error"])

export interface NotifierOptions {
  /** Absent where this process has no surface: the server part has none (§3.10). */
  readonly surface?: ToastSurface
  /** Where the log line goes; stderr by default, which the host's server log captures. */
  readonly write?: (line: string) => void
}

export class Notifier {
  readonly #surface: ToastSurface | undefined
  readonly #write: (line: string) => void
  readonly #seen = new Set<string>()

  constructor(options: NotifierOptions = {}) {
    this.#surface = options.surface
    this.#write = options.write ?? ((line) => console.error(line))
  }

  /**
   * Whether this notice was the first of its kind. A repeat is not written and not shown:
   * the first one already said it, and §3.11 answers for exactly one line per reason.
   *
   * This never throws. The surface belongs to another part of the host — a toast raised
   * from a disposed TUI must cost the log line nothing, and never fail the turn that
   * reported a real problem (§2.4).
   */
  notify(level: NoticeLevel, message: string): boolean {
    // The level is part of the key: the same sentence promoted from a warning to an error
    // is a different notice, and a separator keeps `warning` + ` a` from colliding with
    // `warning a`.
    const key = `${level}\u0000${message}`
    if (this.#seen.has(key)) return false
    this.#seen.add(key)
    this.#write(`[vibe-agent] ${message}`)
    if (!TOASTED.has(level)) return true
    const surface = this.#surface
    if (surface === undefined) return true
    try {
      surface.show({ title: NOTICE_TITLE, message, variant: level, duration: NOTICE_DURATION[level] })
    } catch {
      // The line above is the reading that cannot fail; a surface that went away mid-notice
      // is the surface's problem, not the notice's.
    }
    return true
  }
}
